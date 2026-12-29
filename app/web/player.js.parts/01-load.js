'use strict';
// 影片的播放畫面
const player = (() => {
  const box = $('#player'), seek = $('#v-seek');
  let video = $('#video'); // 每次打開影片都換一個新的，舊的等新畫面出來才拿掉
  let now = null;       // { root, id, path, thumb, name }
  let seeking = false, hush = false; // hush：開始播放時不要叫出按鈕
  let idleTimer, savedAt = 0, speed = 1;

  const gone = new Set(); // 剛刪除、媒體庫還沒更新的影片
  const list = () => library.siblings(now.path).filter(n => !gone.has(n.p));
  const index = () => list().findIndex(n => n.p === now.path);

  // ---------- 讀取影片 ----------
  const events = []; // 只有正在看的那一部才會執行
  const on = (event, action) => events.push([event, action]);
  // at：切回分頁時，從剛剛看到的地方接著播；其他時候都從頭播放
  function load(url, at = 0) {
    const v = el('video', { preload: 'auto', tabIndex: -1 });
    v.startAt = at;
    v.addEventListener('loadedmetadata', () => { if (v.startAt) { v.currentTime = v.startAt; v.startAt = 0; } });
    for (const [event, action] of events) v.addEventListener(event, () => { if (v === video && now) action(); }, true);
    v.src = url;
    return v;
  }
  const drawn = v => v.readyState >= 2 && !v.seeking && !v.startAt;
  /** 等到有畫面、不能播放，或等太久 */
  const settled = (v, ms) => new Promise(done => {
    const check = () => { if (drawn(v) || v.error) done(); };
    for (const event of ['loadeddata', 'seeked', 'error']) v.addEventListener(event, check);
    setTimeout(done, ms);
    check();
  });
  function release(v) {
    v.removeAttribute('src');
    v.load(); // 立刻放開檔案
    v.remove();
  }
  /** 切換分頁前先在背後讀好，再把結果交給 open */
  async function prepare(node, from, { at, paused, quiet }) {
    const v = load(covers.videoUrl(from.id, node.p), at);
    await settled(v, 1000);
    return { node, from, options: { paused, quiet, ready: v } };
  }
  // 滑鼠停在卡片上、按下去或用方向鍵選到時，先在背後讀好那一部，打開時就不用等。一次只留一部
  let early = null; // { key, path, id, v }，還沒開始讀時沒有 v
  let earlyTimer;
  function expect(node, from, wait = 0) {
    if (now || isAudio(node.p)) return;
    if (!isEarly(node, from)) { forget(); early = { key: node.t, path: node.p, id: from.id }; }
    const mine = early;
    if (mine.v) return;
    clearTimeout(earlyTimer);
    earlyTimer = setTimeout(() => {
      if (!now && early === mine) mine.v = load(covers.videoUrl(from.id, node.p));
    }, wait);
  }
  const isEarly = (node, from) => early?.key === node.t && early.path === node.p && early.id === from.id;
  /** @param path 只有正在準備這一部時才放開；沒有指定就一定放開 */
  function forget(path) {
    if (path !== undefined && early?.path !== path) return;
    clearTimeout(earlyTimer);
    if (early?.v) release(early.v);
    early = null;
  }
  function takeEarly(node, from) {
    const found = isEarly(node, from) && early.v && !early.v.error && early.v;
    if (found) early = null;
    forget();
    return found || null;
  }
  // 換上新的影片。上一部停在最後一格蓋在上面，等新的畫面出來才拿掉，中間不會閃黑
  function replace(next) {
    const before = video;
    video = next;
    before.before(next);
    before.id = '';
    if (before.src && drawn(before)) {
      box.querySelectorAll('.old').forEach(release);
      before.pause();
      before.className = 'old';
    } else release(before); // 連續換很快，這一部還沒有畫面，留著更早的那一部
    next.id = 'video';
    settled(next, 2000).then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      if (next === video) box.querySelectorAll('.old').forEach(release);
    })));
  }

