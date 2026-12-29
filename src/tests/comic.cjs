// 用真的檔案和真的畫面測試（Chromium + Mono），只有視窗外殼沒有測到。
// 用法：node tests/comic.cjs 測試程式.exe 圖片輸出資料夾
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os'), readline = require('readline');
const assert = require('assert');
const [exe, shots] = process.argv.slice(2);
const web = path.join(__dirname, '../../app/web');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clv-'));
const lib = path.join(tmp, '我的漫畫'), lib2 = path.join(tmp, 'B 庫'), dataDir = path.join(tmp, 'data'), bin = path.join(dataDir, 'trash');
fs.mkdirSync(shots, { recursive: true });
execFileSync('python3', [path.join(__dirname, 'make_comics.py'), lib, lib2]);

const sleep = ms => new Promise(r => setTimeout(r, ms));
let child, page, picked, fullscreen = null; const progress = [];
const startHost = () => new Promise(ready => {
  child = spawn('mono', [exe, dataDir, web, path.join(tmp, 'old')], { stdio: ['pipe', 'pipe', 'inherit'] });
  readline.createInterface({ input: child.stdout }).on('line', line => {
    const m = JSON.parse(line);
    if (m.page) return ready(m.page);
    if (m.event === 'progress') progress.push(m);
    page?.evaluate(x => window.__emit(x), m).catch(() => {});
  });
});

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-TW' });
  context.setDefaultTimeout(5000);
  await context.exposeFunction('__post', m => {
    const answer = result => page.evaluate(x => window.__emit(x), { id: m.id, result });
    if (m.method === 'pickFolder') return answer(picked);
    if (m.method === 'fullscreen') { fullscreen = m.args.on; return answer(null); }
    if (m.method === 'reveal') { fs.writeFileSync(path.join(tmp, 'revealed.txt'), path.join(m.args.root, m.args.path)); return answer(null); }
    child.stdin.write(JSON.stringify(m) + '\n');
  });
  await context.addInitScript(() => {
    const fns = [];
    window.__emit = data => fns.forEach(f => f({ data }));
    (window.chrome ||= {}).webview = { addEventListener: (_, f) => fns.push(f), postMessage: m => window.__post(m) };
  });

  const errors = [];
  let base;
  async function boot() {
    const url = await startHost();
    base = url.replace('web/index.html', '');
    page = await context.newPage();
    page.on('pageerror', e => errors.push(e.stack));
    page.on('console', m => { if (m.type() === 'error' && !/404|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
    await page.goto(url);
  }
  const names = () => page.$$eval('#grid .name', n => n.map(x => x.textContent));
  const until = async (what, fn, ms = 8000) => {
    const end = Date.now() + ms; let last;
    while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(60); }
    throw new Error('等不到：' + what + '，最後是 ' + JSON.stringify(last));
  };
  const card = name => page.locator('.card', { has: page.locator('.name', { hasText: new RegExp('^' + name + '$') }) });
  const open = name => card(name).locator('.open').click();
  const nowPage = () => page.$eval('#r-page', s => Number(s.value) + 1);
  const shot = n => page.screenshot({ path: path.join(shots, n + '.png') });
  const covers = () => until('封面', () => page.$$eval('.cover', c => c.length > 0 && c.every(x => x.querySelector('img')?.naturalWidth > 0)));
  const history = async () => { await page.click('#search'); await page.click('#go-history'); };
  const byTag = async (...names) => { await page.click('#search'); for (const n of names) await page.click(`#search-tags button:text-is("${n}")`); await page.keyboard.press('Enter'); };
  const addTag = async (name, ...tags) => { await card(name).locator('.add').click(); for (const t of tags) { await page.fill('#tag-name', t); await page.keyboard.press('Enter'); } await page.keyboard.press('Escape'); };
  const tagsOf = name => card(name).locator('.tag > .go').allTextContents();
  const readerSettings = async fn => { await page.mouse.move(640, 10); await page.click('#r-settings-button'); await fn(); await page.keyboard.press('Escape'); await page.mouse.move(640, 500); };
  const menu = async item => { await page.click('#place-menu'); await page.click(item); };
  const press = async name => { await card(name).locator('.open').hover(); await page.mouse.down(); await sleep(550); await page.mouse.up(); };
  const focused = () => page.evaluate(() => document.activeElement.closest('.card')?.querySelector('.name').textContent);
  let done = 0;
  const step = async (name, fn) => { try { await fn(); done++; console.log('✓ ' + name); } catch (e) { console.log('✗ ' + name + '\n  ' + e.message); await shot('fail-' + name.slice(0, 12)); process.exitCode = 1; if (process.env.STOP) { child.kill(); process.exit(1); } } };

  await boot();
  await step('第一次開啟，選資料夾', async () => {
    await page.click('#empty .primary'); // picked 是空的：取消不會出錯
    await shot('0-start');
    picked = lib;
    await page.click('#empty .primary');
    await until('書庫', async () => (await names()).includes('星海列車'));
    assert.deepEqual(await names(), ['單行本', '星海列車', '空資料夾', '100% 甜 #1 [完]', '山丘上的貓', '雨天咖啡館']);
    await until('封面', () => page.$$eval('.cover img', i => i.length === 5 && // 空資料夾沒有封面
       i.every(x => x.naturalWidth > 0)));
    await shot('1-library');
  });
  await step('縮圖有存檔', async () => until('縮圖', () => fs.readdirSync(path.join(dataDir, 'UserData/cache/thumbs'), { recursive: true }).filter(f => f.endsWith('.jpg')).length >= 4));
  await step('資料夾、自然排序', async () => {
    await open('星海列車');
    assert.deepEqual(await names(), ['第1話', '第2話', '第10話']);
    await covers(); await shot('2-folder');
  });
  await step('直式閱讀、捲動更新頁數', async () => {
    await open('第1話');
    await until('圖片', () => page.$eval('#pages img', i => i.naturalWidth > 0));
    await page.mouse.move(640, 600);
    for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 300); await sleep(30); }
    await until('頁數前進', async () => await nowPage() > 2);
    await shot('3-vertical');
    await page.selectOption('#r-page', '6');
    await sleep(500);
    const off = await page.evaluate(() => document.querySelectorAll('#pages img')[6].getBoundingClientRect().top);
    assert(Math.abs(off) < 2, '跳頁位置差 ' + off);
    assert.equal(await nowPage(), 7);
  });
  await step('單頁：點擊、右鍵、方向鍵、滾輪', async () => {
    await page.keyboard.press('m');
    await until('單頁', () => page.$('#reader.single #pages img'));
    assert.equal(await nowPage(), 7);
    await page.mouse.click(640, 500); assert.equal(await nowPage(), 8);
    await page.mouse.click(640, 500, { button: 'right' }); assert.equal(await nowPage(), 7);
    await page.keyboard.press('ArrowLeft'); assert.equal(await nowPage(), 6);
    await page.keyboard.press('ArrowRight'); assert.equal(await nowPage(), 7);
    await page.mouse.wheel(0, 100); await until('滾輪', async () => await nowPage() === 8);
    await sleep(200); await page.mouse.wheel(0, -100); await until('滾輪往回', async () => await nowPage() === 7);
    await page.mouse.move(640, 10); await sleep(300); await shot('4-single');
    await readerSettings(() => page.click('#r-wheel')); await page.mouse.wheel(0, 100); await sleep(200);
    assert.equal(await nowPage(), 7);
    await readerSettings(() => page.click('#r-wheel'));
  });
  await step('單頁的寬度和垂直位置；放大後先捲到底才翻頁', async () => {
    const box = () => page.$eval('#pages img', i => { const r = i.getBoundingClientRect(); return [r.top, r.height, r.left + r.width / 2]; });
    await sleep(200); let [top, height, center] = await box();
    assert(Math.abs(top) < 1 && Math.abs(height - 800) < 1 && Math.abs(center - 640) < 1, '一開始剛好整頁');
    await readerSettings(async () => { await page.fill('#r-position', '10'); await shot('18-reader-settings'); });
    [top] = await box(); assert(Math.abs(top - 80) < 1, '往下 10%：' + top);
    await readerSettings(async () => { await page.fill('#r-width', '66'); await page.fill('#r-position', '50'); });
    [top, height] = await box(); const extra = height - 800; assert(Math.abs(top) < 1 && extra > 300, '放大、對齊上緣');
    await page.mouse.wheel(0, 100); await sleep(100); [top] = await box(); assert(Math.abs(top + 100) < 1); assert.equal(await nowPage(), 7);
    await page.mouse.wheel(0, 5000); await sleep(400); [top] = await box(); assert(Math.abs(top + extra) < 1); assert.equal(await nowPage(), 7);
    await page.mouse.wheel(0, 100); await until('翻頁', async () => await nowPage() === 8);
    await readerSettings(async () => { await page.click('#r-fill-height'); await page.fill('#r-position', '0'); });
    // 滿版、置中
    await readerSettings(async () => {
      const wide = () => page.$eval('#pages img', i => i.getBoundingClientRect().width);
      await page.click('#r-fill-width'); assert(Math.abs(await wide() - 1280) < 1, '左右滿版'); await shot('31-fill');
      assert.equal(await page.textContent('#r-width-value'), '100%');
      const r = await page.$$eval('#r-width, #r-position, #r-fill-width, #r-fill-height, #r-center', n => n.map(e => { const b = e.getBoundingClientRect(); return [b.left, b.right]; }));
      const by = Object.fromEntries(['w', 'fw', 'fh', 'p', 'c'].map((k, i) => [k, r[i]]));
      assert(Math.abs(by.w[0] - by.p[0]) < 1 && Math.abs(by.w[1] - by.p[1]) < 1, '拉桿一樣長');
      assert(Math.abs((by.c[0] + by.c[1]) / 2 - (by.fw[1] + by.fh[0]) / 2) < 1.5, '置中在兩個按鈕中間');
      await page.click('#r-fill-height'); [top, height] = await box(); assert(Math.abs(top) < 1 && Math.abs(height - 800) < 1, '上下滿版'); assert.equal(await page.textContent('#r-width-value'), '44%');
      await page.fill('#r-position', '20'); await page.click('#r-center'); [top] = await box(); assert(Math.abs(top) < 1, '置中');
      await page.click('#r-single'); await until('直式', () => page.$('#reader.vertical #pages img.ready'));
      await page.click('#r-fill-height'); await until('直式上下滿版', () => page.$eval('#pages img.ready', i => Math.abs(i.getBoundingClientRect().height - 800) < 1));
      await page.click('#r-fill-width'); await until('直式左右滿版', () => page.$eval('#pages img.ready', i => i.getBoundingClientRect().width > 1260));
      await page.fill('#r-width', '60'); await page.click('#r-single'); await until('單頁', () => page.$('#reader.single #pages img'));
      await page.click('#r-fill-height');
    });
    assert.equal(await nowPage(), 8);
    // 點旁邊關閉設定時不翻頁
    await page.mouse.move(640, 10); await page.click('#r-settings-button'); await page.mouse.click(300, 600); await sleep(150);
    assert(!await page.isVisible('#r-settings')); assert.equal(await nowPage(), 8); await page.keyboard.press('ArrowLeft');
  });
  await step('單頁按 ↑：上方列出現、收起、自己消失；頁數在正中間', async () => {
    const clean = () => page.$eval('#reader', r => r.classList.contains('clean'));
    await page.mouse.move(640, 500); await until('先收起', clean, 6000);
    await page.keyboard.press('ArrowUp'); assert(!await clean()); assert(await page.isVisible('#reader')); 
    const x = await page.$eval('#r-page', e => { const r = e.getBoundingClientRect(); return r.left + r.width / 2; });
    assert(Math.abs(x - 640) < 2, '頁數位置 ' + x);
    await page.keyboard.press('ArrowUp'); assert(await clean());
    await page.keyboard.press('ArrowUp'); const t = Date.now(); await until('自己消失', clean, 4000); const ms = Date.now() - t; assert(ms > 900 && ms < 1700, '收起花了 ' + ms);
    // 出現時按左右可以選按鈕，選著就不消失
    const at = () => page.evaluate(() => document.activeElement.id); const before = await nowPage();
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowRight'); assert.equal(await at(), 'r-next'); await sleep(1600); assert(!await clean()); await shot('19-choose');
    await page.keyboard.press('ArrowLeft'); assert.equal(await at(), 'r-page'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); assert.equal(await at(), 'r-list'); await page.keyboard.press('ArrowRight'); assert.equal(await at(), 'r-settings-button'); await page.keyboard.press('ArrowRight'); assert.equal(await at(), 'r-full');
    await page.keyboard.press('Enter'); await until('選到全螢幕', () => fullscreen === true); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowDown'); assert(await clean()); assert.equal(await at(), 'pages');
    await page.keyboard.press('Enter'); await until('Enter 切換全螢幕', () => fullscreen === false); assert.equal(await nowPage(), before);
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter'); assert(await page.isVisible('#r-settings')); assert(!fullscreen); await page.keyboard.press('Escape'); await page.keyboard.press('ArrowDown'); await until('收起', clean);
    await page.keyboard.press('ArrowUp'); await sleep(250); await shot('19-tools'); await until('再收起', clean, 4000);
  });
  await step('看完詢問下一話，再回上一話最後一頁', async () => {
    await page.mouse.move(640, 500);
    await page.keyboard.press('End'); assert.equal(await nowPage(), 8);
    await page.keyboard.press('ArrowRight');
    await until('提示', () => page.isVisible('#prompt')); await shot('5-prompt');
    assert.deepEqual(await page.$$eval('#prompt button', b => b.map(x => x.textContent)), ['上一話', '返回目錄', '下一話']);
    const at = await page.$eval('#prompt', e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    assert(Math.abs(at[0] - page.viewportSize().width / 2) < 2 && Math.abs(at[1] - page.viewportSize().height / 2) < 2, '提示框位置 ' + at);
    await page.mouse.click(100, 500); assert(!await page.isVisible('#prompt'), '點旁邊會關閉'); assert.equal(await nowPage(), 8);
    await page.keyboard.press('ArrowRight'); assert(await page.isVisible('#prompt'));
    await page.keyboard.press('Enter');
    await until('第2話', async () => (await page.textContent('#r-title span')) === '第2話');
    assert.equal(await nowPage(), 1);
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Enter');
    await until('第1話', async () => (await page.textContent('#r-title span')) === '第1話');
    assert.equal(await nowPage(), 8);
  });
  await step('全螢幕、Esc 離開', async () => {
    await page.keyboard.press('F11'); await until('全螢幕', () => fullscreen === true);
    await page.keyboard.press('Escape'); await until('離開全螢幕', () => fullscreen === false);
    assert(await page.isVisible('#reader'));
    await page.keyboard.press('Escape'); assert(!await page.isVisible('#reader'));
    await page.keyboard.press('Escape'); assert((await names()).includes('單行本'));
  });
  await step('特殊字元檔名、WebP、壞掉的圖片', async () => {
    await open('100% 甜 #1 \\[完\\]');
    await until('圖片', () => page.$eval('#pages img', i => i.naturalWidth > 0));
    await page.keyboard.press('ArrowRight');
    await until('壞圖提示', () => page.isVisible('.broken'));
    await page.keyboard.press('ArrowRight');
    await until('下一張', () => page.$eval('#pages img', i => i.naturalWidth > 0));
    await page.keyboard.press('Escape');
  });
  await step('新漫畫自動出現', async () => {
    fs.cpSync(path.join(lib, '山丘上的貓'), path.join(lib, '新來的漫畫'), { recursive: true });
    const t = Date.now();
    await until('新漫畫', async () => (await names()).includes('新來的漫畫'));
    console.log('  花了 ' + (Date.now() - t) + ' 毫秒');
    await until('新封面', () => card('新來的漫畫').locator('img').evaluate(i => i.naturalWidth > 0));
    fs.renameSync(path.join(lib, '新來的漫畫'), path.join(lib, '改名的漫畫'));
    await until('改名', async () => { const n = await names(); return n.includes('改名的漫畫') && !n.includes('新來的漫畫'); });
    fs.rmSync(path.join(lib, '改名的漫畫'), { recursive: true });
    await until('刪除', async () => !(await names()).includes('改名的漫畫'));
  });
  await step('閱讀中放進新的一話', async () => {
    await open('星海列車'); await open('第10話');
    const next = () => page.getAttribute('#r-next', 'title'); assert.notEqual(await next(), '第11話');
    fs.cpSync(path.join(lib, '星海列車/第2話'), path.join(lib, '星海列車/第11話'), { recursive: true });
    await until('下一話是新的一話', async () => await next() === '第11話');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  });
  await step('上一話、下一話：從頭走到尾，不限同一系列', async () => {
    const title = () => page.$eval('#r-title', t => t.querySelector('span').textContent || t.querySelector('b').textContent);
    const order = await page.evaluate(() => { const list = [], go = n => n.k?.forEach(c => { if (c.c) list.push(c.n); go(c); }); go(library.find('')); return list; });
    assert(order.length > 6 && order.includes('花與劍') && order.includes('第2話'), order.join());
    // 打開第一部
    const first = await page.evaluate(() => { let p; const go = n => n.k?.forEach(c => { if (c.c) p ??= c.p; go(c); }); go(library.find('')); return p; });
    await page.evaluate(p => library.openComic(p), first); await until('第一部', async () => await title() === order[0]);
    assert(await page.isDisabled('#r-prev'));
    for (const name of order.slice(1)) { await page.mouse.move(640, 20); await page.click('#r-next'); await until(name, async () => await title() === name); }
    assert(await page.isDisabled('#r-next'));
    await page.keyboard.press('End'); await page.keyboard.press('ArrowRight'); await until('最後', () => page.isVisible('#prompt')); await shot('46-last');
    assert(await page.isDisabled('#prompt button >> nth=2')); assert.equal(await page.textContent('#prompt .main'), '返回目錄');
    await page.click('#prompt button >> nth=0'); await until('倒退', async () => await title() === order.at(-2));
    await page.keyboard.press('Control+ArrowRight'); await until('Ctrl+→', async () => await title() === order.at(-1)); await page.keyboard.press('Control+ArrowLeft'); await until('Ctrl+←', async () => await title() === order.at(-2));
    await page.keyboard.press('End'); const last = await page.inputValue('#r-page'); await page.keyboard.press('Alt+ArrowLeft'); await until('上一層', async () => !await page.isVisible('#reader')); await page.keyboard.press('Alt+ArrowRight'); await until('回到漫畫', async () => await page.isVisible('#reader') && await title() === order.at(-2)); assert.equal(await page.inputValue('#r-page'), last);
    await page.keyboard.press('Escape'); await until('回到所在的資料夾', async () => (await names()).includes(order.at(-2)));
    // 從資料夾裡走到外面，離開時回到外面
    await menu('.root button'); await open('星海列車'); await open('第11話'); await until('第11話', async () => await title() === '第11話');
    const after = order[order.indexOf('第11話') + 1]; await page.mouse.move(640, 20); await page.click('#r-next'); await until('走出去', async () => await title() === after);
    await page.keyboard.press('Escape'); await until('外面', async () => (await names()).includes(after)); assert.equal(await focused(), after);
    await menu('.root button');
  });
  await step('側邊清單：Tab 打開，方向鍵選漫畫，不擠壓頁面', async () => {
    const press = k => page.keyboard.press(k), shown = () => page.isVisible('#shelf'), on = () => page.evaluate(() => document.activeElement.title || document.activeElement.id), title = () => page.textContent('#r-title');
    const vertical = () => page.$eval('#reader', r => r.classList.contains('vertical')), was = await vertical(), history = await page.evaluate(() => data.history);
    await open('星海列車'); await open('第2話'); await until('打開', async () => (await title()).includes('第2話')); if (await vertical()) await press('m'); await page.mouse.move(400, 400);
    const place = () => page.$eval('#pages', p => JSON.stringify([p.clientWidth, p.querySelector('img:not([hidden])')?.getBoundingClientRect().x])), before = await place(), number = await page.inputValue('#r-page');
    await press('Tab'); await until('清單', shown); assert.equal(await on(), '第2話'); assert.equal(await place(), before, '漫畫不會被擠壓'); assert(await page.$eval('#reader', r => r.classList.contains('clean')), '上方列不會跟著出現');
    assert.deepEqual(await page.$$eval('#shelf .now', n => n.map(x => x.title)), ['第2話']); await sleep(300); await shot('60-shelf');
    await page.locator('#shelf-grid .now').click({ button: 'right' }); await until('選單', () => page.isVisible('#item-menu')); assert.equal(await page.locator('#item-menu button').count(), 1); const playing = await title(); await page.click('#item-menu button'); await until('檔案總管', () => fs.readFileSync(path.join(tmp, 'revealed.txt'), 'utf8').includes('第2話')); fs.rmSync(path.join(tmp, 'revealed.txt')); assert(await shown() && await title() === playing);
    await page.mouse.move(500, 400); await sleep(200); assert(await shown(), '滑鼠離開也不收');
    await press('ArrowDown'); const other = await on(); assert.notEqual(other, '第2話'); assert.equal(await page.inputValue('#r-page'), number, '方向鍵不翻頁');
    await press('Enter'); await until('換漫畫', async () => (await title()).includes(other)); assert(await shown()); assert.equal(await on(), other); assert.deepEqual(await page.$$eval('#shelf .now', n => n.map(x => x.title)), [other]);
    // 上層資料夾：可以換到別的系列
    for (let i = 0; i < 20 && await on() !== '上一層資料夾'; i++) await press('ArrowUp'); await press('Enter'); await until('上一層', async () => await on() === '星海列車'); await sleep(200); await shot('61-shelf-up');
    await press('Enter'); await until('進資料夾', () => page.isVisible('#shelf-grid [title="第2話"]')); assert((await title()).includes(other), '漫畫沒有變');
    // 上方列和清單同時出現時，按鈕不會被擋住
    await page.mouse.move(400, 5); await sleep(400); const right = await page.$eval('#r-full', b => b.getBoundingClientRect().right), left = await page.$eval('#shelf', s => s.getBoundingClientRect().left); assert(right <= left, right + ' ' + left); await shot('62-both');
    await page.click('#r-settings-button'); assert(await page.isVisible('#r-settings')); await press('Escape'); await page.mouse.move(400, 500);
    // 寬度、每行數量、卡片大小
    await page.click('#shelf-settings-button'); await press('ArrowDown'); assert.equal(await page.evaluate(() => document.activeElement.id), 'shelf-width'); const w = () => page.$eval('#shelf', s => s.offsetWidth), narrow = await w();
    await press('Enter'); for (let i = 0; i < 14; i++) await press('ArrowRight'); await press('Enter'); assert(await w() > narrow + 150); const cols = () => page.$eval('#shelf-grid', g => getComputedStyle(g).gridTemplateColumns.split(' ').length); assert(await cols() >= 3);
    await page.fill('#shelf-columns', '2'); assert.equal(await cols(), 2); await sleep(200); await shot('63-shelf-settings');
    await page.click('#shelf-columns-auto'); await page.click('#shelf-width-auto'); await press('Escape'); assert.equal(await w(), narrow);
    await page.locator('#shelf-grid .shelf-card').first().focus(); await press('Tab'); await until('收起來', async () => !await shown()); const at = await page.inputValue('#r-page'); await press('ArrowRight'); await until('方向鍵又是翻頁', async () => await page.inputValue('#r-page') !== at);
    await page.mouse.move(1275, 400, { steps: 3 }); await until('滑鼠碰右邊', shown); await page.mouse.move(400, 400, { steps: 3 }); await until('離開就收', async () => !await shown());
    if (was) await press('m'); await press('Escape'); if (await page.isVisible('#reader')) await press('Escape'); await until('關閉', async () => !await page.isVisible('#reader')); await page.evaluate(h => { data.history = h; save('history'); }, history); await menu('.root button');
  });
  await step('搜尋', async () => {
    await page.fill('#search', '第２話');
    await until('結果', async () => (await names()).join() === '第2話');
    assert.equal(await page.textContent('.sub'), '星海列車');
    await page.fill('#search', '沒有這部'); await until('沒有結果', () => page.isVisible('#empty'));
    await page.fill('#search', ''); await until('回到書庫', async () => (await names()).includes('單行本'));
  });
  await step('標籤：新增多個、選現有的、取消、篩選', async () => {
    await addTag('雨天咖啡館', '療癒', '短篇'); assert.deepEqual(await tagsOf('雨天咖啡館'), ['療癒', '短篇']);
    await addTag('星海列車', '科幻');
    await card('星海列車').locator('.add').click(); await page.click('#tag-list .go:text-is("療癒")'); await shot('20-tag-menu');
    await page.keyboard.press('Escape'); assert.deepEqual(await tagsOf('星海列車'), ['科幻', '療癒']);
    await page.click('#search'); assert.equal(await page.textContent('#search-panel button >> nth=0'), '◷ 觀看紀錄');
    assert.equal((await page.$$('#search-tags .tag:not(.kind) .go')).length, 3);
    await page.click('#search-tags button:text-is("療癒")'); assert.deepEqual(await names(), ['星海列車', '雨天咖啡館']);
    await shot('6-tags');
    await page.click('#search-tags button:text-is("短篇")'); assert.deepEqual(await names(), ['雨天咖啡館']);
    await page.fill('#search', '沒有'); await until('加上文字', async () => (await names()).length === 0);
    await page.keyboard.press('Escape'); assert((await names()).includes('單行本')); assert(!await page.isVisible('#search-panel'));
    await card('雨天咖啡館').locator('.tag button:not(.go)').nth(1).click(); assert.deepEqual(await tagsOf('雨天咖啡館'), ['療癒']);
    await page.click('#search'); assert.equal((await page.$$('#search-tags .tag:not(.kind) .go')).length, 2); // 沒人用的標籤消失
    await page.keyboard.press('ArrowDown'); assert.equal(await page.evaluate(() => document.activeElement.id), 'go-history');
    await page.keyboard.press('Escape'); assert(!await page.isVisible('#search-panel'));
  });
  await step('換漫畫庫後，從標籤和紀錄跨庫開啟', async () => {
    picked = lib2; await menu('#add-root');
    await until('B 庫', async () => (await names()).includes('另一部'));
    await byTag('療癒'); assert.deepEqual((await names()).sort(), ['星海列車', '雨天咖啡館']); // 別的漫畫庫也找得到
    await history(); await covers(); await shot('7-history');
    const h = await names(); assert.equal(h.filter(x => x === '星海列車').length, 1);
    await open('星海列車');
    await until('讀者', () => page.isVisible('#reader'));
    await until('圖片', () => page.$eval('#pages img', i => i.naturalWidth > 0));
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); assert.equal(await nowPage(), 3);
    await page.keyboard.press('Escape');
  });
  await step('重開程式：設定、標籤、頁數都還在', async () => {
    await sleep(500); await page.close(); child.stdin.end(); await sleep(300);
    await boot();
    await until('書庫', async () => (await names()).includes('單行本'));
    await history(); await open('星海列車');
    await until('打開', () => page.isVisible('#reader'));
    assert.equal(await nowPage(), 3);
    assert(await page.$('#reader.single'));
    await page.keyboard.press('Escape');
    await byTag('療癒'); assert.equal((await names()).length, 2);
    await page.keyboard.press('Escape');
  });
  const has = p => fs.existsSync(path.join(lib, p));
  const toastText = () => page.textContent('#toast span');
  const row = name => page.locator('#move-list button', { hasText: name });
  await step('一次移動多個資料夾，標籤和紀錄跟著搬', async () => {
    await menu('.root button');
    await press('星海列車');
    await until('長按開始選取', async () => (await page.textContent('#selected-count')) === '已選 1 個');
    assert(!await page.isVisible('#crumbs button')); // 長按放開不會打開
    await open('雨天咖啡館');
    await until('已選 2 個', async () => (await page.textContent('#selected-count')) === '已選 2 個');
    await shot('8-select');
    await page.click('#move');
    assert(await row('星海列車').isDisabled(), '不能移到自己裡面');
    await row('單行本').click(); await shot('9-move');
    await page.click('#move-ok');
    await until('搬過去', () => has('單行本/星海列車/第1話/1.jpg') && has('單行本/雨天咖啡館/1.jpg') && !has('星海列車') && !has('雨天咖啡館'));
    await until('畫面更新', async () => !(await names()).includes('星海列車'));
    assert((await toastText()).startsWith('2 個項目已移動到'), await toastText());
    await byTag('療癒'); await covers(); await open('雨天咖啡館');
    await until('從標籤打開', () => page.$eval('#pages img', i => i.naturalWidth > 0)); await page.keyboard.press('Escape');
    await history(); await covers(); await open('星海列車');
    await until('從紀錄打開', () => page.$eval('#pages img', i => i.naturalWidth > 0)); assert.equal(await nowPage(), 3);
    await page.keyboard.press('Escape');
    assert.equal((await names()).filter(n => n === '星海列車').length, 1);
  });
  await step('移動後復原', async () => {
    await menu('.root button');
    await card('山丘上的貓').locator('.open').click({ button: 'right' }); assert(!await page.isVisible('#actions'), '右鍵不會選取');
    await press('山丘上的貓');
    await page.click('#move'); await row('空資料夾').click(); await page.click('#move-ok');
    await until('搬過去', () => has('空資料夾/山丘上的貓/1.jpg'));
    await page.click('#toast button');
    await until('復原', () => has('山丘上的貓/1.jpg') && !has('空資料夾/山丘上的貓'));
    await until('畫面', async () => (await names()).includes('山丘上的貓'));
  });
  await step('同名不覆蓋，其他照常移動；新增資料夾', async () => {
    fs.mkdirSync(path.join(lib, '單行本/山丘上的貓')); fs.writeFileSync(path.join(lib, '單行本/山丘上的貓/原本.txt'), 'x');
    await card('山丘上的貓').locator('.open').click({ modifiers: ['Control'] });
    await card('100% 甜 #1 \\[完\\]').locator('.open').click({ modifiers: ['Control'] });
    await page.click('#move'); await row('單行本').click(); await page.click('#move-ok');
    await until('失敗說明', () => page.isVisible('#ask-dialog')); await shot('10-failed');
    assert((await page.textContent('#ask-dialog p')).includes('山丘上的貓：目的地已經有同名'));
    assert(has('山丘上的貓/1.jpg') && has('單行本/山丘上的貓/原本.txt') && has('單行本/100% 甜 #1 [完]/1.webp'));
    await page.click('#ask-dialog button >> nth=0');
    await card('山丘上的貓').locator('.open').click({ modifiers: ['Control'] });
    await page.click('#move');
    await page.fill('#new-name', 'a/b'); await page.keyboard.press('Enter');
    await until('名稱不合法', async () => (await page.textContent('#move-note')).includes('不能包含'));
    await page.fill('#new-name', '看完的'); await page.keyboard.press('Enter');
    await until('選到新資料夾', async () => (await page.textContent('#move-list .picked').catch(() => '')) === '看完的');
    await page.click('#move-ok'); await until('搬進新資料夾', () => has('看完的/山丘上的貓/1.jpg'));
    await until('畫面', async () => (await names()).includes('看完的'));
  });
  await step('搜尋結果全選，外層和裡面同時選到只處理外層', async () => {
    await page.fill('#search', '星海'); await until('結果', async () => (await names()).length === 1);
    await page.fill('#search', '話'); await until('結果', async () => (await names()).length === 4);
    await press('第1話'); await page.keyboard.press('Control+a');
    assert.equal(await page.textContent('#selected-count'), '已選 4 個');
    await page.keyboard.press('Escape'); assert(!await page.isVisible('#actions'));
    await page.fill('#search', ''); await until('書庫', async () => (await names()).includes('看完的')); await page.keyboard.press('Escape');
  });
  await step('刪除：先詢問，取消不刪，確定後丟到回收筒', async () => {
    await until('書庫', async () => (await names()).includes('看完的'));
    await card('看完的').locator('.open').click({ modifiers: ['Control'] });
    await card('空資料夾').locator('.open').click({ modifiers: ['Shift'] });
    await page.keyboard.press('Delete'); await until('詢問', () => page.isVisible('#ask-dialog')); await shot('11-delete');
    await page.keyboard.press('Escape'); await sleep(200); assert(has('看完的'));
    const count = Number((await page.textContent('#selected-count')).match(/\d+/)[0]);
    await page.click('#delete'); await page.click('#ask-dialog button >> nth=1');
    await until('刪除', () => !has('看完的') && !has('空資料夾'));
    assert.equal(fs.readdirSync(bin).length, count);
    assert(fs.existsSync(path.join(bin, '看完的/山丘上的貓/1.jpg')));
    await until('畫面', async () => !(await names()).includes('看完的'));
  });
  await step('後端拒絕危險的路徑', async () => {
    const call = (method, args) => page.evaluate(([m, a]) => host.call(m, a), [method, { root: lib, ...args }]);
    fs.mkdirSync(path.join(tmp, 'outside'), { recursive: true });
    for (const p of ['', '.', '..', '../outside', '單行本/../..', tmp]) {
      assert.equal((await call('delete', { paths: [p] })).done.length, 0, p);
      assert.equal((await call('move', { items: [{ path: p, dest: '單行本' }] })).done.length, 0, p);
    }
    assert.equal((await call('move', { items: [{ path: '單行本', dest: '單行本/星海列車' }] })).done.length, 0);
    assert.equal((await call('move', { items: [{ path: '單行本', dest: '../outside' }] })).done.length, 0);
    assert(has('單行本/星海列車') && fs.existsSync(path.join(tmp, 'outside')));
  });
  await step('只用方向鍵、Enter、Esc 瀏覽', async () => {
    const k = async (...keys) => { for (const x of keys) await page.keyboard.press(x); };
    await menu('.root button'); await until('焦點', async () => await focused() === '單行本');
    await k('ArrowRight', 'ArrowLeft'); assert.equal(await focused(), '單行本');
    await k('Enter'); await until('進入', async () => (await names()).includes('花與劍'));
    const list = await names(), target = list.indexOf('星海列車');
    for (let i = 0; i < list.length && await focused() !== '星海列車'; i++) await k('ArrowRight');
    assert(target >= 0 && await focused() === '星海列車');
    await k('Enter'); await until('第1話', async () => await focused() === '第1話');
    await k('ArrowRight', 'Enter'); await until('閱讀', () => page.isVisible('#reader'));
    await k('End', 'ArrowRight'); await until('提示', () => page.isVisible('#prompt'));
    await k('Enter'); await until('第10話', async () => (await page.textContent('#r-title span')) === '第10話');
    await k('Escape'); assert.equal(await focused(), '第10話'); await shot('12-keyboard');
    await k('Escape'); assert.equal(await focused(), '星海列車');
    await k('Escape'); assert.equal(await focused(), '單行本');
    // 直式：捲到底再按一次 ↓ 會詢問下一話
    await page.fill('#search', '第1話'); await until('搜尋', async () => (await names()).length === 1);
    await k('Enter', 'Enter'); await until('閱讀', () => page.isVisible('#reader'));
    await k('m'); await until('直式', () => page.$('#reader.vertical')); await k('End'); await sleep(700);
    await until('到底', () => page.$eval('#pages', p => { p.scrollTop = 1e9; return p.scrollTop + p.clientHeight >= p.scrollHeight - 2; }));
    await k('ArrowDown'); await until('詢問', () => page.isVisible('#prompt')); await k('Escape', 'm', 'Escape', 'Escape');
    assert((await names()).includes('單行本'));
  });
  await step('上下移動對齊欄位', async () => {
    await page.click('#settings-button'); await page.fill('#set-columns', '2'); await page.keyboard.press('Escape');
    await until('兩欄', () => page.$eval('#grid', g => getComputedStyle(g).gridTemplateColumns.split(' ').length === 2));
    await page.fill('#search', '話'); await until('結果', async () => (await names()).length === 4);
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowDown');
    assert.equal(await focused(), (await names())[3]);
    await page.keyboard.press('ArrowUp'); assert.equal(await focused(), (await names())[1]);
    await page.keyboard.press('Escape');
  });
  await step('設定：字體大小、字體、每行數量', async () => {
    await page.click('#settings-button');
    await page.fill('#set-size', '130'); await page.click('[data-font=iansui]'); await page.fill('#set-columns', '4');
    await until('字型', () => page.evaluate(() => document.fonts.check('16px iansui', '漫') && getComputedStyle(document.body).fontFamily.startsWith('iansui')));
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), '24.96px');
    await sleep(300); await shot('13-settings');
    const grid = () => page.$eval('#grid', g => { const c = g.querySelector('.card').getBoundingClientRect(); return [getComputedStyle(g).gridTemplateColumns.split(' ').length, Math.round(c.width)]; });
    assert.deepEqual(await grid(), [4, 250]); await page.fill('#set-columns', '3'); assert.deepEqual(await grid(), [3, 250], '數量不影響大小');
    await page.fill('#set-card', '200'); assert.deepEqual(await grid(), [3, 200], '大小不影響數量');
    await page.click('#columns-auto'); assert.deepEqual(await grid(), [5, 200]); assert.equal(await page.textContent('#set-columns-value'), '5');
    await page.click('#card-auto'); assert.deepEqual(await grid(), [4, 250]); assert.equal(await page.textContent('#set-card-value'), '100%');
    assert.equal(await page.textContent('#fonts button:last-child'), '系統字型');
    await page.click('#set-reset'); assert(await page.evaluate(() => getComputedStyle(document.body).fontFamily.startsWith('noto-sans-tc') && getComputedStyle(document.documentElement).fontSize === '19.2px')); await page.click('#settings-button');
    assert(!await page.isVisible('#settings'), '再按一次會關閉');
    await page.click('#place-menu'); await shot('14-menu'); await page.keyboard.press('Escape'); assert(!await page.isVisible('#menu'));
  });
  await step('四個主題', async () => {
    await page.click('#settings-button');
    for (const id of ['sea', 'paper', 'celadon', 'night']) {
      await page.click(`#themes [data-theme=${id}]`); await sleep(100); await shot('40-' + id);
      // 文字和底色要看得清楚
      const low = await page.evaluate(() => { const css = getComputedStyle(document.documentElement), v = n => css.getPropertyValue('--' + n).trim();
        const light = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
        const ratio = (a, b) => { const [x, y] = [light(v(a)), light(v(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
        return [['text', 'bg'], ['text', 'raise'], ['dim', 'bg'], ['dim', 'panel'], ['on-fill', 'fill'], ['tag-text', 'tag']].map(p => [...p, ratio(...p)]).filter(p => p[2] < 4.5); });
      assert.deepEqual(low, [], id);
    }
    await page.click('#themes [data-theme=paper]'); await page.keyboard.press('Escape'); await shot('41-paper');
    await until('存檔', () => JSON.parse(fs.readFileSync(path.join(dataDir, 'UserData/settings.json'), 'utf8')).background === '#f3ede2');
    await page.click('#settings-button'); await page.click('#themes [data-theme=night]'); await page.keyboard.press('Escape');
  });
  await step('匯入字體：使用、不能用的檔案、移除', async () => {
    const font = path.join(tmp, 'font.ttf'), folder = path.join(dataDir, 'UserData/fonts');
    fs.copyFileSync(path.join(web, 'fonts/huninn.woff2'), font);
    await page.click('#settings-button'); await page.click('#import-font');
    await until('套用', () => page.evaluate(() => getComputedStyle(document.body).fontFamily.startsWith('"own-font.ttf') && document.fonts.check('16px "own-font.ttf"')));
    assert(fs.existsSync(path.join(folder, 'font.ttf'))); await shot('42-own-font');
    fs.writeFileSync(font, 'not a font'); await page.click('#import-font');
    await until('不能用', async () => (await page.textContent('#toast span')).includes('不是可以使用的字體')); assert.deepEqual(fs.readdirSync(folder), ['font.ttf']);
    errors.splice(0, errors.length, ...errors.filter(e => !/font/i.test(e))); // 瀏覽器自己會記一筆壞字體
    await page.click('#own-fonts button >> nth=1'); await page.click('#ask-dialog button >> nth=1');
    await until('移除', () => fs.readdirSync(folder).length === 0 && page.evaluate(() => getComputedStyle(document.body).fontFamily.startsWith('noto-sans-tc')));
    if (await page.isVisible('#settings')) await page.keyboard.press('Escape');
  });
  await step('快捷鍵說明：指著、點開、三種關閉方式', async () => {
    await page.hover('#help'); assert(await page.isVisible('#help-tip')); const box = await page.$eval('#help-tip', e => { const b = e.getBoundingClientRect(); return [b.left >= 0, b.bottom <= innerHeight, b.right <= innerWidth]; }); assert.deepEqual(box, [true, true, true], '小說明超出畫面'); await shot('15-tip');
    const open = async () => { await page.click('#help'); assert(await page.isVisible('#help-dialog')); };
    await open(); await shot('16-help'); await page.keyboard.press('Escape'); assert(!await page.isVisible('#help-dialog'));
    await open(); await page.click('#help-close'); assert(!await page.isVisible('#help-dialog'));
    await open(); await page.mouse.click(20, 700); assert(!await page.isVisible('#help-dialog'));
  });
  await step('第一次建立時顯示進度', async () => {
    const big = path.join(tmp, '大漫畫庫');
    for (let i = 0; i < 15000; i++) { fs.mkdirSync(path.join(big, `${i % 30}`, `漫畫 ${i}`), { recursive: true }); fs.writeFileSync(path.join(big, `${i % 30}`, `漫畫 ${i}`, '1.jpg'), ''); }
    progress.length = 0; picked = big; await menu('#add-root');
    await page.waitForFunction(() => document.querySelector('#empty progress')?.value > 0); await shot('17-progress');
    await until('完成', async () => (await names()).length === 30);
    assert(progress.at(-1).comics > 100 && progress.at(-1).videos === 0, '漫畫和影片分開算');
    const values = progress.map(p => p.value);
    assert(values.length > 1 && values.every((v, i) => v <= 1 && (!i || v >= values[i - 1])), values.join());
    await page.click('#place-menu'); await page.click('.root:last-child > button:last-child');
    await until('回到', async () => (await names()).includes('單行本'));
    await page.keyboard.press('Escape');
  });
  await step('選取時外框維持', async () => {
    await menu('.root button'); await page.evaluate(() => { data.tags = data.tags.filter(t => t.path === '單行本'); tags.changed(); library.render(); }); if (!(await tagsOf('單行本')).length) await addTag('單行本', '書籤');
    await press('單行本');
    const ring = () => card('單行本').locator('.cover').evaluate(c => getComputedStyle(c, '::before').boxShadow);
    await card('單行本').hover(); assert((await ring()).includes('6px'), await ring()); await shot('21-picked');
    await page.click('#select-done');
    for (const [a, b] of [['#search', 640]]) { const x = await page.$eval(a, e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.width]; }); assert(Math.abs(x[0] - b) < 2 && x[1] === 360, x.join()); }
  });
  await step('很長的漫畫名稱完整顯示、上下置中', async () => {
    const long = '這是一個非常非常長的漫畫名稱'.repeat(5);
    fs.cpSync(path.join(lib, '單行本/花與劍'), path.join(lib, long), { recursive: true });
    await until('出現', async () => (await names()).includes(long)); await open(long);
    await until('打開', () => page.isVisible('#reader')); await page.mouse.move(640, 5); await sleep(300); await shot('22-long');
    const mid = await page.$$eval('#r-back, #r-title, #r-page, #r-full', n => n.map(e => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; }));
    assert(Math.max(...mid) - Math.min(...mid) < 2, mid.join());
    assert(await page.$eval('#r-title b', b => b.scrollWidth <= b.clientWidth && b.getBoundingClientRect().height > 30));
    await page.keyboard.press('Escape');
  });
  await step('文字可以反白、不會打開；名稱都靠左；路徑每格一樣', async () => {
    await menu('.root button'); await page.keyboard.press('Escape');
    const box = await card('單行本').locator('.name').boundingBox();
    await page.mouse.move(box.x + 1, box.y + 8); await page.mouse.down(); await page.mouse.move(box.x + 90, box.y + 8, { steps: 4 }); await sleep(600); await page.mouse.up();
    assert.equal(await page.evaluate(() => getSelection().toString().trim()), '單行本');
    assert(!await page.isVisible('#actions') && (await names()).includes('單行本'));
    const align = n => card(n).locator('.name').evaluate(e => getComputedStyle(e).textAlign);
    assert.notEqual(await align('單行本'), 'center');
    await open('單行本'); await open('星海列車');
    const gaps = await page.$$eval('#crumbs > *', n => n.map(e => { const r = e.getBoundingClientRect(); return [r.left, r.right]; }));
    const place = await page.$eval('#place-menu', e => e.getBoundingClientRect().right);
    for (const [a, b] of [[gaps[0][0] - place, gaps[1][0] - gaps[0][1]], [gaps[2][0] - gaps[1][1], gaps[3][0] - gaps[2][1]]]) assert(Math.abs(a - b) < 0.6, JSON.stringify(gaps));
    await page.hover('#crumbs button >> nth=0'); await shot('27-crumbs'); await page.click('#crumbs button >> nth=0');
  });
  await step('標籤：點了篩選、長按改名、合併、刪除', async () => {
    const chip = t => page.locator('#tag-list .tag', { has: page.locator(`.go:text-matches("^(✓ )?${t}$")`) });
    const hold = async t => { await chip(t).locator('.go').hover(); await page.mouse.down(); await sleep(550); await page.mouse.up(); await page.waitForSelector('.tag-edit'); };
    await addTag('花與劍', '動作', '長篇'); await addTag('星海列車', '動作', '科幻');
    await card('花與劍').locator('.add').click();
    await hold('動作'); await shot('23-edit'); await page.keyboard.press('Escape');
    assert(await page.isVisible('#tag-menu') && !await page.$('.tag-edit'), 'Esc 只取消改名'); assert.deepEqual(await tagsOf('花與劍'), ['動作', '長篇']);
    await hold('動作'); await page.fill('.tag-edit', '冒險'); await page.keyboard.press('Enter');
    await until('改名', async () => (await tagsOf('花與劍')).join() === '冒險,長篇' && (await tagsOf('星海列車')).join() === '冒險,科幻');
    await hold('冒險'); await page.fill('.tag-edit', '奇幻冒險'); await page.click('#tag-menu h3'); // 點別的地方也會儲存
    await until('失焦儲存', async () => (await tagsOf('星海列車')).join() === '奇幻冒險,科幻');
    await hold('科幻'); await page.fill('.tag-edit', '長篇'); await page.keyboard.press('Enter');
    await until('合併詢問', () => page.isVisible('#ask-dialog')); await page.click('#ask-dialog button >> nth=1');
    await until('合併', async () => (await tagsOf('星海列車')).join() === '奇幻冒險,長篇');
    await until('選單回來', () => page.isVisible('#tag-menu'));
    await chip('長篇').locator('button').nth(1).click(); await until('刪除詢問', () => page.isVisible('#ask-dialog')); await shot('24-delete-tag');
    await page.click('#ask-dialog button >> nth=0'); await until('取消', () => page.isVisible('#tag-menu')); assert.deepEqual(await tagsOf('花與劍'), ['奇幻冒險', '長篇']);
    await chip('長篇').locator('button').nth(1).click(); await page.click('#ask-dialog button >> nth=1');
    await until('刪除', async () => (await tagsOf('花與劍')).join() === '奇幻冒險' && (await tagsOf('星海列車')).join() === '奇幻冒險');
    await page.keyboard.press('Escape'); await until('選單關閉', async () => !await page.isVisible('#tag-menu'));
    await card('花與劍').locator('.go').click(); assert.deepEqual((await names()).sort(), ['星海列車', '花與劍']);
    assert.equal(await page.textContent('#place'), '#奇幻冒險'); await covers(); await shot('25-by-tag');
    await page.keyboard.press('Escape'); assert.equal(await page.textContent('#crumbs .here'), '單行本'); await shot('26-folder');
  });
  await step('四種語言', async () => {
    const pick = async id => { await page.click('#settings-button'); await page.click(`[data-lang=${id}]`); };
    const han = /[\u4e00-\u9fff]/;
    for (const [id, title] of [['en', 'Ho-Kua-Box'], ['ja', 'Ho-Kua-Box'], ['ko', 'Ho-Kua-Box']]) {
      await pick(id); assert.equal(await page.title(), title); await sleep(150); await shot('28-' + id);
      if (id !== 'ja') { // 畫面上不能還有中文（漫畫名稱、標籤、字型和語言名稱除外）
        const left = await page.evaluate(() => { const out = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          while (w.nextNode()) if (w.currentNode.parentElement.checkVisibility() && !w.currentNode.parentElement.closest('script, .name, .sub, .tags, #languages, #crumbs, #place, #roots, #tag-list, #tag-menu h3, #search-tags, #toast, #r-title, #move-list, #move-dialog, #ask-dialog, #r-page')) out.push(w.currentNode.data); return out; });
        assert.deepEqual(left.filter(t => han.test(t)), []);
      }
      await page.keyboard.press('Escape');
    }
    await page.hover('#help'); assert(await page.$eval('#help-tip', e => e.getBoundingClientRect().bottom <= innerHeight)); await page.click('#help'); await shot('29-help-ko'); assert(!/[\u4e00-\u9fff]/.test(await page.textContent('#help-dialog')), '韓文說明裡不能有漢字'); assert(await page.$eval('#help-dialog', e => e.scrollHeight <= e.clientHeight), '說明不用捲動'); await page.keyboard.press('Escape');
    await pick('en'); await page.keyboard.press('Escape');
    assert.equal(await page.textContent('#status'), '5 items'); assert.equal(await page.getAttribute('#search', 'placeholder'), 'Search the library');
    await card('花與劍').locator('.open').click({ modifiers: ['Control'] }); await page.keyboard.press('Delete');
    assert.equal(await page.textContent('#ask-dialog h3'), 'Delete “花與劍”?'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => host.call('folders', { root: 'x' }).catch(e => e.message)), 'The library has changed');
    await pick('zh-Hant'); await page.keyboard.press('Escape'); assert.equal(await page.textContent('#status'), '5 個項目');
  });
  await step('備份：匯出、刪掉標籤、匯入後回來，現有的不會不見', async () => {
    const button = async id => { if (!await page.isVisible('#settings')) await page.click('#settings-button'); await page.click(id); };
    await button('#export'); await until('匯出', async () => (await toastText()) === '備份已存好');
    const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'backup.json'), 'utf8')); assert('folderCovers' in saved && saved.tags.length >= 2 && saved.history.length && saved.settings.roots.length);
    await page.keyboard.press('Escape');
    await card('花與劍').locator('.tag button:not(.go)').first().click(); await addTag('花與劍', '後來加的'); assert.deepEqual(await tagsOf('花與劍'), ['後來加的']);
    await button('#import'); await until('匯入', async () => (await toastText()).startsWith('匯入完成'));
    assert.deepEqual((await tagsOf('花與劍')).sort(), ['奇幻冒險', '後來加的'].sort());
    const files = fs.readdirSync(path.join(dataDir, 'UserData/backups')); assert(files.some(f => f.startsWith('daily-')) && files.some(f => f.startsWith('before-import-')), files.join());
    fs.writeFileSync(path.join(tmp, 'backup.json'), '[1]'); await button('#import'); await until('不是備份', async () => (await toastText()).includes('這不是好看櫃的備份檔'));
    fs.writeFileSync(path.join(tmp, 'backup.json'), JSON.stringify(saved)); await page.keyboard.press('Escape');
  });
  await step('漫畫庫換了位置：標籤和紀錄可以接回來', async () => {
    const moved = path.join(tmp, '新硬碟');
    await menu('.root button'); await until('根目錄', async () => (await names()).includes('單行本'));
    const tagged = await tagsOf('單行本');
    fs.renameSync(lib, moved); picked = moved; await menu('#add-root');
    await until('詢問', () => page.isVisible('#ask-dialog')); await shot('30-relink'); assert.deepEqual(await tagsOf('單行本'), []);
    await page.click('#ask-dialog button >> nth=1');
    await until('接上', async () => tagged.length && (await tagsOf('單行本')).join() === tagged.join());
    await history(); await open('星海列車'); await until('打開', () => page.$eval('#pages img', i => i.naturalWidth > 0)); await page.keyboard.press('Escape');
    // 換回來，給後面的測試用
    fs.renameSync(moved, lib); picked = lib; await menu('#add-root');
    await until('詢問', () => page.isVisible('#ask-dialog')); await page.click('#ask-dialog button >> nth=1');
    await until('接上', async () => (await tagsOf('單行本')).join() === tagged.join());
  });
  await step('選取多個，一起加入和移除標籤', async () => {
    const pick = n => card(n).locator('.open').click({ modifiers: ['Control'] });
    await open('單行本'); await pick('花與劍'); await pick('雨天咖啡館'); await pick('星海列車');
    const order = await page.$$eval('#actions button', b => b.map(x => x.id)); assert.deepEqual(order, ['move', 'tag-add', 'tag-remove', 'delete', 'select-done', 'set-cover']);
    await page.click('#tag-add'); await page.fill('#tag-name', '想重看'); await page.keyboard.press('Enter');
    for (const n of ['花與劍', '雨天咖啡館', '星海列車']) assert((await tagsOf(n)).includes('想重看'), n);
    await page.click('#tag-list .go:text-matches("後來加的")'); assert((await tagsOf('雨天咖啡館')).includes('後來加的')); await shot('32-tag-many');
    assert.deepEqual((await tagsOf('100% 甜 #1 \\[完\\]')), []);
    await page.keyboard.press('Escape'); assert.equal(await page.textContent('#selected-count'), '已選 3 個', '選取還在');
    await page.click('#tag-remove'); await shot('33-untag'); await page.click('#tag-list .go:text-matches("想重看")');
    for (const n of ['花與劍', '雨天咖啡館', '星海列車']) { const t = await tagsOf(n); assert(!t.includes('想重看') && t.includes('後來加的'), n); }
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); assert((await names()).includes('單行本'));
  });
  await step('標籤最多兩行，按 … 展開和收回；各卡片的標籤對齊', async () => {
    await open('單行本');
    const all = ['後來加的', '很長的標籤名稱一', '很長的標籤名稱二', '很長的標籤名稱三', '短', '很長的標籤名稱四'];
    await addTag('雨天咖啡館', ...all.slice(1)); const row = card('雨天咖啡館').locator('.tags');
    const shown = () => row.locator('.tag:visible').count(), high = async () => (await row.boundingBox()).height;
    await until('收起', async () => await shown() < 6); const small = await high(); assert(small < 70, small); await shot('34-folded');
    assert(await row.locator('.add').isVisible());
    await row.locator('.more').click(); assert.equal(await shown(), 6); assert(await high() > small); await shot('35-unfolded');
    await row.locator('.more').click(); assert(await shown() < 6); assert.equal(await high(), small);
    const tops = await page.$$eval('.card .tags', n => n.map(e => e.getBoundingClientRect().top)); assert.equal(new Set(tops.slice(0, 4)).size, 1);
  });
  await step('搜尋欄：找標籤、只剩篩選後還有的標籤、改名、刪除', async () => {
    const listed = () => page.$$eval('#search-tags .tag:not(.kind) .go', n => n.map(b => b.textContent));
    await addTag('100% 甜 #1 \\[完\\]', '甜的'); await page.click('#search');
    assert((await listed()).includes('甜的'));
    await page.fill('#tag-search', '名稱二'); assert.deepEqual(await listed(), ['很長的標籤名稱二']); await page.keyboard.press('Enter');
    assert.deepEqual(await names(), ['雨天咖啡館']); assert.equal(await page.inputValue('#tag-search'), '');
    assert.equal((await listed()).length, 6); assert(!(await listed()).includes('甜的')); await shot('36-remaining');
    const go = page.locator('#search-tags .go:text-is("短")'); await go.hover(); await page.mouse.down(); await sleep(550); await page.mouse.up();
    await page.fill('#search-tags .tag-edit', '短篇集'); await shot('37-panel-edit'); await page.keyboard.press('Enter');
    await until('改名', async () => (await tagsOf('雨天咖啡館')).includes('短篇集') && (await listed()).includes('短篇集'));
    await page.locator('#search-tags .tag', { hasText: '名稱二' }).locator('button').nth(1).click(); await page.click('#ask-dialog button >> nth=1');
    await until('刪掉正在篩選的標籤後回到書庫', async () => (await page.textContent('#crumbs')).includes('單行本') && !(await tagsOf('雨天咖啡館')).includes('很長的標籤名稱二'));
    await page.keyboard.press('Escape'); assert(!await page.isVisible('#search-panel')); await page.keyboard.press('Escape'); assert((await names()).includes('單行本'));
  });
  await step('重新命名：Enter、點別處、Esc、同名、大小寫，標籤和紀錄跟著改', async () => {
    const pen = n => card(n).locator('.pen').click(), box = () => page.isVisible('.rename'), read = n => JSON.parse(fs.readFileSync(path.join(dataDir, 'UserData', n + '.json'), 'utf8'));
    await menu('.root button'); await until('根目錄', async () => (await names()).includes('單行本'));
    const tagged = await tagsOf('單行本'); assert(tagged.length); await shot('43-pens');
    const records = read('history').filter(h => h.root === lib && h.path.startsWith('單行本/')).length; assert(records > 0);
    await pen('單行本'); await page.fill('.rename', '別的'); await page.keyboard.press('Escape'); assert(!await box() && has('單行本') && (await names()).includes('單行本'));
    await pen('單行本'); await page.fill('.rename', '書櫃 A'); await shot('44-rename'); await page.keyboard.press('Enter');
    await until('改名', async () => has('書櫃 A') && !has('單行本') && (await names()).includes('書櫃 A') && !(await names()).includes('單行本'));
    assert.deepEqual(await tagsOf('書櫃 A'), tagged); assert.equal(await focused(), '書櫃 A');
    await until('紀錄', () => read('history').filter(h => h.path.startsWith('書櫃 A/')).length === records && !read('history').some(h => h.root === lib && h.path.startsWith('單行本/')));
    await page.keyboard.press('F2'); assert(await box()); await page.fill('.rename', '書櫃 a'); await page.mouse.click(640, 780); // 點別的地方；只改大小寫
    await until('大小寫', () => has('書櫃 a') && !has('書櫃 A')); await sleep(1200); assert((await names()).includes('書櫃 a')); assert(!(await toastText()).startsWith('新增了'), await toastText());
    await open('書櫃 a'); const h = read('history').find(x => x.series === '書櫃 a/星海列車/*'); assert(h);
    await pen('星海列車'); await page.fill('.rename', '花與劍'); await page.keyboard.press('Enter'); await until('同名', async () => (await toastText()).includes('已經有同名的項目')); assert(has('書櫃 a/星海列車'));
    await pen('星海列車'); await page.fill('.rename', 'a/b'); await page.keyboard.press('Enter'); await until('不合法', async () => (await toastText()).includes('名稱不能包含'));
    await pen('星海列車'); await page.fill('.rename', '銀河列車'); await page.keyboard.press('Enter'); await until('系列改名', async () => (await names()).includes('銀河列車'));
    await until('紀錄名稱', () => read('history').some(x => x.series === '書櫃 a/銀河列車/*' && x.name === '銀河列車' && x.path.startsWith('書櫃 a/銀河列車/')));
    // 正在改名時書庫有變動，輸入的內容不能不見
    await pen('花與劍'); await page.fill('.rename', '打到一半'); fs.cpSync(path.join(lib, '書櫃 a/花與劍'), path.join(lib, '書櫃 a/新來的'), { recursive: true }); await sleep(1500);
    assert.equal(await page.inputValue('.rename'), '打到一半'); await page.keyboard.press('Escape'); await until('補上更新', async () => (await names()).includes('新來的'));
    fs.rmSync(path.join(lib, '書櫃 a/新來的'), { recursive: true });
    await history(); await open('銀河列車'); await until('打開', () => page.$eval('#pages img', i => i.naturalWidth > 0)); await page.keyboard.press('Escape');
    await menu('.root button'); await pen('書櫃 a'); await page.fill('.rename', '單行本'); await page.keyboard.press('Enter'); await until('改回來', async () => has('單行本') && (await names()).includes('單行本'));
    // 設定的左右兩欄底部對齊
    await page.click('#settings-button'); const b = await page.$$eval('.column > section:last-child', n => n.map(e => e.getBoundingClientRect().bottom)); assert(Math.abs(b[0] - b[1]) < 1, b.join()); await shot('45-settings'); await page.keyboard.press('Escape');
  });
  await step('右鍵：在檔案總管中顯示；目錄頁全螢幕', async () => {
    const file = path.join(tmp, 'revealed.txt'), shown = () => fs.existsSync(file) && path.resolve(fs.readFileSync(file, 'utf8'));
    await menu('.root button'); const right = async n => { await card(n).locator('.open').click({ button: 'right' }); await until('選單', () => page.isVisible('#item-menu')); };
    await right('單行本'); await shot('51-right'); await page.keyboard.press('Escape'); assert(!await page.isVisible('#item-menu')); assert(!shown() && !await page.isVisible('#actions'));
    await right('單行本'); await page.click('#item-menu button'); await until('資料夾', () => shown() === path.join(lib, '單行本')); assert(!await page.isVisible('#item-menu'));
    await open('單行本'); await right('花與劍'); await page.keyboard.press('Enter'); await until('漫畫', () => shown() === path.join(lib, '單行本/花與劍'));
    // 從目錄頁進入全螢幕：看完漫畫回來還是全螢幕，按 Esc 不會離開
    await page.click('#full'); await until('全螢幕', () => fullscreen === true); assert((await page.getAttribute('#full', 'title')).startsWith('離開')); await open('花與劍'); await until('閱讀', () => page.isVisible('#reader'));
    await page.keyboard.press('Escape'); await until('回目錄', async () => !await page.isVisible('#reader')); assert.equal(fullscreen, true);
    await page.keyboard.press('Escape'); await until('最上層', async () => (await names()).includes('單行本')); assert.equal(fullscreen, true); await page.keyboard.press('Escape'); await sleep(150); assert.equal(fullscreen, true, '在最上層按 Esc 也不離開'); await page.click('#full'); await until('離開', () => fullscreen === false);
    await page.keyboard.press('F11'); await until('F11', () => fullscreen === true); await page.keyboard.press('F11'); await until('F11 離開', () => fullscreen === false);
  });
  await step('進入漫畫時上方列不出現、從頭開始；設定打開後從上次的地方繼續', async () => {
    const clean = () => page.$eval('#reader', r => r.classList.contains('clean')), seen = [];
    if (!(await names()).includes('花與劍')) await open('單行本'); await page.mouse.move(640, 700);
    await page.evaluate(() => { data.settings.mode = 'single'; data.settings.resume = false; }); await open('花與劍'); for (let i = 0; i < 12; i++) { seen.push(await clean()); await sleep(50); } assert(seen.every(Boolean), seen.join());
    await page.keyboard.press('Home'); for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowRight'); const at = await nowPage(); assert(at > 1); await page.keyboard.press('Escape');
    await open('花與劍'); await until('從頭', async () => await nowPage() === 1); for (let i = 1; i < at; i++) await page.keyboard.press('ArrowRight'); assert.equal(await nowPage(), at); await page.mouse.move(640, 5); await page.click('#r-settings-button'); await shot('52-reader-settings'); await page.check('#r-resume'); await page.keyboard.press('Escape'); await page.keyboard.press('ArrowDown'); await page.mouse.move(640, 700); await page.keyboard.press('Escape');
    await open('花與劍'); await until('繼續', async () => await nowPage() === at); await page.mouse.move(640, 5); await page.click('#r-settings-button'); await page.uncheck('#r-resume'); await page.keyboard.press('Escape'); await page.keyboard.press('ArrowDown'); await page.mouse.move(640, 700);
    // 直式：↓ 一次移動畫面的三成
    await page.keyboard.press('Home'); await page.keyboard.press('m'); await until('直式', () => page.$('#reader.vertical')); await page.keyboard.press('Home'); await sleep(600); const top = () => page.$eval('#pages', p => p.scrollTop), from = await top();
    await page.keyboard.press('ArrowDown'); await until('往下', async () => Math.abs(await top() - from - 240) < 3); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await until('連續按', async () => Math.abs(await top() - from - 720) < 3); await page.keyboard.press('ArrowUp'); await until('往上', async () => Math.abs(await top() - from - 480) < 3);
    await page.keyboard.press('m'); await page.keyboard.press('Escape');
  });
  await step('大張圖片翻頁：先做好剛好的大小，和原本的位置一樣', async () => {
    const big = path.join(lib, '大圖'); fs.mkdirSync(big); require('child_process').execFileSync('python3', ['-c', 'import sys\nfrom PIL import Image\nfor i in range(1,6): Image.linear_gradient("L").resize((2000,3000)).rotate(i*20).convert("RGB").save(sys.argv[1]+"/%d.jpg"%i)', big]);
    await page.click('#place'); await until('出現', async () => (await names()).includes('大圖')); await open('大圖'); await until('打開', () => page.$('#pages img')); await sleep(900); await page.keyboard.press('ArrowRight');
    const same = () => page.evaluate(() => { const [a, b] = ['img', 'canvas'].map(s => document.querySelector('#pages ' + s)?.getBoundingClientRect()); return !!b && ['left', 'top', 'width', 'height'].every(k => Math.abs(a[k] - b[k]) <= 1); });
    assert(await same()); assert.equal(await page.$eval('#pages img', i => i.dataset.index), '1'); await shot('53-sharp');
    await page.setViewportSize({ width: 1100, height: 700 }); await until('換回原圖', () => page.evaluate(() => !document.querySelector('#pages canvas') && document.querySelector('#pages img').checkVisibility({ visibilityProperty: true }) && Math.round(document.querySelector('#pages img').getBoundingClientRect().height) === 700)); await sleep(700); await page.keyboard.press('ArrowRight'); assert(await same(), '重新做過');
    await page.setViewportSize({ width: 1280, height: 800 }); await page.keyboard.press('Escape'); fs.rmSync(big, { recursive: true }); await until('移除', async () => !(await names()).includes('大圖'));
  });
  await step('鍵盤：空白鍵選取、方向鍵到上方兩列、Ctrl+數字切換分頁', async () => {
    const at = () => page.evaluate(() => document.activeElement.id || document.activeElement.className + ':' + document.activeElement.textContent), press = async (...k) => { for (const x of k) await page.keyboard.press(x); };
    await page.click('#place'); await page.mouse.move(640, 790); await press('Home', 'Home'); const first = await focused();
    await press('Space'); assert(await page.isVisible('#actions')); assert.equal(await page.textContent('#selected-count'), '已選 1 個'); assert(!await page.isVisible('#reader')); await sleep(200); await shot('54-space'); await press('Space'); assert(!await page.isVisible('#actions')); assert.equal(await focused(), first);
    await shot('55-focus'); await press('ArrowUp'); assert(await page.evaluate(() => document.querySelector('#bar').contains(document.activeElement)), await at()); for (let i = 0; i < 12; i++) await press('ArrowRight'); assert.equal(await at(), 'full'); await press('ArrowLeft', 'ArrowLeft', 'ArrowLeft'); assert.equal(await at(), 'search'); assert(!await page.isVisible('#search-panel')); await shot('56-bar');
    await press('ArrowDown'); assert.equal(await focused(), first); await press('ArrowUp'); for (let i = 0; i < 12; i++) await press('ArrowRight'); await press('ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'Enter'); assert(await page.isVisible('#search-panel')); await press('Escape'); assert(!await page.isVisible('#search-panel'));
    for (const n of (await names()).slice(0, 2)) await card(n).locator('.open').click({ button: 'middle' }); const count = await page.locator('#tabs .tab').count(); assert(count >= 2);
    const now = () => page.$$eval('#tabs .tab', t => t.findIndex(x => x.classList.contains('on'))); await press('Control+2'); await until('第二個', async () => await now() === 1); await press('Control+9'); await until('最後', async () => await now() === count - 1); await press('Control+1'); await until('第一個', async () => await now() === 0);
    await press('Home', 'ArrowUp', 'ArrowUp'); assert((await at()).startsWith('go:')); await press('ArrowRight', 'Enter'); await until('Enter 換分頁', async () => await now() === 1); while (await page.isVisible('#tabs')) { await press('Control+w'); await sleep(120); }
    while (!await page.isDisabled('#back')) await press('Escape');
  });
  await step('設為資料夾封面：設定、改名、搬走變回預設、復原、恢復', async () => {
    const coverOf = n => card(n).locator('.cover img').getAttribute('data-key'), button = () => page.isVisible('#set-cover'), text = () => page.textContent('#set-cover');
    const up = async () => { await page.keyboard.press('Escape'); await until('上一層', async () => (await names()).includes('單行本')); };
    const x = s => page.$eval(s, e => e.getBoundingClientRect().left); assert(await x('#full') > await x('#settings-button') && await x('#settings-button') > await x('#help'));
    await menu('.root button'); const original = await coverOf('單行本');
    await press('單行本'); assert(!await button(), '最上層沒有資料夾可以設定'); await page.keyboard.press('Escape');
    await open('單行本'); const mine = await coverOf('雨天咖啡館'); assert.notEqual(mine, original);
    await press('山丘上的貓'); assert(!await button(), '空資料夾沒有封面'); await page.keyboard.press('Escape');
    await press('雨天咖啡館'); assert.equal(await text(), '設為資料夾封面'); assert(await x('#set-cover') > await x('#select-done')); await shot('52-cover');
    await card('花與劍').locator('.open').click(); assert(!await button(), '選兩個時不出現'); await card('花與劍').locator('.open').click(); assert(await button());
    await page.click('#set-cover'); assert(!await page.isVisible('#actions')); assert((await toastText()).includes('已設為「單行本」的封面'));
    await up(); assert.equal(await coverOf('單行本'), mine); await until('封面', () => card('單行本').locator('.cover img').evaluate(i => i.naturalWidth > 0)); await shot('53-new-cover');
    await until('存檔', () => JSON.parse(fs.readFileSync(path.join(dataDir, 'UserData/folderCovers.json'), 'utf8')).length === 1);
    // 改名後還是它
    await open('單行本'); await card('雨天咖啡館').locator('.pen').click(); await page.fill('.rename', '晴天咖啡館'); await page.keyboard.press('Enter'); await until('改名', () => has('單行本/晴天咖啡館')); await until('重新掃描', async () => await coverOf('晴天咖啡館') !== mine);
    const renamed = await coverOf('晴天咖啡館'); await up(); assert.equal(await coverOf('單行本'), renamed);
    // 用檔案總管搬走，變回第一個；搬回來又是它
    fs.renameSync(path.join(lib, '單行本/晴天咖啡館'), path.join(tmp, '晴天咖啡館')); await until('變回預設', async () => await coverOf('單行本') === original);
    fs.renameSync(path.join(tmp, '晴天咖啡館'), path.join(lib, '單行本/晴天咖啡館')); await until('搬回來', async () => await coverOf('單行本') === renamed);
    await page.reload(); await until('重開還在', async () => await coverOf('單行本') === renamed);
    await open('單行本'); await press('晴天咖啡館'); assert.equal(await text(), '恢復預設封面'); await page.click('#set-cover'); await card('晴天咖啡館').locator('.pen').click(); await page.fill('.rename', '雨天咖啡館'); await page.keyboard.press('Enter'); await until('改回來', () => has('單行本/雨天咖啡館'));
    await up(); await until('預設', async () => await coverOf('單行本') === original);
  });
  await step('分頁：滾輪鍵打開、切換、記住看到哪裡、改名、關閉', async () => {
    const middle = n => card(n).locator('.open').click({ button: 'middle' }), labels = () => page.$$eval('#tabs .go', b => b.map(x => x.textContent)), at = () => page.textContent('.tab.on .go');
    const tab = n => page.click(`#tabs .go >> nth=${n}`), title = () => page.$eval('#r-title', t => t.querySelector('b').textContent);
    await menu('.root button'); assert(!await page.isVisible('#tabs'));
    await open('單行本'); await sleep(1500); /* 等上一項改名後的掃描結束，封面代號才不會再變 */ await until('封面都好了', async () => !await page.$('#grid .cover img[hidden]')); const before = await names(); await middle('花與劍'); await middle('雨天咖啡館'); await middle('銀河列車');
    assert.deepEqual(await names(), before, '留在原本的畫面'); assert(!await page.isVisible('#reader'));
    assert.deepEqual(await labels(), ['📁 單行本', '花與劍', '雨天咖啡館', '📁 銀河列車']); await shot('47-tabs');
    await tab(1); await until('花與劍', async () => await page.isVisible('#reader') && await title() === '花與劍'); await until('分頁列', async () => await at() === '花與劍');
    if (await page.$('#reader.vertical')) await page.keyboard.press('m');
    await page.keyboard.press('Home'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); assert.equal(await nowPage(), 3); await page.keyboard.press('F11'); await until('全螢幕', () => fullscreen === true);
    await page.mouse.move(640, 60); await sleep(250); await shot('48-reader-tabs');
    await page.keyboard.press('Control+Tab'); await until('下一個分頁', async () => await title() === '雨天咖啡館'); assert.equal(fullscreen, true, '全螢幕維持');
    // 用鍵盤切換時，上方列不出現；滑鼠進到上方就出現，停著不動也不會消失，離開後半秒收起
    const clean = () => page.$eval('#reader', r => r.classList.contains('clean'));
    await page.mouse.move(640, 500); await page.keyboard.press('Control+Shift+Tab'); await until('切換', async () => await title() === '花與劍'); assert(await clean(), '切換時不出現');
    await page.keyboard.press('Control+Tab'); await until('切換', async () => await title() === '雨天咖啡館'); assert(await clean()); await sleep(300); assert(await clean()); await shot('50-quiet');
    const high = await page.$eval('#tools', t => t.offsetHeight); assert(high < 130); await page.mouse.move(640, high + 6); await sleep(100); assert(await clean(), '上方列以外不感應'); await page.mouse.move(640, high - 6); assert(!await clean()); await sleep(1300); assert(!await clean(), '滑鼠在上方時維持'); await page.mouse.move(640, 500); const t = Date.now(); await until('離開後收起', clean); assert(Date.now() - t < 900);
    // 切換時每一格畫面都只能是切換前或切換後的樣子，圖片也要已經出現
    const frames = async (action, done) => {
      await page.evaluate(() => { window.__seen = []; window.__watch = true; const look = () => {
        const reading = !document.querySelector('#reader').hidden, img = document.querySelector('#reader.single #pages img');
        const cards = [...document.querySelectorAll('#grid .card')], gray = cards.filter(c => c.querySelector('.cover img[hidden]')).length;
        const text = reading ? document.querySelector('#r-title b').textContent + (document.querySelector('#reader.vertical') || img?.naturalWidth ? '' : '（沒有圖）') : '目錄 ' + document.querySelector('#crumbs').textContent + (gray ? '（封面還沒好）' : '');
        if (window.__seen.at(-1) !== text) window.__seen.push(text); if (window.__watch) requestAnimationFrame(look); }; requestAnimationFrame(look); });
      await sleep(80); await action(); await until('切換完成', done); await sleep(200); return page.evaluate(() => { window.__watch = false; return window.__seen; });
    };
    await page.mouse.move(640, 500);
    assert.deepEqual(await frames(() => page.keyboard.press('Control+Shift+Tab'), async () => await title() === '花與劍'), ['雨天咖啡館', '花與劍']);
    assert.deepEqual(await frames(() => page.keyboard.press('Control+Shift+Tab'), async () => !await page.isVisible('#reader')), ['花與劍', '目錄 單行本']);
    assert.deepEqual(await frames(() => page.keyboard.press('Control+Tab'), async () => page.isVisible('#reader')), ['目錄 單行本', '花與劍']);
    assert.deepEqual(await frames(() => page.keyboard.press('Control+Tab'), async () => await title() === '雨天咖啡館'), ['花與劍', '雨天咖啡館']);
    // 直式：記住捲到那一頁的哪裡
    await page.keyboard.press('m'); await until('直式', () => page.$('#reader.vertical')); await until('圖片', () => page.$$eval('#pages img', i => i.slice(0, 3).every(x => x.classList.contains('ready'))));
    await page.mouse.move(640, 500); await page.mouse.wheel(0, 1300); await sleep(300); const top = () => page.$eval('#pages', p => p.scrollTop), was = await top(); assert(was > 500);
    await page.keyboard.press('Control+Tab'); await until('資料夾分頁', async () => !await page.isVisible('#reader') && (await names()).includes('第1話')); assert.equal(fullscreen, true, '目錄頁也維持全螢幕'); await page.keyboard.press('F11'); await until('離開全螢幕', () => fullscreen === false);
    await page.keyboard.press('Control+Shift+Tab'); await until('回到直式', () => page.isVisible('#reader')); await until('同一個位置', async () => Math.abs(await top() - was) < 5); await page.keyboard.press('m'); await until('單頁', () => page.$('#reader.single'));
    await page.keyboard.press('Control+Shift+Tab'); await until('記得頁數', async () => await title() === '花與劍' && await nowPage() === 3);
    // 其他分頁正在看的資料夾改名
    await page.mouse.move(640, 20); await tab(0); await until('書庫', async () => !await page.isVisible('#reader') && (await names()).join() === before.join());
    await card('花與劍').locator('.pen').click(); await page.fill('.rename', '花與盾'); await page.keyboard.press('Enter'); await until('分頁跟著改名', async () => (await labels())[1] === '花與盾');
    await tab(1); await until('還能看', async () => await page.isVisible('#reader') && await title() === '花與盾' && await nowPage() === 3);
    await page.keyboard.press('Control+w'); await until('關閉目前的', async () => (await labels()).length === 3 && await title() === '雨天咖啡館');
    await page.mouse.move(640, 20); await page.click('#tabs .go >> nth=2', { button: 'middle' }); await until('滾輪鍵關閉', async () => (await labels()).join() === '📁 單行本,雨天咖啡館');
    // 關到剩一個，分頁列就收起來
    await page.click('.tab.on button >> nth=1'); await until('剩一個', async () => !await page.isVisible('#tabs') && !await page.isVisible('#reader')); await page.keyboard.press('Control+w'); await page.keyboard.press('Control+Tab'); await sleep(100); assert((await names()).includes('花與盾'));
    await card('花與盾').locator('.pen').click(); await page.fill('.rename', '花與劍'); await page.keyboard.press('Enter'); await until('改回來', async () => (await names()).includes('花與劍'));
    // 閱讀紀錄也能用；開很多個時不會撐破畫面
    await history(); await page.locator('.card .open').first().click({ button: 'middle' }); await until('兩個', async () => (await labels()).length === 2); assert.equal((await labels())[0], '觀看紀錄');
    for (let i = 0; i < 14; i++) await page.locator('.card .open').first().click({ button: 'middle' });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await shot('49-many');
    for (let i = 15; i > 0; i--) { await page.click('#tabs .tab >> nth=1 >> button >> nth=1'); await until('關閉', async () => (await labels()).length === i); }
    await page.keyboard.press('Escape');
  });
  await step('進入和離開全螢幕時，正在看的地方留在原位', async () => {
    const big = { width: 1920, height: 1080 }, small = { width: 1280, height: 800 };
    await menu('.root button'); await open('單行本'); await sleep(1200);
    // 直式：畫面正中間是同一頁的同一個地方
    await open('花與劍'); await until('讀者', () => page.isVisible('#reader')); if (!await page.$('#reader.vertical')) await page.keyboard.press('m');
    await until('圖片', () => page.$$eval('#pages img', i => i.slice(0, 3).every(x => x.classList.contains('ready'))));
    await page.mouse.move(640, 500); await page.mouse.wheel(0, 1500); await sleep(500);
    const middle = () => page.evaluate(() => { const p = document.querySelector('#pages'), y = p.scrollTop + p.clientHeight / 2, i = [...p.querySelectorAll('img')].find(x => x.offsetTop + x.offsetHeight > y); return Number(i.dataset.index) + (y - i.offsetTop) / i.offsetHeight; });
    const was = await middle(); assert(was > 0.5);
    await page.keyboard.press('F11'); await page.setViewportSize(big); await sleep(300); assert(Math.abs(await middle() - was) < 0.02, was + ' → ' + await middle());
    await page.keyboard.press('F11'); await page.setViewportSize(small); await sleep(300); assert(Math.abs(await middle() - was) < 0.02, was + ' → ' + await middle()); assert(!await page.$('body.switching') || await sleep(300) || !await page.$('body.switching'));
    await page.keyboard.press('m'); await page.keyboard.press('Escape'); await until('書庫', async () => !await page.isVisible('#reader'));
    // 書庫：同一張卡片還在同樣的高度
    await page.setViewportSize({ width: 700, height: 500 }); await sleep(200);
    const all = await names(), last = all[Math.floor(all.length / 2)]; await page.evaluate(n => library.focusCard(document.querySelector(`#grid .open[title="${n}"]`).parentNode.nav), last); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft'); await sleep(200);
    const at = () => page.evaluate(() => [document.activeElement.title, Math.round(document.activeElement.getBoundingClientRect().top), Math.round(document.querySelector('#scroll').scrollTop)]), before = await at(); assert(before[2] > 0, '要有捲動');
    await page.keyboard.press('F11'); await page.setViewportSize({ width: 1000, height: 500 }); await sleep(300); const during = await at(); assert.equal(during[0], before[0]);
    const limit = await page.$eval('#scroll', s => s.scrollTop <= 0 || s.scrollTop >= s.scrollHeight - s.clientHeight - 1); assert(limit || Math.abs(during[1] - before[1]) < 3, before + ' → ' + during);
    await page.keyboard.press('F11'); await page.setViewportSize({ width: 700, height: 500 }); await sleep(300); assert(Math.abs((await at())[1] - before[1]) < 3, '回到原位 ' + before + ' → ' + await at());
    await page.setViewportSize(small); await page.keyboard.press('Escape');
  });
  await step('資料夾不見時不會當機，回來後恢復', async () => {
    await menu('.root button');
    fs.renameSync(lib, lib + 'x'); child.stdin.write('recheck\n');
    await until('提示', async () => (await page.textContent('#empty')).includes('找不到這個資料夾'));
    fs.renameSync(lib + 'x', lib); child.stdin.write('recheck\n');
    await until('恢復', async () => (await names()).includes('單行本'));
  });
  await step('不能讀媒體庫以外的檔案', async () => {
    const status = p => page.evaluate(u => fetch(u).then(r => r.status), base + p), id = await page.evaluate(() => library.current.id);
    fs.writeFileSync(path.join(tmp, 'secret.jpg'), 'x');
    assert.equal(await status(`image/${id}/..%2Fsecret.jpg`), 404);
    assert.equal(await status('cover/..%2F..%2Fsettings.json'), 404);
    assert.equal(await status(`image/${id}/${encodeURIComponent('山丘上的貓/說明.txt')}`), 404);
    assert.equal(await status(`image/${id}/${encodeURIComponent('單行本')}/${encodeURIComponent('花與劍')}/1.jpg`), 200);
  });
  await step('沒有動到漫畫檔案、沒有畫面錯誤', async () => {
    assert.equal(fs.readdirSync(lib, { recursive: true }).filter(f => /\.(json|html|tmp)$/.test(f)).length, 0);
    assert.deepEqual(errors, []);
  });
  console.log(`通過 ${done} 項`);
  child.stdin.end(); await browser.close(); fs.rmSync(tmp, { recursive: true });
})().catch(e => { console.error(e); process.exit(1); });
