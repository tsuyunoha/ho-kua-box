// 漫畫和影片放在一起、從舊的兩個程式接資料。
// 用法：node mixed.cjs 測試程式.exe 圖片輸出資料夾
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os'), readline = require('readline'), http = require('http'), crypto = require('crypto');
const assert = require('assert');
const [exe, shots] = process.argv.slice(2);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mlv-'));
const lib = path.join(tmp, '收藏'), lib2 = path.join(tmp, 'B 庫'), dataDir = path.join(tmp, 'data');
const comics = path.join(tmp, 'c'), videos = path.join(tmp, 'v');
fs.mkdirSync(shots, { recursive: true });
execFileSync('python3', [path.join(__dirname, 'make_comics.py'), comics, lib2]);
execFileSync('python3', [path.join(__dirname, 'make_videos.py'), videos, path.join(tmp, 'v2')]);
const put = (from, to) => fs.cpSync(from, path.join(lib, to), { recursive: true });
for (const n of ['星海列車', '山丘上的貓', '雨天咖啡館']) put(path.join(comics, n), n);
for (const n of ['影集', '京都散步.mp4', '沒有聲音.mp4']) put(path.join(videos, n), n);
put(path.join(videos, '旅行/海邊日落.mkv'), '電影/海邊日落.mkv'); // 影片旁邊有一張海報
put(path.join(comics, '山丘上的貓/1.jpg'), '電影/poster.jpg');
put(path.join(videos, '旅行/2025/山中小屋.mp4'), '特典/山中小屋.mp4'); // 漫畫旁邊有影片
for (let i = 1; i <= 6; i++) put(path.join(comics, `山丘上的貓/${i}.jpg`), `特典/${i}.jpg`);

