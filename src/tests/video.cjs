// 用真的影片和真的畫面測試（Chrome + Mono），只有視窗外殼沒有測到。
// 用法：node video.cjs 測試程式.exe 圖片輸出資料夾 [library 或 player]。不寫最後一個就全部跑；兩部分可以同時執行
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os'), readline = require('readline'), http = require('http');
const assert = require('assert');
const [exe, shots, part] = process.argv.slice(2);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vlv-'));
const lib = path.join(tmp, '我的影片'), lib2 = path.join(tmp, 'B 庫'), dataDir = path.join(tmp, 'data');
fs.mkdirSync(shots, { recursive: true });
execFileSync('python3', [path.join(__dirname, 'make_videos.py'), lib, lib2]);

const sleep = ms => new Promise(r => setTimeout(r, ms));
let lateReply = false, lateId = null; // 讓打開媒體庫的回覆比掃描結果晚到
let child, page, picked = null, fullscreen = null, external = null;
const startHost = () => new Promise(ready => {
  child = spawn('mono', [exe, dataDir, path.join(__dirname, '../../app/web'), path.join(tmp, 'old')], { stdio: ['pipe', 'pipe', 'inherit'] });
  readline.createInterface({ input: child.stdout }).on('line', line => {
    const m = JSON.parse(line);
    if (m.page) return ready(m.page);
    const tell = () => page?.evaluate(x => window.__emit(x), m).catch(() => {});
    if (lateId !== null && m.id === lateId) { lateId = null; setTimeout(tell, 600); } else tell();
  });
});
const get = (url, headers = {}) => new Promise((resolve, reject) => http.get(url, { headers, agent: false }, r => {
  const parts = []; r.on('data', d => parts.push(d)); r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(parts) }));
}).on('error', reject));

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-TW' });
  await context.exposeFunction('__post', m => {
    const answer = result => page.evaluate(x => window.__emit(x), { id: m.id, result });
    if (m.method === 'pickFolder') return answer(picked);
    if (m.method === 'fullscreen') { fullscreen = m.args.on; return answer(null); }
    if (m.method === 'closeWindow' || m.method === 'minimizeWindow') { external = m.method; return answer(null); }
    if (m.method === 'openChrome') { external = 'chrome ' + m.args.path; return answer(null); }
    if (m.method === 'openExternal' || m.method === 'reveal') { external = m.args.path; return answer(null); }
    if (lateReply && m.method === 'openLibrary') { lateReply = false; lateId = m.id; }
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
    page.on('console', m => { if (m.type() === 'error' && !/404|ERR_/.test(m.text()) && !m.location().url.endsWith('/favicon.ico')) errors.push(m.text() + ' ' + m.location().url); });
    await page.goto(url);
  }
  const names = () => page.$$eval('#grid .card', n => n.map(x => x.firstChild.title));
  const until = async (what, fn, ms = 10000) => {
    const end = Date.now() + ms; let last;
    while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(60); }
    throw new Error('等不到：' + what + '，最後是 ' + JSON.stringify(last));
  };
  const has = name => until(name, async () => (await names()).includes(name));
  const card = name => page.locator('#grid .card').filter({ has: page.locator(`.open[title="${name}"]`) });
  const open = name => card(name).locator('.open').click();
  const longPress = async name => { const b = await card(name).locator('.open').boundingBox(); await page.mouse.move(b.x + 40, b.y + 40); await page.mouse.down(); await sleep(550); await page.mouse.up(); };
  const moveTo = async folder => { await page.click('#move'); await page.locator('#move-list button').getByText(folder, { exact: true }).click(); await page.click('#move-ok'); };
  const history = async () => { await page.click('#search'); await page.click('#go-history'); };
  const tagsOf = name => card(name).locator('.tag .go').allTextContents();
  const addTag = async (name, tag) => { await card(name).locator('.add').click(); await page.fill('#tag-name', tag); await page.keyboard.press('Enter'); await page.keyboard.press('Escape'); };
  const shot = n => page.screenshot({ path: path.join(shots, n + '.png') });
  const cover = name => until('封面 ' + name, () => card(name).locator('.cover img').evaluate(i => i.naturalWidth > 0 && !i.hidden));
  const video = f => page.$eval('#video', f);
  const playing = () => until('播放中', () => video(v => !v.paused && v.currentTime > 0.3));
  const title = () => page.textContent('#v-title');
  const toast = text => until('訊息 ' + text, async () => (await page.textContent('#toast')).includes(text));
  const exists = (...p) => fs.existsSync(path.join(lib, ...p));
  let done = 0;
  const step = async (name, fn) => {
    try { await fn(); done++; console.log('✓ ' + name); }
    catch (e) {
      console.log('✗ ' + name + '\n  ' + e.message); await shot('fail-' + name.slice(0, 12)); process.exitCode = 1;
      for (let i = 0; i < 5; i++) await page.keyboard.press('Escape');
    }
  };

  // 1.0 留下的資料，要能接到新版
  const old = path.join(tmp, 'old', 'video-library-viewer');
  const oldBookmark = { root: lib, path: '旅行', video: false, name: '旅行', key: '0000000000000000', id: '0000000000000000' };
  fs.mkdirSync(path.join(old, 'my-covers'), { recursive: true });
  fs.writeFileSync(path.join(old, 'my-covers', 'aaaaaaaaaaaaaaaa.jpg'), 'x');
  fs.writeFileSync(path.join(old, 'bookmarks.json'), JSON.stringify([oldBookmark]));
  fs.writeFileSync(path.join(old, 'settings.json'), JSON.stringify({ volume: 1 }));
  await boot();
  await step('第一次開啟，選資料夾', async () => {
    await page.click('.primary >> text=選擇資料夾'); // 取消不會出錯
    await shot('0-start');
    picked = lib;
    await page.click('.primary >> text=選擇資料夾');
    await has('影集');
    assert.deepEqual((await names()).slice(0, 3).sort(), ['影集', '旅行', '空資料夾'].sort());
    assert.deepEqual((await names()).slice(3).sort(), ['100% 甜 #1 [完]', '京都散步', '沒有聲音', '直式短片', '舊錄影'].sort());
  });

  if (part !== 'player') {
  await step('1.0 的書籤變成標籤，自己選的封面還在', async () => {
    assert.deepEqual(await tagsOf('旅行'), ['書籤']);
    assert(fs.existsSync(path.join(dataDir, 'UserData', 'covers', 'aaaaaaaaaaaaaaaa.jpg')));
    assert(fs.existsSync(path.join(dataDir, 'UserData', 'settings.json')));
  });
  await step('自動封面：各種格式、直式、資料夾、不截到黑畫面', async () => {
    for (const n of ['影集', '旅行', '100% 甜 #1 [完]', '京都散步', '沒有聲音', '直式短片']) await cover(n);
    const light = await card('京都散步').locator('img').evaluate(i => {
      const c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d'); x.drawImage(i, 0, 0, 1, 1); return x.getImageData(0, 0, 1, 1).data[0];
    });
    assert(light > 40, '太暗 ' + light);
    assert.equal(await card('京都散步').locator('.badge[data-key]').textContent(), '1:30');
    await page.mouse.move(0, 790); await sleep(200); await shot('1-library');
  });
  await step('資料夾、自然排序、只用鍵盤瀏覽', async () => {
    await open('影集'); assert.deepEqual(await names(), ['第1集', '第2集', '第10集']);
    await page.keyboard.press('Escape'); await has('影集');
    assert.equal(await page.evaluate(() => document.activeElement.title), '影集');
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Enter'); await has('第2集');
    await page.keyboard.press('Escape'); await has('影集');
  });
  await step('標籤：加入、篩選、從搜尋欄選', async () => {
    await addTag('京都散步', '風景'); await addTag('旅行', '風景');
    assert.deepEqual(await tagsOf('旅行'), ['書籤', '風景']);
    await card('旅行').locator('.tag .go').first().click(); assert.deepEqual(await names(), ['旅行']);
    await page.keyboard.press('Escape'); await has('影集');
    await page.click('#search'); await page.locator('#search-tags .go').getByText('風景').click(); await until('兩個', async () => (await names()).length === 2);
    await shot('2-tags'); await page.keyboard.press('Escape'); await has('影集');
  });
  await step('全部取消就結束選取；標籤選單可以用鍵盤', async () => {
    const picking = () => page.isVisible('#actions');
    await longPress('旅行'); assert(await picking()); await open('旅行'); assert(!await picking()); assert(await page.isVisible('#search-box'));
    for (const t of ['動作', '喜劇', '冒險', '學校', '日常', '奇幻', '推理']) await addTag('沒有聲音', t);
    const on = () => page.evaluate(() => document.activeElement.title), press = k => page.keyboard.press(k);
    await longPress('旅行'); await page.click('#tag-add'); assert.equal(await page.evaluate(() => document.activeElement.id), 'tag-name');
    const all = await page.$$eval('#tag-list .go', b => b.map(x => x.title));
    await press('ArrowDown'); assert.equal(await on(), all[0]); await press('ArrowRight'); assert.equal(await on(), all[1]); await press('ArrowDown'); assert(all.indexOf(await on()) > 2, await on()); await shot('2-tag-keys');
    const name = await on(); await press('Enter'); await until('加上', async () => (await tagsOf('旅行')).includes(name)); assert.equal(await on(), name);
    await press('ArrowUp'); await press('ArrowUp'); assert.equal(await page.evaluate(() => document.activeElement.id), 'tag-name'); await press('Escape');
    await page.click('#tag-remove'); await until('選到第一個', on); while (await on() !== name) await press('ArrowRight'); await press('Enter'); await until('移除', async () => !(await tagsOf('旅行')).includes(name)); await press('Escape'); await press('Escape');
    await page.evaluate(() => { data.tags = data.tags.filter(t => t.path !== '沒有聲音.mp4'); tags.changed(); library.redraw(); });
    // 路徑的外框要完整
    await open('影集'); await has('第1集'); await page.focus('#crumbs .here'); await page.keyboard.press('Shift'); await page.evaluate(() => document.body.classList.add('keyboard')); for (const t of ['sea', 'paper', 'celadon', 'night']) { await page.evaluate(t => { document.documentElement.dataset.theme = t; }, t); await shot('2-crumb-' + t); }
    await page.keyboard.press('ArrowDown'); for (const t of ['sea', 'paper', 'celadon', 'night']) { await page.evaluate(t => { document.documentElement.dataset.theme = t; }, t); await shot('2-card-' + t); } await press('Escape'); await has('影集');
  });
  await step('閒置時在背景做好還沒看到的封面，操作時先停下來', async () => {
    fs.mkdirSync(path.join(lib, '背景')); for (const n of ['一', '二', '三']) fs.writeFileSync(path.join(lib, '背景', n + '.mp4'), Buffer.concat([fs.readFileSync(path.join(lib, '影集', '第1集.mp4')), Buffer.from(n.repeat(n.charCodeAt(0) % 97))]));
    const busy = setInterval(() => page.mouse.move(600 + Math.random() * 9, 700).catch(() => {}), 200); await has('背景'); const keys = await until('掃描', () => page.evaluate(() => { const k = library.videos().filter(n => n.p.startsWith('背景/')).map(n => n.t); return k.length === 3 && k; }));
    const made = () => keys.filter(k => fs.existsSync(path.join(dataDir, 'UserData/cache/thumbs', k + '.jpg'))).length;
    await sleep(3500); clearInterval(busy);
    assert(made() <= 1, '一直在操作時不做：' + made()); // 資料夾自己的封面會先做
    const gap = page.evaluate(async () => { let most = 0, last = performance.now(); const end = last + 6000; while (last < end) { await new Promise(requestAnimationFrame); const now = performance.now(); most = Math.max(most, now - last); last = now; } return Math.round(most); });
    await until('背景做完', () => made() === 3, 15000); console.log('  背景做封面時，畫面最長停頓 ' + await gap + ' 毫秒');
    await open('背景'); await cover('三'); await page.keyboard.press('Escape'); fs.rmSync(path.join(lib, '背景'), { recursive: true }); await until('移除', async () => !(await names()).includes('背景'));
  });
  await step('設定和快捷鍵說明可以用方向鍵', async () => {
    const press = k => page.keyboard.press(k), on = () => page.evaluate(() => document.activeElement.id || document.activeElement.dataset.lang || document.activeElement.dataset.theme || document.activeElement.dataset.font);
    await page.locator('#grid .open').first().focus(); await press('ArrowUp'); while (await on() !== 'help') await press('ArrowRight');
    assert(await page.isVisible('#help-tip')); await shot('6-tip-keys'); await press('ArrowRight'); assert(!await page.isVisible('#help-tip')); assert.equal(await on(), 'settings-button');
    await press('Enter'); await press('ArrowDown'); assert(await page.evaluate(() => $('#languages').contains(document.activeElement)));
    for (let i = 0; i < 6 && await on() !== 'set-size'; i++) await press('ArrowDown'); assert.equal(await on(), 'set-size');
    const size = Number(await page.inputValue('#set-size')); const now = async () => Number(await page.inputValue('#set-size'));
    await press('ArrowRight'); assert.equal(await now(), size, '沒按 Enter 不會動'); while (await on() !== 'set-size') await press('ArrowLeft');
    await press('Enter'); await press('ArrowRight'); assert.equal(await now(), size + 10); await shot('6-settings-keys'); await press('Escape'); assert.equal(await now(), size); assert(await page.isVisible('#settings'), 'Esc 只取消調整');
    await press('Enter'); await press('ArrowRight'); await press('Enter'); assert.equal(await now(), size + 10); await press('ArrowDown'); assert.notEqual(await on(), 'set-size'); await press('ArrowUp'); await press('Enter'); await press('ArrowLeft'); await press('Enter'); assert.equal(await now(), size);
    const seen = new Set(); for (const k of [...Array(14).fill('ArrowDown'), 'ArrowRight', 'ArrowRight', ...Array(14).fill('ArrowUp'), ...Array(16).fill('ArrowDown'), 'ArrowRight']) { await press(k); seen.add(await on()); }
    for (const id of ['import-font', 'set-columns', 'set-video-columns', 'set-card', 'set-video-card', 'set-reset']) assert(seen.has(id), '走不到 ' + id + '：' + [...seen]);
    await press('Escape'); assert.equal(await on(), 'settings-button'); await press('ArrowDown');
  });
  await step('搜尋', async () => {
    await page.fill('#search', '第２集'); await until('結果', async () => (await names()).join() === '第2集');
    assert.equal(await card('第2集').locator('.sub').textContent(), '影集');
    await page.fill('#search', '沒有這部'); await until('空', () => page.isVisible('#empty'));
    await page.fill('#search', ''); await has('影集'); await page.keyboard.press('Escape');
  });
  await step('重新命名影片和資料夾，標籤跟著走，副檔名保留', async () => {
    await card('京都散步').locator('.pen').click(); await page.fill('.rename', '京都 v1.5'); await page.keyboard.press('Enter');
    await has('京都 v1.5'); await until('檔案', () => exists('京都 v1.5.mp4')); await cover('京都 v1.5');
    await until('標籤', async () => (await tagsOf('京都 v1.5')).join() === '風景');
    await card('京都 v1.5').locator('.open').focus(); await page.keyboard.press('F2'); await page.fill('.rename', '沒有聲音'); await page.keyboard.press('Enter');
    await toast('已經有同名'); assert(exists('京都 v1.5.mp4'));
    await card('京都 v1.5').locator('.pen').click(); await page.fill('.rename', '京都散步'); await page.keyboard.press('Enter'); await has('京都散步');
    await card('旅行').locator('.pen').click(); await page.fill('.rename', '旅遊'); await page.keyboard.press('Enter'); await until('資料夾', () => exists('旅遊', '海邊日落.mkv'));
    await until('資料夾的標籤', async () => (await tagsOf('旅遊')).join() === '書籤,風景');
    await card('旅遊').locator('.pen').click(); await page.fill('.rename', '旅行'); await page.keyboard.press('Enter'); await until('改回', () => exists('旅行')); await has('旅行');
  });
  await step('新影片自動出現；在別的地方改名後，封面和標籤還在', async () => {
    fs.copyFileSync(path.join(lib2, '另一部.mp4'), path.join(lib, '新來的.mp4'));
    await has('新來的'); await toast('新增了「新來的」'); await cover('新來的'); await addTag('新來的', '待看');
    fs.renameSync(path.join(lib, '新來的.mp4'), path.join(lib, '改過名.mp4')); await has('改過名'); await cover('改過名');
    await until('標籤', async () => (await tagsOf('改過名')).join() === '待看');
    fs.rmSync(path.join(lib, '改過名.mp4')); await until('刪除', async () => !(await names()).includes('改過名'));
  });
  await step('一次移動多個影片和資料夾，標籤跟著走，可以復原', async () => {
    await longPress('旅行'); await open('京都散步'); await open('沒有聲音');
    assert.equal(await page.textContent('#selected-count'), '已選 3 個'); await page.evaluate(() => { $('#toast').hidden = true; }); await shot('3-pick');
    await page.click('#move'); assert(await page.locator('#move-list button').getByText('旅行', { exact: true }).isDisabled());
    await page.locator('#move-list button').getByText('空資料夾', { exact: true }).click(); await shot('4-move'); await page.click('#move-ok'); await toast('3 個項目已移動到「空資料夾」');
    await until('畫面更新', async () => !(await names()).includes('旅行'));
    assert(exists('空資料夾', '京都散步.mp4') && exists('空資料夾', '旅行', '2025', '山中小屋.mp4') && !exists('旅行'));
    await open('空資料夾'); await cover('京都散步'); assert.deepEqual(await tagsOf('旅行'), ['書籤', '風景']); await page.keyboard.press('Escape');
    await page.click('#toast button'); await toast('已復原'); await has('旅行'); assert(exists('旅行', '2025') && exists('京都散步.mp4'));
    await until('標籤', async () => (await tagsOf('京都散步')).join() === '風景');
  });
  await step('移動視窗：資料夾可以收合，打開時看得到目前的資料夾', async () => {
    const rows = () => page.$$eval('#move-list .go', b => b.map(x => x.textContent)), press = k => page.keyboard.press(k), on = () => page.evaluate(() => document.activeElement.title);
    const fold = name => page.locator('#move-list .place').filter({ has: page.locator(`.go[title="${name}"]`) }).locator('.fold').click();
    await longPress('京都散步'); await page.click('#move'); assert(!(await rows()).includes('2025'), '一開始只展開到目前的資料夾'); await fold('旅行'); assert((await rows()).includes('2025')); await fold('旅行'); assert(!(await rows()).includes('2025'));
    await page.locator('#move-list .fold').first().click(); assert.equal((await rows()).length, 1); await press('Escape'); await press('Escape');
    await open('旅行'); await open('2025'); await longPress('山中小屋'); await page.click('#move'); assert((await rows()).includes('2025')); assert.equal(await page.textContent('#move-list small'), '目前位置'); assert(await page.locator('#move-list .go[title="旅行/2025"]').isDisabled()); assert.equal(await page.evaluate(() => document.activeElement.title), '旅行/2025', '從目前的資料夾開始'); await shot('4-move-here');
    await page.keyboard.type('a'); assert.equal(await page.evaluate(() => document.activeElement.id), 'move-filter'); assert.equal(await page.inputValue('#move-filter'), 'a'); await page.fill('#move-filter', '');
    await press('ArrowDown'); assert.equal(await on(), '旅行/2025'); await press('ArrowLeft'); assert.equal(await on(), '旅行'); await press('ArrowLeft'); assert(!(await rows()).includes('2025')); assert.equal(await on(), '旅行'); await press('ArrowRight'); assert((await rows()).includes('2025'));
    await press('Enter'); assert.equal(await page.textContent('#move-list .picked'), '旅行'); assert.equal(await on(), '旅行'); await press('Enter'); await until('移動', () => exists('旅行', '山中小屋.mp4')); await toast('已移動到「旅行」');
    await page.click('#toast button'); await until('復原', () => exists('旅行', '2025', '山中小屋.mp4')); await press('Escape'); await press('Escape'); await has('影集');
  });
  await step('不能移到影片庫外、自己裡面，也不會覆蓋同名檔案', async () => {
    const call = (from, dest) => page.evaluate(([path, dest]) => host.call('move', { root: library.root, items: [{ path, dest }] }).then(r => r.failed[0].reason, e => e.message), [from, dest]);
    assert.match(await call('舊錄影.avi', '../B 庫'), /找不到目的地/);
    assert.match(await call('../B 庫/另一部.mp4', '影集'), /媒體庫以外/);
    assert.match(await call('影集', '影集'), /自己裡面/);
    fs.writeFileSync(path.join(lib, '影集', '舊錄影.avi'), 'keep');
    await longPress('舊錄影'); await moveTo('影集'); await until('說明', async () => (await page.textContent('#ask-dialog')).includes('已經有同名')); await page.keyboard.press('Escape'); assert(exists('舊錄影.avi'));
    assert.equal(fs.readFileSync(path.join(lib, '影集', '舊錄影.avi'), 'utf8'), 'keep'); fs.rmSync(path.join(lib, '影集', '舊錄影.avi'));
  });
  await step('移動時新增資料夾', async () => {
    await longPress('舊錄影'); await page.click('#move'); await page.fill('#new-name', 'a/b'); await page.keyboard.press('Enter');
    await until('不能用的名稱', async () => (await page.textContent('#move-note')).includes('不能包含'));
    await page.fill('#new-name', '新資料夾'); await page.keyboard.press('Enter');
    await until('選到新的', async () => (await page.textContent('#move-list .picked')) === '新資料夾');
    await page.click('#move-ok'); await toast('已移動到「新資料夾」'); assert(exists('新資料夾', '舊錄影.avi'));
    await page.click('#toast button'); await toast('已復原'); await has('舊錄影');
  });
  await step('刪除要確認，丟到回收筒', async () => {
    await card('直式短片').locator('.open').click({ modifiers: ['Control'] }); await open('空資料夾');
    await page.keyboard.press('Delete'); await shot('5-delete');
    assert((await page.textContent('#ask-dialog')).includes('所有檔案'));
    await page.keyboard.press('Escape'); await sleep(200); assert(exists('直式短片.mov')); assert(await page.isVisible('#actions'));
    await page.click('#delete'); await page.click('#ask-dialog [value=ok]'); await toast('已刪除');
    assert(!exists('直式短片.mov') && !exists('空資料夾')); assert(fs.existsSync(path.join(dataDir, 'trash', '直式短片.mov')));
    await until('更新', async () => !(await names()).includes('直式短片'));
  });
  await step('Shift 連續選取、一起加標籤、全選、Esc 取消', async () => {
    await open('影集'); await longPress('第1集'); await card('第10集').locator('.open').click({ modifiers: ['Shift'] });
    assert.equal(await page.textContent('#selected-count'), '已選 3 個');
    await page.click('#tag-add'); await page.fill('#tag-name', '追劇'); await page.keyboard.press('Enter'); await page.keyboard.press('Escape');
    assert.deepEqual(await tagsOf('第10集'), ['追劇']);
    await page.keyboard.press('Escape'); assert(!await page.isVisible('#actions'));
    await page.keyboard.press('Control+a'); assert(await page.isVisible('#actions')); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  });
  await step('右鍵：在檔案總管中顯示', async () => {
    await card('京都散步').locator('.open').click({ button: 'right' }); await page.locator('#item-menu button').getByText('檔案總管').click();
    await until('外部', () => external === '京都散步.mp4');
  });
  await step('閒置時在背景讀完還沒看到的影片的畫質', async () => {
    const known = () => page.evaluate(() => Object.keys(data.resolutions).length), left = () => page.evaluate(() => library.videos().filter(n => !isAudio(n.p) && !(codeOf(n.t) in data.resolutions)).map(n => n.n));
    await page.keyboard.press('Shift'); await until('全部讀完', async () => (await left()).every(n => n === '壞掉的檔案'), 15000);
    await until('存檔', async () => Object.keys(JSON.parse(fs.readFileSync(path.join(dataDir, 'UserData/resolutions.json'), 'utf8'))).length === await known());
    // 有操作或在播放時先不讀
    await page.evaluate(() => { window.__all = data.resolutions; data.resolutions = {}; }); await open('京都散步'); await playing(); await sleep(4500); assert.equal(await known(), 0, '播放時不讀');
    await page.evaluate(() => { data.resolutions = window.__all; }); await page.keyboard.press('Escape');
  });
  await step('Shift＋方向鍵連續選取、Delete 刪除，要刪的卡片有深紅色標示', async () => {
    const press = k => page.keyboard.press(k), picked = () => page.$$eval('#grid .picked', n => n.map(x => x.firstChild.title)), doomed = () => page.$$eval('#grid .doomed', n => n.map(x => x.firstChild.title)), at = () => page.evaluate(() => document.activeElement.title);
    fs.mkdirSync(path.join(lib, '刪除區')); for (let i = 1; i <= 12; i++) fs.copyFileSync(path.join(lib, '影集', '第2集.mp4'), path.join(lib, '刪除區', `片${i}.mp4`));
    await has('刪除區'); await open('刪除區'); await has('片12'); await until('都出現', async () => (await names()).length === 12); await sleep(1200);
    await page.evaluate(() => library.focusCard()); await press('ArrowRight'); if (await at() === '片1') await press('ArrowRight'); assert.equal(await at(), '片2');
    await press('Shift+ArrowRight'); await press('Shift+ArrowRight'); assert.deepEqual(await picked(), ['片2', '片3', '片4']); assert.equal(await at(), '片4');
    await press('Shift+ArrowLeft'); assert.deepEqual(await picked(), ['片2', '片3']);
    await press('Shift+ArrowLeft'); await press('Shift+ArrowLeft'); assert.deepEqual(await picked(), ['片1', '片2']); await press('Shift+ArrowUp'); assert.equal(await at(), '片1', '第一排不會跳到搜尋欄');
    await press('ArrowRight'); await press('ArrowRight'); await press('ArrowRight'); await press('Shift+ArrowRight'); assert.deepEqual(await picked(), ['片1', '片2', '片4', '片5'], '之前選的會留著');
    await press('Shift+ArrowDown'); assert((await picked()).length > 5); await press('Shift+ArrowUp'); assert.deepEqual(await picked(), ['片1', '片2', '片4', '片5']); await shot('v-shift');
    await press('Delete'); assert.deepEqual(await doomed(), ['片1', '片2', '片4', '片5']); await sleep(200); await shot('v-doomed-many');
    await press('Escape'); await until('取消標示', async () => !(await doomed()).length); assert.equal((await picked()).length, 4); await press('Escape'); assert(!await page.isVisible('#actions'));
    // 沒有選取時刪除目前這一張，詢問視窗不能擋住它
    for (const n of ['片2', '片6', '片12']) {
      await page.evaluate(t => library.focusCard(document.querySelector(`#grid .open[title="${t}"]`).parentNode.nav), n); await press('Delete'); assert.deepEqual(await doomed(), [n]);
      const [c, d] = [await card(n).locator('.open').boundingBox(), await page.locator('#ask-dialog').boundingBox()]; await sleep(200); await shot('v-doomed-' + n);
      assert(d.x >= c.x + c.width || d.x + d.width <= c.x || d.y >= c.y + c.height || d.y + d.height <= c.y, '擋住 ' + n);
      assert.match(await page.textContent('#ask-dialog h3'), new RegExp(`「${n}」`)); await press('Escape'); await until('取消標示', async () => !(await doomed()).length); assert(!await page.isVisible('#actions')); assert.equal(await at(), n);
    }
    await press('ArrowLeft'); assert.equal(await at(), '片11'); await press('Delete'); await press('Enter'); await until('刪掉', async () => !exists('刪除區', '片11.mp4') && !(await names()).includes('片11')); assert.equal(await at(), '片12', '移到後面一張');
    await press('Delete'); await press('Enter'); await until('刪掉', async () => !(await names()).includes('片12')); assert.equal(await at(), '片10', '最後一張刪掉就到前面一張');
    await press('Shift+ArrowLeft'); await press('Delete'); await press('Enter'); await until('刪掉兩個', async () => (await names()).length === 8); assert(!exists('刪除區', '片10.mp4') && !exists('刪除區', '片9.mp4')); assert.equal(await at(), '片8'); assert(!await page.isVisible('#actions'));
    await sleep(1500); assert.equal((await names()).length, 8); assert.equal(await at(), '片8');
    await press('Escape'); fs.rmSync(path.join(lib, '刪除區'), { recursive: true }); await until('移除', async () => !(await names()).includes('刪除區'));
  });
  await step('滑鼠停在影片上會先讀好，離開就放開；按 M 移動', async () => {
    const urls = [], note = r => { if (r.url().includes('/video/')) urls.push(decodeURIComponent(r.url())); }; page.on('request', note);
    const press = k => page.keyboard.press(k), focus = n => page.evaluate(t => library.focusCard(document.querySelector(`#grid .open[title="${t}"]`).parentNode.nav), n);
    await page.mouse.move(5, 790); await sleep(200); urls.length = 0;
    await card('沒有聲音').locator('.open').hover(); await until('先讀', () => urls.some(u => u.includes('沒有聲音'))); await sleep(400); urls.length = 0;
    await open('沒有聲音'); assert(await video(v => v.readyState >= 2), '一打開就有畫面'); await playing(); assert(await video(v => v.currentTime < 5)); assert.equal(await page.locator('#player video').count(), 1); await press('Escape');
    // 選到一個時按 M
    await page.mouse.move(5, 790); await focus('沒有聲音'); await press('m'); await until('移動視窗', () => page.isVisible('#move-dialog')); assert.match(await page.textContent('#move-dialog h3'), /「沒有聲音」/); assert.equal(await page.inputValue('#move-filter'), '');
    await page.locator('#move-list button').getByText('旅行', { exact: true }).click(); await page.click('#move-ok'); await toast('已移動到「旅行」'); assert(exists('旅行', '沒有聲音.mp4')); await page.click('#toast button'); await toast('已復原'); await has('沒有聲音');
    // 選取多個時按 M
    await focus('京都散步'); await press('Shift+ArrowRight'); const count = await page.locator('#grid .picked').count(); assert(count === 2); await press('m'); await until('移動視窗', () => page.isVisible('#move-dialog')); assert.match(await page.textContent('#move-dialog h3'), /2 個項目/);
    await press('Escape'); await until('關閉', async () => !await page.isVisible('#move-dialog')); assert.equal(await page.locator('#grid .picked').count(), 2); await press('Escape'); page.off('request', note);
  });
  await step('設定裡空白鍵和 Enter 都等於點擊', async () => {
    const press = k => page.keyboard.press(k), checked = () => page.isChecked('#set-file-size'), focus = s => page.focus(s), size = () => page.evaluate(() => data.settings.zoom || 100);
    await page.click('#settings-button');
    for (const k of ['Enter', 'Space']) {
      await focus('#set-file-size'); const was = await checked(); await press(k); assert.equal(await checked(), !was, k); await press(k); assert.equal(await checked(), was);
      await focus('#themes [data-theme=sea]'); await press(k); assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'sea'); await focus('#themes [data-theme=night]'); await press(k); assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'night');
      await focus('#set-size'); const before = await size(); await press('ArrowRight'); assert.equal(await size(), before); await focus('#set-size'); await press(k); await press('ArrowRight'); assert.equal(await size(), before + 10, k); await press('ArrowLeft'); await press(k); assert(!await page.$('.tuning')); assert(await page.isVisible('#settings'));
    }
    await press('Escape');
  });
  await step('影片卡片顯示畫質和檔案大小，可以關掉', async () => {
    const badge = (n, c) => card(n).locator('.badge.' + c), mb = n => (fs.statSync(path.join(lib, n)).size / 1048576).toFixed(1) + ' MB';
    for (const [n, file, r] of [['京都散步', '京都散步.mp4', '640x360'], ['100% 甜 #1 [完]', '100% 甜 #1 [完].webm', '640x360']]) {
      await until('畫質 ' + n, async () => await badge(n, 'resolution').textContent() === r);
      assert(await badge(n, 'resolution').isVisible()); assert.equal(await badge(n, 'size').textContent(), mb(file));
    }
    const [c, r, s] = await Promise.all([card('京都散步').locator('.cover'), badge('京都散步', 'resolution'), badge('京都散步', 'size')].map(l => l.boundingBox()));
    assert(r.y - c.y < 10 && c.x + c.width - r.x - r.width < 10 && s.y >= r.y + r.height && s.y - r.y - r.height < 8 && Math.abs(s.x + s.width - r.x - r.width) < 1, '右上，大小在畫質下面');
    await shot('v-details');
    await page.click('#settings-button'); await page.click('#set-resolution'); assert(!await badge('京都散步', 'resolution').isVisible() && await badge('京都散步', 'size').isVisible()); assert(Math.abs((await badge('京都散步', 'size').boundingBox()).y - r.y) < 1, '沒有畫質時往上補');
    await page.click('#set-file-size'); assert(!await badge('京都散步', 'size').isVisible());
    await until('存檔', () => { const s = JSON.parse(fs.readFileSync(path.join(dataDir, 'UserData/settings.json'), 'utf8')); return s.showResolution === false && s.showFileSize === false; });
    await page.click('#set-resolution'); await page.click('#set-file-size'); await page.keyboard.press('Escape');
    assert(await badge('京都散步', 'size').isVisible());
  });
  await step('目錄頁按右鍵新增資料夾', async () => {
    const pick = () => page.locator('#item-menu button').getByText('新增資料夾').click(), press = k => page.keyboard.press(k);
    const blank = async () => { const b = await page.locator('#scroll').boundingBox(); await page.mouse.click(b.x + b.width - 30, b.y + b.height - 4, { button: 'right' }); };
    await blank(); assert.equal(await page.locator('#item-menu button').count(), 1); await pick(); await shot('v-new-folder');
    await page.fill('#folder-name', '影集'); await press('Enter'); await until('同名', async () => (await page.textContent('#folder-dialog p')).includes('同名'));
    await page.fill('#folder-name', '新的一區'); await press('Enter'); await has('新的一區'); assert(exists('新的一區')); assert(!await page.isVisible('#folder-dialog'));
    await until('選到新的', () => page.evaluate(() => document.activeElement.title === '新的一區'));
    await open('新的一區'); await until('空的', async () => !(await names()).length); await blank(); await pick(); await page.fill('#folder-name', '裡面'); await page.click('#folder-ok'); await has('裡面'); assert(exists('新的一區', '裡面'));
    await press('Escape'); await has('影集'); await card('影集').locator('.open').click({ button: 'right' }); await pick(); await press('Escape'); assert(!await page.isVisible('#folder-dialog'));
    await sleep(1500); // 等媒體庫也看到新的資料夾
    fs.rmSync(path.join(lib, '新的一區'), { recursive: true }); await until('移除', async () => !(await names()).includes('新的一區'));
  });
  await step('滾輪鍵開新分頁、切換、改名後還認得、關閉', async () => {
    const middle = n => card(n).locator('.open').click({ button: 'middle' }), labels = () => page.$$eval('#tabs .go', b => b.map(x => x.textContent));
    const before = await names(); assert(!await page.isVisible('#tabs'));
    await middle('京都散步'); await middle('沒有聲音'); await middle('影集');
    assert.deepEqual(await names(), before); assert(!await page.isVisible('#player')); assert.deepEqual(await labels(), ['📁 我的影片', '京都散步', '沒有聲音', '📁 影集']); await shot('9-tabs');
    await page.click('#tabs .go >> nth=1'); await playing(); assert.equal(await title(), '京都散步'); assert(await video(v => v.currentTime < 5));
    await video(v => { v.currentTime = 40; }); await until('40 秒', () => video(v => v.currentTime >= 40 && !v.seeking)); await page.keyboard.press('Space');
    await page.keyboard.press('F11'); await until('全螢幕', () => fullscreen === true); await page.mouse.move(400, 300); await shot('9-player-tabs');
    await page.keyboard.press('Control+Tab'); await until('下一個', async () => await title() === '沒有聲音'); await playing(); assert.equal(fullscreen, true); assert(await page.$eval('#player', p => p.classList.contains('idle')), '用鍵盤切換時不出現按鈕');
    await page.keyboard.press('Control+Tab'); await until('資料夾', async () => !await page.isVisible('#player') && (await names()).includes('第1集')); assert.equal(fullscreen, true); assert(await video(v => !v.getAttribute('src')), '背景不能繼續播');
    await page.keyboard.press('F11'); await until('離開', () => fullscreen === false);
    await page.click('#tabs .go >> nth=1'); await until('接著看、維持暫停', () => video(v => v.paused && Math.abs(v.currentTime - 40) < 3 && v.readyState >= 2));
    await page.mouse.move(600, 200); await page.click('#tabs .go >> nth=0'); await until('影片庫', async () => (await names()).join() === before.join());
    await card('京都散步').locator('.pen').click(); await page.fill('.rename', '京都之旅'); await page.keyboard.press('Enter'); await until('分頁改名', async () => (await labels())[1] === '京都之旅');
    await page.click('#tabs .go >> nth=1'); await until('還能看', async () => await title() === '京都之旅' && await video(v => v.readyState >= 2));
    await page.keyboard.press('Control+w'); await until('關閉', async () => (await labels()).length === 3 && await title() === '沒有聲音'); await page.keyboard.press('Control+w'); await page.keyboard.press('Control+w');
    await until('剩一個', async () => !await page.isVisible('#tabs') && !await page.isVisible('#player') && (await names()).includes('京都之旅'));
    await card('京都之旅').locator('.pen').click(); await page.fill('.rename', '京都散步'); await page.keyboard.press('Enter'); await until('改回', () => exists('京都散步.mp4')); await has('京都散步');
  });
  await step('切換分頁、上一部下一部時不會閃黑，也不會閃過別的畫面', async () => {
    // 每一格都要是切換前或切換後的樣子，而且影片要有畫面
    const frames = async (action, done) => {
      await page.evaluate(() => { window.__seen = []; window.__watch = true; const look = () => {
        const v = document.querySelector('#player .old') || document.querySelector('#video'), ready = v.readyState >= 2 && !v.seeking;
        const gray = [...document.querySelectorAll('#grid .card .cover img')].some(i => i.hidden && !/舊錄影|壞掉/.test(i.job.path));
        const text = document.querySelector('#player').hidden ? '目錄 ' + document.querySelector('#place').textContent + document.querySelector('#crumbs').textContent + (gray ? '（封面還沒好）' : '')
          : document.querySelector('#v-title').textContent + (ready ? '' : '（黑畫面）');
        if (window.__seen.at(-1) !== text) window.__seen.push(text); if (window.__watch) requestAnimationFrame(look); }; requestAnimationFrame(look); });
      await sleep(80); await action(); await until('切換完成', done); await sleep(300); return page.evaluate(() => { window.__watch = false; return window.__seen; });
    };
    const middle = n => card(n).locator('.open').click({ button: 'middle' }), is = n => async () => await title() === n && await page.isVisible('#player'), root = '目錄 我的影片';
    for (const n of ['京都散步', '沒有聲音', '影集']) await cover(n);
    await middle('京都散步'); await middle('沒有聲音');
    assert.deepEqual(await frames(() => page.keyboard.press('Control+Tab'), is('京都散步')), [root, '京都散步']); await playing();
    assert.deepEqual(await frames(() => page.keyboard.press('Control+Tab'), is('沒有聲音')), ['京都散步', '沒有聲音']); await playing();
    assert.deepEqual(await frames(() => page.keyboard.press('Control+Shift+Tab'), is('京都散步')), ['沒有聲音', '京都散步']);
    assert.deepEqual(await frames(() => page.keyboard.press('Control+Shift+Tab'), async () => !await page.isVisible('#player')), ['京都散步', root]);
    await page.keyboard.press('Control+Tab'); await until('京都散步', is('京都散步')); const order = await page.$$eval('#list-items button', b => b.map(x => x.title)), at = order.indexOf('京都散步');
    assert.deepEqual(await frames(() => page.keyboard.press('Control+ArrowRight'), is(order[at + 1])), ['京都散步', order[at + 1]]); await playing(); assert(await video(v => v.currentTime < 5), '下一部從頭播放');
    await until('只留一個影片', async () => await page.locator('#player video').count() === 1);
    await page.keyboard.press('Control+ArrowLeft'); await page.keyboard.press('Control+ArrowRight'); await page.keyboard.press('Control+ArrowLeft'); await until('連續切換', is('京都散步')); await playing(); await until('只留一個影片', async () => await page.locator('#player video').count() === 1);
    await page.keyboard.press('Control+w'); await until('關閉', is('沒有聲音')); await page.keyboard.press('Control+w'); await until('剩一個', async () => !await page.isVisible('#tabs') && !await page.isVisible('#player'));
  });
  await step('設為資料夾封面：設定、改名、搬走變回預設、恢復', async () => {
    const coverOf = n => card(n).locator('.cover img').getAttribute('data-key'), button = () => page.isVisible('#set-cover'), text = () => page.textContent('#set-cover');
    const press = n => longPress(n), up = async () => { await page.keyboard.press('Escape'); await has('影集'); };
    const x = s => page.$eval(s, e => e.getBoundingClientRect().left); assert(await x('#full') > await x('#settings-button') && await x('#settings-button') > await x('#help'));
    const original = await coverOf('影集'); await press('影集'); assert(!await button(), '最上層沒有資料夾可以設定'); await page.keyboard.press('Escape');
    await open('影集'); await has('第10集'); assert.equal(await coverOf('第1集'), original); const mine = await coverOf('第10集');
    await press('第10集'); assert.equal(await text(), '設為資料夾封面'); assert(await x('#set-cover') > await x('#select-done')); await shot('12-set-cover');
    await card('第2集').locator('.open').click(); assert(!await button(), '選兩個時不出現'); await card('第2集').locator('.open').click();
    await page.click('#set-cover'); assert(!await page.isVisible('#actions')); await toast('已設為「影集」的封面'); await up(); assert.equal(await coverOf('影集'), mine); await cover('影集');
    await until('存檔', () => JSON.parse(fs.readFileSync(path.join(dataDir, 'UserData/folderCovers.json'), 'utf8'))[0].name === '第10集.mp4');
    await open('影集'); await card('第10集').locator('.pen').click(); await page.fill('.rename', '完結篇'); await page.keyboard.press('Enter'); await until('改名', () => exists('影集', '完結篇.mp4')); await up(); assert.equal(await coverOf('影集'), mine);
    fs.renameSync(path.join(lib, '影集/完結篇.mp4'), path.join(tmp, '完結篇.mp4')); await until('變回預設', async () => await coverOf('影集') === original);
    fs.renameSync(path.join(tmp, '完結篇.mp4'), path.join(lib, '影集/完結篇.mp4')); await until('搬回來', async () => await coverOf('影集') === mine);
    await page.reload(); await until('重開還在', async () => await coverOf('影集') === mine);
    await open('影集'); await has('完結篇'); await press('完結篇'); assert.equal(await text(), '恢復預設封面'); await page.click('#set-cover'); await toast('恢復成預設的封面');
    await card('完結篇').locator('.pen').click(); await page.fill('.rename', '第10集'); await page.keyboard.press('Enter'); await until('改回來', () => exists('影集', '第10集.mp4')); await up(); await until('預設封面', async () => await coverOf('影集') === original);
  });
  await step('影片庫全螢幕：看完回來還是全螢幕，按 Esc 不會離開', async () => {
    await page.click('#full'); await until('全螢幕', () => fullscreen === true); await open('影集'); await open('第1集'); await playing();
    await page.keyboard.press('Escape'); await has('第2集'); assert.equal(fullscreen, true);
    await page.keyboard.press('Escape'); await has('影集'); assert.equal(fullscreen, true); await page.keyboard.press('Escape'); await sleep(150); assert.equal(fullscreen, true); await page.keyboard.press('F11'); await until('離開', () => fullscreen === false);
  });
  await step('全螢幕時，滑鼠移到最上方會滑出標題列', async () => {
    const top = () => page.$eval('#window-bar', b => b.getBoundingClientRect().bottom), hidden = async () => await top() <= 0;
    await page.mouse.move(600, 300); await page.mouse.move(600, 0); await sleep(300); assert(await hidden(), '不是全螢幕時不出現');
    await page.keyboard.press('F11'); await page.mouse.move(600, 300); await page.mouse.move(600, 0); await sleep(60); const part = await top(); assert(part < 40, '滑出來，不是瞬間出現'); await until('出現', async () => await top() === 40); await shot('10-window-bar');
    await page.mouse.move(600, 20); await sleep(700); assert.equal(await top(), 40, '在上面就不收'); const t = Date.now(); await page.mouse.move(600, 300); await sleep(150); assert.equal(await top(), 40); await until('收回', hidden); const ms = Date.now() - t; assert(ms > 300 && ms < 1100, ms + ' 毫秒');
    await page.mouse.move(600, 0); await until('出現', async () => await top() === 40); await page.click('#window-minimize'); await until('最小化', () => external === 'minimizeWindow'); await page.click('#window-close'); await until('關閉', () => external === 'closeWindow');
    await page.click('#window-restore'); await until('離開全螢幕', () => fullscreen === false); await until('收回', hidden);
  });
  await step('快捷鍵說明', async () => {
    await page.hover('#help'); await shot('10-tip'); await page.mouse.move(300, 780); await page.keyboard.press('F1'); await shot('10-help');
    assert((await page.textContent('#help-dialog')).includes('切換分頁')); await page.keyboard.press('Escape');
  });
  await step('設定：主題、語言、卡片大小、字體；匯出和匯入', async () => {
    await page.click('#settings-button'); await sleep(300); await shot('6-settings');
    for (const l of ['en', 'ja', 'ko', 'zh-Hant']) { await page.click(`#languages [data-lang=${l}]`); if (l !== 'zh-Hant') await shot('7-' + l); }
    await page.click('#themes [data-theme=paper]'); await page.keyboard.press('Escape'); await shot('8-paper');
    await page.click('#settings-button'); await page.click('#export'); await toast('備份已存好');
    const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'backup.json'))); assert(saved.covers.aaaaaaaaaaaaaaaa && saved.tags.length && 'folderCovers' in saved);
    fs.writeFileSync(path.join(tmp, 'font.ttf'), 'x'); // 不是字體，要說明
    await page.click('#import-font'); await toast('無法匯入');
    fs.copyFileSync(path.join(__dirname, '../../app/web/fonts/huninn.woff2'), path.join(tmp, 'font.ttf')); await page.click('#import-font'); await toast('已匯入字體');
    fs.rmSync(path.join(dataDir, 'UserData', 'covers', 'aaaaaaaaaaaaaaaa.jpg'));
    await page.click('#import'); await toast('匯入完成'); assert(fs.existsSync(path.join(dataDir, 'UserData', 'covers', 'aaaaaaaaaaaaaaaa.jpg')));
    await page.click('#themes [data-theme=night]'); await page.keyboard.press('Escape');
  });
  await step('換影片庫後從紀錄跨庫開啟', async () => {
    await open('影集'); await open('第2集'); await playing(); await page.keyboard.press('Escape');
    picked = lib2; lateReply = true; await page.click('#place-menu'); await page.click('#add-root'); await has('另一部');
    await history(); await open('第2集'); await playing(); await page.keyboard.press('Escape');
    assert.equal(await page.locator('.root').count(), 2); await page.click('#place-menu'); await page.locator('.root button').first().click(); await has('影集');
  });
  await step('資料夾不見時不會當機，回來後恢復', async () => {
    fs.renameSync(lib, lib + 'x'); child.stdin.write('recheck\n');
    await until('提示', async () => (await page.textContent('#empty')).includes('找不到這個資料夾'));
    fs.renameSync(lib + 'x', lib); child.stdin.write('recheck\n'); await has('影集');
  });
  }

  if (part !== 'library') {
  await step('播放、快轉、音量、靜音、符號按鈕', async () => {
    await open('京都散步'); await playing();
    await page.mouse.move(600, 400); await shot('p1-player');
    assert.equal((await page.textContent('#v-play')).trim(), ''); assert(await page.isVisible('#v-play .pause') && !await page.isVisible('#v-play .play'));
    await page.keyboard.press('Space'); assert(await video(v => v.paused)); await until('播放符號', () => page.isVisible('#v-play .play'));
    await page.keyboard.press('Space');
    const t = await video(v => v.currentTime); await page.keyboard.press('ArrowRight');
    assert(await video(v => v.currentTime) >= t + 2.9);
    await page.keyboard.press('ArrowDown'); await page.mouse.wheel(0, 100);
    await until('音量', () => video(v => Math.abs(v.volume - 0.85) < 0.001));
    await page.keyboard.press('m'); assert(await video(v => v.muted)); await until('靜音符號', () => page.isVisible('#v-mute .off')); await page.keyboard.press('m');
    const [c, m] = [await page.locator('#v-cover').boundingBox(), await page.locator('#v-mute').boundingBox()];
    assert(c.x + c.width <= m.x && m.x - c.x - c.width < 20); assert.match((await page.textContent('#v-cover')).trim(), /用這個畫面當封面\s*\[C\]/);
    await video(v => v.pause()); await page.$eval('#v-seek', s => { s.value = 60; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); });
    await until('跳到 60 秒', () => video(v => Math.abs(v.currentTime - 60) < 0.02 && !v.seeking && v.readyState >= 2));
  });
  await step('速度 x0.5 到 x3，換影片後保留', async () => {
    await page.click('#v-speed'); assert.deepEqual(await page.locator('#speeds button').allTextContents(), ['x3', 'x2.5', 'x2', 'x1.5', 'x1.25', 'x1', 'x0.75', 'x0.5']);
    await sleep(1300); assert(await page.isVisible('#speeds') && !await page.$eval('#player', p => p.classList.contains('idle'))); await shot('p2-speed');
    await page.locator('#speeds button').getByText('x3', { exact: true }).click(); assert.equal(await video(v => v.playbackRate), 3); assert.equal(await page.textContent('#v-speed'), 'x3');
    await page.click('#v-speed'); await page.mouse.click(600, 300); await sleep(100); assert(!await page.isVisible('#speeds')); assert(await video(v => v.paused)); // 點旁邊只關閉選單
    await page.click('#v-speed'); await page.locator('#speeds button').getByText('x1', { exact: true }).click(); assert.equal(await video(v => v.playbackRate), 1);
  });
  await step('全螢幕看影片，回到書庫還是全螢幕', async () => {
    await video(v => { v.currentTime = 60; }); await page.keyboard.press('Enter'); await until('全螢幕', () => fullscreen === true);
    await page.keyboard.press('Escape'); await has('京都散步'); assert.equal(await page.locator('#grid progress').count(), 0, '不顯示進度'); assert(!await page.isVisible('#player')); await sleep(100); assert.equal(fullscreen, true);
    await open('京都散步'); await playing(); await page.mouse.move(500, 300); await page.click('#v-back'); assert(!await page.isVisible('#player')); await sleep(100); assert.equal(fullscreen, true);
    await page.keyboard.press('F11'); await until('離開', () => fullscreen === false); await page.evaluate(() => library.focusCard(document.querySelector('#grid .open[title=京都散步]').parentNode.nav));
    assert.equal(await page.evaluate(() => document.activeElement.title), '京都散步');
  });
  await step('每次都從頭播放，沒有提示；點兩下不會變全螢幕', async () => {
    await open('京都散步'); await playing(); await video(v => { v.currentTime = 60; }); await until('跳到', () => video(v => v.currentTime > 60 && !v.seeking)); await page.keyboard.press('Escape'); await has('京都散步');
    await open('京都散步'); await playing(); assert(await video(v => v.currentTime < 5)); assert(!await page.isVisible('#toast'));
    fullscreen = null; await page.mouse.dblclick(600, 300); await sleep(300); assert.equal(fullscreen, null);
    await page.keyboard.press('Escape');
  });
  await step('滑鼠停一秒就隱藏，停在按鈕上或暫停時也一樣', async () => {
    const idle = () => page.$eval('#player', p => p.classList.contains('idle'));
    await open('京都散步'); await playing();
    for (const [x, y] of [[600, 380], [640, 770]]) {
      await page.mouse.move(x, y); await page.mouse.move(x + 5, y); assert(!await idle());
      const t = Date.now(); await until('隱藏', idle, 2500); const ms = Date.now() - t; assert(ms > 700 && ms < 1500, ms + ' 毫秒');
      await sleep(600); assert(await idle(), '自己又出現了');
    }
    await page.keyboard.press('Space'); await until('暫停時隱藏', idle, 2500); await page.keyboard.press('Escape');
  });
  await step('右側清單、上一部下一部、自動播下一部', async () => {
    await open('影集'); await open('第1集'); await playing();
    await page.mouse.move(1275, 400);
    await until('清單', () => page.isVisible('#playlist .now'));
    assert.deepEqual(await page.$$eval('#playlist .name', n => n.map(x => x.textContent)), ['第1集', '第2集', '第10集']);
    await sleep(300); await shot('p3-playlist');
    const marks = () => page.locator('#list-items .badge.resolution');
    await until('清單的畫質', async () => (await marks().allTextContents()).every(t => t === '640x360')); assert(await marks().first().isVisible());
    const [mark, cover, toggle, pin] = await Promise.all([marks().first(), page.locator('#list-items .cover').first(), page.locator('#v-list-resolution'), page.locator('#v-pin')].map(l => l.boundingBox()));
    assert(cover.x + cover.width - mark.x - mark.width < 6 && mark.y - cover.y < 6, '在右上角'); assert(toggle.x + toggle.width <= pin.x, '按鈕在圖釘左邊');
    await page.click('#v-list-resolution'); assert(!await marks().first().isVisible()); await page.click('#v-list-resolution'); assert(await marks().first().isVisible());
    await page.locator('#list-items button').nth(2).click(); await until('第10集', async () => await title() === '第10集');
    assert(await page.isDisabled('#v-next'));
    await sleep(1500); assert(await page.isVisible('#playlist .now'), '換影片後清單還在'); assert.equal(await page.textContent('#playlist .now .name'), '第10集');
    await page.mouse.move(500, 300); await until('離開就收起來', async () => !await page.isVisible('#playlist'));
    await page.mouse.move(1275, 400); await until('清單', () => page.isVisible('#playlist .now')); await page.click('#v-pin'); await page.mouse.move(500, 300); await page.mouse.move(505, 300);
    await until('按鈕隱藏', () => page.$eval('#player', p => p.classList.contains('idle'))); assert(await page.isVisible('#playlist .now'), '固定後一直都在'); await shot('p3-pinned');
    assert(await page.$eval('#video', v => v.getBoundingClientRect().right <= document.querySelector('#playlist').getBoundingClientRect().left + 1), '影片不會被蓋住');
    await page.keyboard.press('Escape'); await open('第10集'); await playing(); assert(await page.isVisible('#playlist .now'), '下次打開也在');
    await page.click('#v-pin'); await page.mouse.move(500, 300); await until('取消固定', async () => !await page.isVisible('#playlist'));
    await page.keyboard.press('Control+ArrowLeft'); assert.equal(await title(), '第2集'); await page.keyboard.press('Control+ArrowRight'); assert.equal(await title(), '第10集');
    await page.keyboard.press('Control+ArrowRight'); assert.equal(await title(), '第10集');
    await page.click('#v-prev'); assert.equal(await title(), '第2集'); await playing();
    await video(v => { v.currentTime = v.duration - 0.4; });
    await until('自動下一部', async () => await title() === '第10集'); await playing();
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  });
  await step('不支援和壞掉的影片會說明，可用其他播放器', async () => {
    await open('舊錄影'); await until('說明', () => page.isVisible('#broken')); await shot('p4-broken');
    await page.click('#v-external'); await until('外部', () => external === '舊錄影.avi'); assert(!await page.isVisible('#player'));
    await open('旅行'); await open('壞掉的檔案'); await until('說明', () => page.isVisible('#broken'));
    await page.keyboard.press('Escape');
    await open('海邊日落'); await playing(); assert(!await page.isVisible('#broken'));
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  });
  await step('沒有聲音時提醒', async () => { await open('沒有聲音'); await toast('沒有聲音'); await page.keyboard.press('Escape'); });
  await step('按 C 換封面', async () => {
    await cover('京都散步'); const before = await card('京都散步').locator('img').getAttribute('src');
    await open('京都散步'); await playing(); await video(v => { v.pause(); v.currentTime = 0.1; }); await until('黑畫面', () => video(v => !v.seeking && v.currentTime < 0.2));
    await page.keyboard.press('c'); await toast('已更換封面'); assert(await page.isVisible('#player')); await page.keyboard.press('Escape');
    await until('新封面', async () => { const i = card('京都散步').locator('img'); return await i.getAttribute('src') !== before && await i.evaluate(x => x.naturalWidth > 0); });
    assert.equal(fs.readdirSync(path.join(dataDir, 'UserData', 'covers')).length, 2);
  });
  await step('重開程式：設定、紀錄都還在', async () => {
    await open('影集'); await open('第2集'); await playing(); await page.keyboard.press('Escape');
    await sleep(400); await page.close(); child.stdin.end(); await sleep(300); await boot(); await has('影集');
    await history(); assert.equal((await names())[0], '第2集'); await shot('p5-history');
    await open('第2集'); await playing(); assert(await video(v => Math.abs(v.volume - 0.85) < 0.001)); await page.keyboard.press('Escape');
    await page.keyboard.press('Escape'); await has('影集');
  });
  await step('影片清單用鍵盤選擇、播放和刪除', async () => {
    fs.mkdirSync(path.join(lib, '新番'));
    for (let i = 1; i <= 14; i++) fs.copyFileSync(path.join(lib, '影集', '第2集.mp4'), path.join(lib, '新番', `第${i}話.mp4`));
    await has('新番'); await open('新番'); await open('第1話'); await playing();
    const now = () => page.textContent('#playlist .now .name'), top = () => page.$eval('#playlist', p => p.scrollTop);
    const framed = () => page.evaluate(() => { const f = $('#list-frame'); if (f.hidden) return ''; const y = f.getBoundingClientRect().top; return [...document.querySelectorAll('#list-items button')].find(b => Math.abs(b.getBoundingClientRect().top - y) < 2)?.title; });
    const press = k => page.keyboard.press(k), asking = () => page.isVisible('#ask-dialog'), volume = await video(v => v.volume);
    // 清單關著：上下是音量，Delete 是正在播放的；Esc 取消後繼續播
    await press('ArrowDown'); assert(await video(v => v.volume) < volume); await press('ArrowUp');
    await press('Delete'); assert.equal(await page.textContent('#ask-dialog h3'), '要刪除「第1話」嗎？'); await press('Escape'); assert(!await asking()); await sleep(100); assert(await page.isVisible('#player')); assert(exists('新番', '第1話.mp4'));
    await page.mouse.move(1275, 400); await until('清單', () => page.isVisible('#playlist .now')); await sleep(250);
    await press('ArrowDown'); const slide = await page.evaluate(async () => { const y = []; for (let i = 0; i < 5; i++) { y.push(Math.round($('#list-frame').getBoundingClientRect().top)); await new Promise(requestAnimationFrame); } return new Set(y).size; });
    assert(slide > 2, '選擇框要滑過去：' + slide); await press('ArrowDown'); await until('第3話', async () => await framed() === '第3話');
    assert.equal(await now(), '第1話'); for (const t of ['sea', 'paper', 'celadon', 'night']) { await page.evaluate(t => { document.documentElement.dataset.theme = t; }, t); await shot('p6-' + t); }
    // 刪除選到的，不是正在播放的；播放不會中斷
    await press('Delete'); await sleep(250); assert.equal(await page.textContent('#ask-dialog h3'), '要刪除「第3話」嗎？'); assert(await page.$eval('#list-frame', f => f.classList.contains('danger'))); await shot('p6-danger');
    await press('Escape'); await sleep(100); assert(exists('新番', '第3話.mp4')); assert.equal(await framed(), '第3話');
    await press('Delete'); await press('Enter'); await until('刪掉', () => !exists('新番', '第3話.mp4')); await until('清單', async () => await page.locator('#list-items button').count() === 13);
    await until('框到下一部', async () => await framed() === '第4話'); assert.equal(await title(), '第1話'); assert(!await page.isVisible('#broken')); const t = await video(v => v.currentTime); await sleep(400); assert(await video(v => v.currentTime) > t);
    // 刪除正在播放的，自動播下一部
    await press('ArrowUp'); await press('ArrowUp'); await until('第1話', async () => await framed() === '第1話'); await press('Delete'); await press('Enter');
    await until('播下一部', async () => await title() === '第2話'); await playing(); assert(!exists('新番', '第1話.mp4')); assert.equal(await framed(), '第2話');
    // Enter 播放選到的，再按一次是全螢幕
    for (let i = 0; i < 9; i++) await press('ArrowDown'); await press('Enter'); await until('第12話', async () => await title() === '第12話'); await sleep(500);
    assert.equal(await framed(), '第12話'); const place = await top(); assert(place > 0);
    fullscreen = null; await press('Enter'); await until('全螢幕', () => fullscreen === true); await press('ArrowUp'); await page.keyboard.down('Enter'); await page.keyboard.down('Enter'); await page.keyboard.up('Enter'); await until('換影片', async () => await title() === '第11話'); await press('Enter'); await sleep(150); assert.equal(fullscreen, true, '換影片後還是全螢幕');
    await press('ArrowDown'); await press('Enter'); await until('第12話', async () => await title() === '第12話'); await press('F11'); await until('離開', () => fullscreen === false); await sleep(300); assert.equal(await top(), place);
    // 重新打開清單、離開再回來，位置都不變
    await page.mouse.move(400, 300); await until('收起來', async () => !await page.isVisible('#playlist')); await page.mouse.move(1275, 400); await until('清單', () => page.isVisible('#playlist .now')); assert.equal(await top(), place);
    await press('Escape'); await page.mouse.move(400, 300); await open('第2話'); await playing(); await page.mouse.move(1274, 410); await until('清單', () => page.isVisible('#playlist .now')); await sleep(250); assert.equal(await top(), place);
    await press('Escape'); await press('Escape'); await has('影集');
    fs.rmSync(path.join(lib, '新番'), { recursive: true }); await until('移除', async () => !(await names()).includes('新番'));
    // 只剩一部時，刪掉就回到書庫
    fs.mkdirSync(path.join(lib, '單集')); fs.copyFileSync(path.join(lib, '影集', '第2集.mp4'), path.join(lib, '單集', '唯一.mp4'));
    await has('單集'); await open('單集'); await open('唯一'); await playing(); await press('Delete'); await press('Enter'); await until('回到書庫', async () => !await page.isVisible('#player')); assert(!exists('單集', '唯一.mp4'));
    await press('Escape'); fs.rmSync(path.join(lib, '單集'), { recursive: true }); await until('移除', async () => !(await names()).includes('單集'));
  });
  await step('跳到最近的完整畫面；清單按右鍵', async () => {
    await open('影集'); await open('第2集'); await playing(); await video(v => v.pause());
    // 測試影片每 2 秒有一個完整畫面；當成跳得慢的影片時，方向鍵也會對齊
    const at = async (n, name) => until(name, () => page.$eval('#video', (v, n) => !v.seeking && Math.abs(v.currentTime - n) < 0.02, n));
    await page.evaluate(() => { Object.defineProperty(document.querySelector('#video'), 'videoWidth', { value: 9000 }); });
    await page.keyboard.press('5'); await at(4, '4 秒'); await page.keyboard.press('ArrowRight'); await at(6, '往後'); await page.keyboard.press('ArrowLeft'); await at(4, '往前');
    await page.keyboard.press('9'); await page.keyboard.press('1'); await page.keyboard.press('7'); await at(6, '連續按只到最後一個');
    await page.mouse.move(1275, 400); await until('清單', () => page.isVisible('#playlist .now')); const other = page.locator('#list-items button[title="第10集"]');
    await other.click({ button: 'right' }); await until('選單', () => page.isVisible('#item-menu')); await shot('p-list-menu');
    const b = await page.locator('#item-menu').boundingBox(); await page.mouse.move(b.x + 10, b.y + 10); assert(await page.isVisible('#playlist .now'), '選單開著時清單不收');
    external = ''; await page.locator('#item-menu button').getByText('檔案總管').click(); await until('外部', () => external === '影集/第10集.mp4'); assert.equal(await title(), '第2集');
    await page.mouse.move(400, 300); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await has('影集');
  });
  await step('Tab 打開清單，數字鍵跳到進度，Alt+左右是上一層、下一層', async () => {
    const press = k => page.keyboard.press(k), listed = () => page.isVisible('#playlist .now'), frame = () => page.isVisible('#list-frame');
    await open('影集'); await open('第2集'); await playing(); await page.mouse.move(400, 300);
    await press('Tab'); await until('清單', listed); assert(await frame()); assert.equal(await page.evaluate(() => document.activeElement.id), 'video');
    await page.mouse.move(420, 320); await sleep(300); assert(await listed(), '滑鼠移動不會收起來'); await sleep(1300); assert(await page.$eval('#player', p => p.classList.contains('idle')), '按鈕還是會隱藏');
    await press('ArrowDown'); await press('Enter'); await until('第10集', async () => await title() === '第10集'); assert(await listed());
    await press('Tab'); await until('收起來', async () => !await listed()); assert(!await frame());
    await page.mouse.move(1275, 400); await until('滑鼠打開', listed); assert(!await frame()); await press('Tab'); assert(await frame()); assert.equal(await page.getAttribute('#v-pin', 'aria-pressed'), 'true'); await press('Tab'); assert.equal(await page.getAttribute('#v-pin', 'aria-pressed'), 'false'); await until('收起來', async () => !await listed()); await page.mouse.move(400, 300);
    await press('Space'); for (const n of [5, 0, 9]) { await press(String(n)); await until(n + '0%', () => page.$eval('#video', (v, n) => !v.seeking && Math.abs(v.currentTime - v.duration * n / 10) < 0.3, n)); }
    await press('9'); await sleep(100); await press('Backquote'); await until('` 是 0%', () => video(v => !v.seeking && v.currentTime < 0.3));
    await press('5'); await sleep(100); const at = await video(v => v.currentTime);
    await press('Alt+ArrowLeft'); await has('第2集'); assert(!await page.isVisible('#player')); await press('Alt+ArrowLeft'); await has('影集');
    await press('Alt+ArrowRight'); await has('第2集'); assert(!await page.isVisible('#player')); await press('Alt+ArrowRight'); await until('回到影片', () => page.isVisible('#player')); assert.equal(await title(), '第10集');
    await until('同一個位置', () => page.$eval('#video', (v, at) => v.currentTime >= at - 0.1 && v.currentTime < at + 2, at));
    await press('Escape'); await press('Escape'); await has('影集'); await open('旅行'); await press('Escape'); await press('Alt+ArrowRight'); await has('海邊日落'); await press('Alt+ArrowRight'); assert(!await page.isVisible('#player'), '走到別的地方後就不記得了'); await press('Escape');
  });
  await step('範圍讀取正確，影片庫以外和沒有亂數的網址都讀不到', async () => {
    await cover('京都散步'); const id = (await card('京都散步').locator('img').getAttribute('src')).split('/').at(-2);
    const url = `${base}video/${id}/${encodeURIComponent('京都散步.mp4')}`, file = fs.readFileSync(path.join(lib, '京都散步.mp4'));
    const whole = await get(url); assert.equal(whole.status, 200); assert(whole.body.equals(file));
    for (const [range, part] of [['bytes=100-199', file.subarray(100, 200)], ['bytes=-50', file.subarray(-50)], [`bytes=${file.length - 9}-`, file.subarray(-9)]]) {
      const r = await get(url, { Range: range }); assert.equal(r.status, 206); assert(r.body.equals(part));
    }
    assert.equal((await get(url, { Range: `bytes=${file.length}-` })).status, 416);
    fs.writeFileSync(path.join(tmp, 'secret.mp4'), 'x');
    assert.equal((await get(`${base}video/${id}/..%2Fsecret.mp4`)).status, 404);
    assert.equal((await get(`${base}video/${id}/${encodeURIComponent('說明.txt')}`)).status, 404);
    assert.equal((await get(`${base}web/..%2Fapp.config`)).status, 404);
    assert.equal((await get(url.replace(/\/[0-9a-f]{32}\//, '/' + '0'.repeat(32) + '/'))).status, 403);
    assert.equal((await get(url, { Host: 'evil.example' })).status, 403);
  });
  }

  await step('沒有在影片資料夾留下檔案、沒有畫面錯誤', async () => {
    assert.equal(fs.readdirSync(lib, { recursive: true }).filter(f => /\.(json|html|tmp|jpg)$/.test(f)).length, 0);
    assert.deepEqual(errors, []);
  });
  console.log(`通過 ${done} 項`);
  child.stdin.end(); await browser.close(); fs.rmSync(tmp, { recursive: true });
})().catch(e => { console.error(e); process.exit(1); });