const sleep = ms => new Promise(r => setTimeout(r, ms));
let child, page, page2, opened2, picked = null, fullscreen = null, external = null;
const startHost = () => new Promise(ready => {
  child = spawn('mono', [exe, dataDir, path.join(__dirname, '../../app/web'), path.join(tmp, 'old')], { stdio: ['pipe', 'pipe', 'inherit'] });
  readline.createInterface({ input: child.stdout }).on('line', line => {
    if (line[0] === '2') { page2?.evaluate(x => window.__emit(x), JSON.parse(line.slice(1))).catch(() => {}); return; }
    const m = JSON.parse(line);
    if (m.window) { opened2 = m.window; return; }
    if (m.page) return ready(m.page);
    page?.evaluate(x => window.__emit(x), m).catch(() => {});
  });
});
const get = (url, headers = {}) => new Promise((resolve, reject) => http.get(url, { headers, agent: false }, r => {
  const parts = []; r.on('data', d => parts.push(d)); r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(parts) }));
}).on('error', reject));

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-TW' });
  await context.exposeBinding('__post', ({ page: from }, m) => {
    if (from === page2) { child.stdin.write('2' + JSON.stringify(m) + '\n'); return; }
    const answer = result => page.evaluate(x => window.__emit(x), { id: m.id, result });
    if (m.method === 'pickFolder') return answer(picked);
    if (m.method === 'fullscreen') { fullscreen = m.args.on; return answer(null); }
    if (m.method === 'openHevcStore') { external = 'store ' + m.args.paid; return answer(null); }
    if (m.method === 'openChrome') { external = 'chrome ' + m.args.path; return answer(null); }
    if (m.method === 'openExternal' || m.method === 'reveal') { external = m.args.path; return answer(null); }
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
  const read = n => JSON.parse(fs.readFileSync(path.join(dataDir, 'UserData', n + '.json'), 'utf8'));
  const middle = n => card(n).locator('.open').click({ button: 'middle' });
  const reading = n => until('閱讀 ' + n, async () => await page.isVisible('#reader') && (await page.textContent('#r-title b')) === n);
  const back = async () => { await page.keyboard.press('Escape'); await has('影集'); };
  const kinds = () => page.$$eval('#search-tags .kind .go', n => n.map(b => b.textContent));
  const wide = () => page.$eval('#grid', g => g.classList.contains('wide'));

  // 舊的兩個程式留下的資料
  const key = n => crypto.createHash('sha256').update(n).digest('hex').slice(0, 16), id = key(lib.toLowerCase());
  const code = file => { const s = fs.statSync(path.join(lib, file), { bigint: true }); return key(`${s.size}|${s.mtimeNs / 100n + 621355968000000000n}`); };
  const old = path.join(tmp, 'old'), write = (app, name, value) => { const f = path.join(old, app, 'UserData', name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof value === 'string' ? value : JSON.stringify(value)); };
  const C = 'comic-library-viewer', V = 'video-library-viewer', kyoto = code('京都散步.mp4');
  write(C, 'settings.json', { theme: 'sea', card: 225, roots: [lib], lastRoot: lib, language: 'zh-Hant' });
  write(C, 'tags.json', [{ root: lib, path: '雨天咖啡館', comic: true, name: '雨天咖啡館', thumb: 'x', tags: ['療癒'] }, { root: lib, path: '特典', comic: false, name: '特典', tags: ['收藏'] }]);
  write(C, 'history.json', [{ root: lib, series: '山丘上的貓', path: '山丘上的貓', page: 2, pages: 6, name: '山丘上的貓', chapter: '', at: 2000 }]);
  write(C, 'covers.json', [{ root: lib, path: '星海列車', name: '第2話' }]);
  write(V, 'settings.json', { theme: 'paper', card: 330, columns: 2, volume: 0.4, roots: [lib, lib2] });
  write(V, 'tags.json', [{ root: lib, path: '京都散步.mp4', video: true, name: '京都散步', id, key: kyoto, tags: ['療癒', '風景'] }, { root: lib, path: '特典', video: false, name: '特典', id, key: 'x', tags: ['花絮'] }]);
  write(V, 'history.json', [{ root: lib, path: '京都散步.mp4', name: '京都散步', id, key: kyoto, time: 45, duration: 90, at: 3000 }, { root: lib, path: '影集/第1集.mp4', name: '第1集', id, key: code('影集/第1集.mp4'), time: 4, duration: 8, at: 1000 }]);
  write(V, 'durations.json', { [kyoto]: 90 });
  write(V, 'folderCovers.json', [{ root: lib, path: '影集', name: '第2集.mp4' }]);
  write(V, 'covers/' + kyoto + '.jpg', fs.readFileSync(path.join(comics, '雨天咖啡館/1.jpg'), 'latin1'));
  fs.copyFileSync(path.join(comics, '雨天咖啡館/1.jpg'), path.join(old, V, 'UserData/covers', kyoto + '.jpg'));
  fs.mkdirSync(path.join(old, V, 'covers', id), { recursive: true }); fs.copyFileSync(path.join(comics, '雨天咖啡館/1.jpg'), path.join(old, V, 'covers', id, code('沒有聲音.mp4') + '.jpg'));
  const snapshot = () => fs.readdirSync(old, { recursive: true }).sort().map(f => { const s = fs.statSync(path.join(old, f)); return f + (s.isFile() ? s.size + '|' + s.mtimeMs : ''); }).join('\n'), before = snapshot();

  await boot();
  await step('第一次打開：兩邊的標籤、紀錄、設定、封面都接過來，舊資料不動', async () => {
    await toast('接過來了'); await has('影集');
    assert.deepEqual(await tagsOf('雨天咖啡館'), ['療癒']); assert.deepEqual(await tagsOf('京都散步'), ['療癒', '風景']); assert.deepEqual((await tagsOf('特典')).sort(), ['收藏', '花絮'].sort());
    const s = read('settings'); assert.deepEqual([s.theme, s.card, s.videoCard, s.videoColumns, s.columns, s.volume], ['sea', 225, 330, 2, undefined, 0.4]); assert.deepEqual(s.roots, [lib, lib2]);
    assert(fs.existsSync(path.join(dataDir, 'UserData/covers', kyoto + '.jpg'))); await until('做好的封面', () => fs.existsSync(path.join(dataDir, 'UserData/cache/thumbs', id, code('沒有聲音.mp4') + '.jpg')));
    assert.match(await card('影集').locator('img').getAttribute('data-key'), new RegExp(code('影集/第2集.mp4'))); assert.equal(await card('京都散步').locator('.badge[data-key]').textContent(), '1:30');
    await history(); assert.deepEqual(await names(), ['京都散步', '山丘上的貓', '第1集'], '依時間排序'); await shot('m2-history'); await open('山丘上的貓'); await reading('山丘上的貓'); assert.equal(await page.$eval('#r-page', x => x.value), '2'); await page.keyboard.press('Escape'); await back();
    assert.equal(snapshot(), before);
  });
  await step('自動分辨漫畫和影片；海報不會變成漫畫', async () => {
    assert.deepEqual((await names()).sort(), ['山丘上的貓', '影集', '星海列車', '京都散步', '沒有聲音', '特典', '電影', '雨天咖啡館'].sort());
    for (const n of ['影集', '電影', '特典', '京都散步', '雨天咖啡館']) await cover(n);
    assert(!await wide(), '有漫畫時用直的卡片'); await sleep(200); await shot('m1-library');
    await open('電影'); assert.deepEqual(await names(), ['海邊日落']); assert(await wide()); await back();
    await open('特典'); assert.deepEqual(await names(), ['特典', '山中小屋']); assert(!await wide()); await shot('m3-both'); await back();
    await open('影集'); assert(await wide()); assert.equal(await page.$eval('#grid .card', c => Math.round(c.getBoundingClientRect().width)), 330); await cover('第1集'); await shot('m4-videos'); await back();
  });
  await step('內建標籤：分開看漫畫和影片，可以和自己的標籤一起選', async () => {
    await page.click('#search'); assert.deepEqual(await kinds(), ['漫畫', '影片']); await shot('m5-panel');
    const chips = () => page.$$eval('#search-tags .tag', n => n.map(c => [c.textContent, getComputedStyle(c).backgroundColor])), all = await chips(); assert.deepEqual(all.slice(0, 2).map(c => c[0]), ['漫畫', '影片'], '排在最前面，沒有叉叉'); assert(all.length > 2 && all[0][1] !== all[2][1], '顏色不同');
    await page.fill('#tag-search', '療'); assert.deepEqual((await chips()).map(c => c[0]), ['漫畫', '影片', '療癒×']); await page.fill('#tag-search', '');
    await page.click('#search-tags .kind .go >> nth=1'); assert.deepEqual((await names()).sort(), ['京都散步', '沒有聲音', '第1集', '第2集', '第10集', '山中小屋', '海邊日落'].sort()); assert(await wide()); assert.equal(await page.textContent('#place'), '#影片');
    await page.locator('#search-tags .go').getByText('療癒').click(); assert.deepEqual(await names(), ['京都散步']); assert.deepEqual(await kinds(), ['影片']); await page.keyboard.press('Escape'); await has('影集');
    await page.click('#search'); await page.click('#search-tags .kind .go >> nth=0'); assert.deepEqual((await names()).sort(), ['第1話', '第2話', '第10話', '山丘上的貓', '特典', '雨天咖啡館'].sort());
    await page.locator('#search-tags .go').getByText('收藏').click(); assert.deepEqual(await names(), ['特典'], '有漫畫的資料夾'); await page.keyboard.press('Escape'); await has('影集');
    await page.click('#search'); await page.locator('#search-tags .go').getByText('療癒').click(); assert.deepEqual((await names()).sort(), ['京都散步', '雨天咖啡館'].sort()); assert.deepEqual(await kinds(), ['漫畫', '影片']); await page.keyboard.press('Escape'); await has('影集');
  });
  await step('不能自己新增同名的標籤；內建標籤不會存檔', async () => {
    await card('星海列車').locator('.add').click(); await page.fill('#tag-name', '影片'); await page.keyboard.press('Enter'); await toast('內建的標籤'); await page.keyboard.press('Escape');
    assert.deepEqual(await tagsOf('星海列車'), []); assert(!read('tags').some(t => t.tags.includes('影片')));
  });
  await step('上一話、下一話只走漫畫；播放清單只有影片', async () => {
    await open('特典'); await open('山中小屋'); await playing(); assert.deepEqual(await page.$$eval('#list-items button', b => b.map(x => x.title)), ['山中小屋']); await page.keyboard.press('Escape');
    await card('特典').locator('.open').click(); await reading('特典'); const near = await page.evaluate(() => [$('#r-prev').title, $('#r-next').title]); assert(near.every(n => !/集|散步|小屋|日落|聲音/.test(n)), near.join()); await page.keyboard.press('Escape'); await back();
  });
  await step('漫畫和影片的分頁互相切換，全螢幕維持，影片不會在背後播放', async () => {
    await middle('京都散步'); await middle('雨天咖啡館'); await page.keyboard.press('Control+Tab'); await playing(); await page.keyboard.press('F11'); await until('全螢幕', () => fullscreen === true);
    await page.keyboard.press('Control+Tab'); await reading('雨天咖啡館'); assert(!await page.isVisible('#player')); assert(await video(v => !v.getAttribute('src'))); assert.equal(fullscreen, true); await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Control+Shift+Tab'); await until('影片', async () => await page.isVisible('#player') && !await page.isVisible('#reader')); await playing(); assert.equal(fullscreen, true);
    await page.keyboard.press('Control+Tab'); await reading('雨天咖啡館'); await page.keyboard.press('F11'); await until('離開全螢幕', () => fullscreen === false); await page.keyboard.press('Escape');
    await page.keyboard.press('Control+w'); await until('剩兩個', async () => await page.locator('#tabs .tab').count() === 2); await page.keyboard.press('Control+w'); await until('剩一個', async () => !await page.isVisible('#tabs'));
    if (await page.isVisible('#player')) await page.keyboard.press('Escape'); await has('影集');
  });
  await step('一次移動漫畫和影片，標籤跟著走，可以復原', async () => {
    await longPress('雨天咖啡館'); await open('京都散步'); await moveTo('影集'); await toast('已移動到「影集」'); assert(exists('影集/雨天咖啡館/1.jpg') && exists('影集/京都散步.mp4'));
    await until('更新', async () => !(await names()).includes('京都散步')); await open('影集'); await has('雨天咖啡館'); assert.deepEqual(await tagsOf('雨天咖啡館'), ['療癒']); assert.deepEqual(await tagsOf('京都散步'), ['療癒', '風景']); assert(!await wide()); await back();
    await page.click('#toast button'); await toast('已復原'); await has('京都散步'); await has('雨天咖啡館');
  });
  await step('點媒體庫的名稱回到最上層，三角形才打開選單', async () => {
    await open('影集'); await has('第1集'); await shot('m7-crumbs'); await page.click('#place'); await has('影集'); assert(!await page.isVisible('#menu')); assert.equal(await page.textContent('#crumbs'), '');
    await page.click('#place-menu'); assert(await page.isVisible('#menu')); await page.keyboard.press('Escape');
  });
  await step('影片封面先用 Windows 的縮圖，長度也是', async () => {
    fs.copyFileSync(path.join(comics, '山丘上的貓/1.jpg'), path.join(tmp, 'system.jpg')); put(path.join(videos, '沒有聲音.mp4'), '新影片.mp4'); const now = new Date(); fs.utimesSync(path.join(lib, '新影片.mp4'), now, now);
    await has('新影片'); await cover('新影片'); await until('長度', async () => (await card('新影片').locator('.badge[data-key]').textContent()) === '1:02:05'); fs.rmSync(path.join(tmp, 'system.jpg')); fs.rmSync(path.join(lib, '新影片.mp4')); await until('移除', async () => !(await names()).includes('新影片'));
  });
  await step('音樂可以播放；不能播的 MP4 說明原因', async () => {
    const make = (name, ...args) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', ...args, path.join(lib, name)]);
    make('一首歌.mp3', 'sine=440:d=6', '-c:a', 'libmp3lame'); await has('一首歌'); await until('長度', async () => (await card('一首歌').locator('.badge[data-key]').textContent()) === '0:06'); await shot('m9-card');
    await open('一首歌'); if (await page.evaluate(() => document.createElement('video').canPlayType('audio/mpeg'))) { await playing(); assert(!await page.isVisible('#broken')); } assert(await page.isVisible('#sound svg')); assert(!await page.isVisible('#v-cover')); await shot('m9-sound'); await back();
    for (const [name, codec, format, text] of [['新格式', 'libx265', 'yuv420p', 'HEVC'], ['十位元', 'libx264', 'yuv420p10le', '10 位元']]) {
      make(name + '.mp4', 'testsrc=d=1:s=320x180:r=10', '-c:v', codec, '-pix_fmt', format); await has(name); assert.equal(await page.evaluate(([root, path]) => host.call('videoFormat', { root, path }), [lib, name + '.mp4']), codec === 'libx265' ? 'hevc' : 'h264');
      if (codec === 'libx265') { await open(name); await until('說明', async () => await page.isVisible('#broken') && (await page.textContent('#v-reason')).includes(text)); await shot('m9-hevc'); await page.click('#v-install'); await until('商店', () => external === 'store false'); await page.click('#v-paid'); await until('付費版', () => external === 'store true'); external = ''; await page.click('#v-chrome'); await until('Chrome', () => external.startsWith('chrome ')); await until('回目錄', async () => !await page.isVisible('#player')); }
      fs.rmSync(path.join(lib, name + '.mp4'));
    }
    assert.equal(await page.evaluate(root => host.call('videoFormat', { root, path: '京都散步.mp4' }), lib), null); fs.rmSync(path.join(lib, '一首歌.mp3')); await until('移除', async () => !(await names()).some(n => ['一首歌', '新格式', '十位元'].includes(n)));
  });
  await step('分頁拖出去變成獨立的視窗，兩邊的資料一致', async () => {
    const drag = async (tab, dx, dy) => { const b = await page.locator('#tabs .tab').nth(tab).boundingBox(); await page.mouse.move(b.x + 30, b.y + 10); await page.mouse.down(); await page.mouse.move(b.x + 30 + dx / 2, b.y + 10 + dy / 2); await page.mouse.move(b.x + 30 + dx, b.y + 10 + dy, { steps: 4 }); await page.mouse.up(); };
    const count = () => page.locator('#tabs .tab').count();
    await middle('京都散步'); await middle('雨天咖啡館'); await until('三個分頁', async () => await count() === 3); await drag(1, 60, 3); assert.equal(await count(), 3, '在原地移動不會拆開'); assert(!opened2);
    await page.locator('#tabs .go').nth(1).click(); await playing(); await video(v => { v.currentTime = 40; }); await until('跳到', () => video(v => v.currentTime > 40 && !v.seeking)); await page.mouse.move(500, 300); await page.mouse.move(505, 300);
    await drag(1, 40, 160); await until('新視窗', () => opened2); await until('剩兩個', async () => await count() === 2); await reading('雨天咖啡館'); assert(await video(v => !v.getAttribute('src')), '原本的視窗不能繼續播');
    page2 = await context.newPage(); page2.on('pageerror', e => errors.push('2 ' + e.stack)); await page2.goto(opened2);
    await until('接著播', () => page2.$eval('#video', v => !v.paused && v.currentTime > 40)); assert.equal(await page2.textContent('#v-title'), '京都散步'); assert(!await page2.isVisible('#tabs')); await page2.screenshot({ path: path.join(shots, 'm8-window.png') });
    await page2.keyboard.press('Escape'); await until('書庫', () => page2.isVisible('#grid .card')); await page.keyboard.press('Escape'); await has('山丘上的貓');
    const chip = (p, n) => p.locator('#grid .card').filter({ has: p.locator(`.open[title="${n}"]`) }).locator('.tag .go').allTextContents();
    await addTag('山丘上的貓', '甲'); await until('第二個視窗看得到', async () => (await chip(page2, '山丘上的貓')).includes('甲'));
    await page2.locator('#grid .card').filter({ has: page2.locator('.open[title="沒有聲音"]') }).locator('.add').click(); await page2.fill('#tag-name', '乙'); await page2.keyboard.press('Enter'); await page2.keyboard.press('Escape');
    await until('第一個視窗看得到', async () => (await chip(page, '沒有聲音')).includes('乙')); await until('都存好', () => { const t = read('tags').flatMap(x => x.tags); return t.includes('甲') && t.includes('乙'); });
    await page2.click('#settings-button'); await page2.click('#themes [data-theme=paper]'); await until('主題', () => page.$eval('html', h => h.dataset.theme === 'paper')); await page2.click('#themes [data-theme=night]'); await until('主題', () => page.$eval('html', h => h.dataset.theme === 'night'));
    await page2.close(); page2 = null; await page.keyboard.press('Control+w'); await until('剩一個', async () => !await page.isVisible('#tabs')); if (await page.isVisible('#reader')) await page.keyboard.press('Escape'); await has('影集');
    for (const [n, t] of [['山丘上的貓', '甲'], ['沒有聲音', '乙']]) await card(n).locator('.tag').filter({ hasText: t }).locator('button:not(.go)').click();
  });
  await step('漫畫和影片的卡片大小分開調整', async () => {
    await page.click('#settings-button'); await sleep(200); await shot('m6-settings'); assert(await page.$eval('#settings', e => e.scrollHeight <= e.clientHeight), '設定不用捲動');
    for (const id of ['#set-card', '#set-video-card']) { const [min, max] = await page.$eval(id, i => [+i.min, +i.max]); assert.equal((min + max) / 2, id === '#set-card' ? 250 : 300, '100% 在正中間'); }
    await page.fill('#set-card', '300'); assert.equal(await page.$eval('#grid .card', c => Math.round(c.getBoundingClientRect().width)), 300); await page.keyboard.press('Escape');
    await open('影集'); assert.equal(await page.$eval('#grid .card', c => Math.round(c.getBoundingClientRect().width)), 330); await back();
  });
  await step('更新按鈕：先詢問再下載，已經是最新版時說明', async () => {
    const ask = () => page.isVisible('#ask-dialog'); await page.click('#settings-button'); await shot('m9-update'); await page.click('#update'); await until('詢問', ask);
    assert.match(await page.textContent('#ask-dialog h3'), /有新版 9\.9\.9/); await page.click('#ask-dialog button[value=ok]'); await toast('正在下載新版… 42%');
    fs.writeFileSync(path.join(tmp, 'newest'), ''); if (!await page.isVisible('#settings')) await page.click('#settings-button'); await page.click('#update'); await toast('已經是最新版'); assert(!await ask()); await page.keyboard.press('Escape');
  });
  await step('舊程式的備份檔也能匯入', async () => {
    const backup = path.join(tmp, 'backup.json'), button = async s => { if (!await page.isVisible('#settings')) await page.click('#settings-button'); await page.click(s); };
    fs.writeFileSync(backup, JSON.stringify({ app: C, tags: [{ root: lib, path: '山丘上的貓', comic: true, name: '山丘上的貓', tags: ['舊漫畫'] }], history: [], covers: [{ root: lib, path: '特典', name: '山中小屋.mp4' }], settings: {} })); await button('#import'); await toast('匯入完成'); await until('漫畫', async () => (await tagsOf('山丘上的貓')).includes('舊漫畫'));
    fs.writeFileSync(backup, JSON.stringify({ app: V, tags: [{ root: lib, path: '沒有聲音.mp4', video: true, name: '沒有聲音', id, key: code('沒有聲音.mp4'), tags: ['舊影片'] }], history: [{ root: lib, path: '沒有聲音.mp4', name: '沒有聲音', id, key: code('沒有聲音.mp4'), time: 2, duration: 8, at: 9e12 }], folderCovers: [], covers: {}, settings: {} })); await button('#import'); await until('影片', async () => (await tagsOf('沒有聲音')).includes('舊影片')); await page.keyboard.press('Escape');
    await history(); assert.equal((await names())[0], '沒有聲音'); await page.keyboard.press('Escape'); await has('影集');
  });
  await step('重開後不會再接一次舊資料，改過的都還在', async () => {
    await card('雨天咖啡館').locator('.tag button:not(.go)').click(); await sleep(400); await page.close(); child.stdin.end(); await sleep(300); await boot(); await has('影集');
    assert.deepEqual(await tagsOf('雨天咖啡館'), []); assert(!await page.isVisible('#toast')); assert.equal(snapshot(), before);
  });
  await step('沒有畫面錯誤', async () => assert.deepEqual(errors, []));
  console.log(`通過 ${done} 項`);
  child.stdin.end(); await browser.close(); fs.rmSync(tmp, { recursive: true });
})().catch(e => { console.error(e); process.exit(1); });
