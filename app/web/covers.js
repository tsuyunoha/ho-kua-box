'use strict';
// 封面：先讀做好的；沒有的話把漫畫的圖片縮小，影片用 Windows 的縮圖（和檔案總管一樣，比打開影片截圖快很多），存起來下次就很快
const covers = (() => {
  const base = location.href.replace(/web\/[^/]*$/, '');
  const encode = path => path.split('/').map(encodeURIComponent).join('/');
  const revisions = {};       // 換過封面後，讓畫面重新讀
  const failed = new Set();   // 這次開啟期間已經確定做不出封面的檔案
  const queue = [];
  let busy = 0, paused = false, total = 0;

  const coverUrl = key => `${base}cover/${key}.jpg?${revisions[key] || 0}`;
  const imageUrl = (id, path, version) => `${base}image/${id}/${encode(path)}?v=${version}`;
  const videoUrl = (id, path) => `${base}video/${id}/${encode(path)}`;

  /** 建立一個封面圖。path 是拿來做封面的圖片或影片；沒有的話只讀現成的封面。others：做不出封面時改用的影片 */
  function image({ key, path, root, film = !!path && isVideo(path), others = [] }) {
    const img = el('img', { alt: '', hidden: true, draggable: false, className: film ? 'film' : '' });
    img.dataset.key = key;
    img.job = { id: key.split('/')[0], key, path, root, film, others };
    return img;
  }
  function load(img) {
    const { id, key, path, film } = img.job;
    img.onload = () => { img.hidden = false; };
    img.onerror = () => {
      img.onerror = null;
      if (!path) return;
      if (failed.has(key)) tryOther(img); else { queue.push(img); total++; pump(); }
    };
    // 漫畫的封面放得很大時，直接用原圖才清楚
    const large = path && !film && img.parentNode.clientWidth * devicePixelRatio > 560;
    if (large) img.onerror = null;
    img.shown = revisions[key] || 0;
    img.src = large ? imageUrl(id, path, codeOf(key)) : coverUrl(key);
  }
  function tryOther(img) {
    const next = img.job.others[0];
    if (!next) return;
    Object.assign(img.job, { key: next.t, path: next.p, others: img.job.others.slice(1) });
    img.dataset.key = next.t;
    load(img);
  }
  /** 這張圖已經載入，而且之後沒有換過封面 */
  const ready = img => !img.hidden && img.shown === (revisions[img.job.key] || 0);
  function refresh(key) {
    revisions[key] = (revisions[key] || 0) + 1;
    for (const img of document.querySelectorAll(`img[data-key="${key}"]`)) load(img);
  }

  function pump() {
    while (!paused && busy < 4 && queue.length) {
      const img = queue.pop(); // 最後出現的先做，捲動時眼前的會先好
      if (!img.isConnected) { total--; continue; }
      busy++;
      making(img.job)
        .then(() => load(img), () => { if (paused) queue.push(img); else { failed.add(img.job.key); tryOther(img); } })
        .finally(() => { busy--; pump(); });
    }
    if (!busy && !queue.length) total = 0;
    api.onchange?.();
  }
  /** 播放、移動時先停下來，不搶硬碟，也不佔住檔案 */
  function pause(on) { paused = on; if (!on) pump(); }

  // ---------- 閒置時在背景讀完其他影片的畫質，再做完封面 ----------
  // 一次只做一個。一有操作、開始看漫畫或影片，或畫面上有封面要做，就先讓開
  const calm = 3000, rest = 250;
  let lastInput = Date.now(), seen = null, unchecked = [], todo = [], unread = [];
  const tried = new Set(); // 已經問過畫質的影片，讀不到的這次開啟期間不再問
  for (const event of ['keydown', 'pointerdown', 'pointermove', 'wheel']) addEventListener(event, () => { lastInput = Date.now(); }, { capture: true, passive: true });
  /** 做一小步，回傳多久之後再繼續 */
  async function idle() {
    const from = library.current;
    if (paused || busy || queue.length || viewer() || !from?.tree || from.scanning || Date.now() - lastInput < calm) return 1000;
    if (seen !== from.tree) { // 換了媒體庫，或內容有變動
      seen = from.tree;
      todo = [];
      const videos = library.videos();
      unread = videos.filter(n => !isAudio(n.p));
      unchecked = videos.map(n => ({ id: from.id, key: n.t, path: n.p, root: from.root, film: true, quiet: true }));
    }
    // 只讀檔案開頭，比封面快很多，所以先做
    if (unread.length && data.settings.showResolution !== false) {
      const some = [];
      while (unread.length && some.length < 5) {
        const { t, p } = unread.shift(), key = codeOf(t);
        if (!(key in data.resolutions) && !tried.has(key)) { tried.add(key); some.push({ key, path: p }); }
      }
      if (some.length) { await library.findResolutions(from.root, some); return rest; }
    }
    if (!todo.length) {
      if (!unchecked.length) return 2000;
      const some = unchecked.splice(0, 200), missing = new Set(await host.call('missingCovers', { keys: some.map(j => j.key) }));
      todo = some.filter(j => missing.has(j.key));
      return 50;
    }
    const job = todo.shift();
    if (failed.has(job.key) || !await host.call('claimCover', { key: job.key })) return 0;
    await making(job);
    return rest;
  }
  (function next(wait) { setTimeout(() => idle().catch(() => rest).then(next), wait); })(calm);

  // 畫面上的和背景的剛好是同一個時，只做一次
  const running = new Map();
  function making(job) {
    if (!running.has(job.key)) running.set(job.key, make(job).finally(() => running.delete(job.key)));
    return running.get(job.key);
  }
  const make = job => (job.film ? makeFromVideo(job) : makeFromImage(job));

  async function makeFromImage({ id, key, path }) {
    const source = new Image();
    source.src = imageUrl(id, path, codeOf(key));
    await source.decode();
    const width = Math.min(400, source.naturalWidth), scale = width / source.naturalWidth;
    // 很長的條漫只取最上面
    const height = Math.min(Math.round(source.naturalHeight * scale), Math.round(width * 1.6));
    const canvas = el('canvas', { width, height }), context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, source.naturalWidth, height / scale, 0, 0, width, height);
    await host.call('saveCover', { key, data: canvas.toDataURL('image/jpeg', 0.82), custom: false });
  }

  async function makeFromVideo({ id, key, path, root, quiet = false }) {
    try {
      const { duration } = await host.call('systemCover', { root, path, key, quiet });
      if (duration) remember(key, duration); else readDuration(id, key, path);
      return;
    } catch { if (paused) throw new Error(); } // Windows 沒有這種格式的縮圖，自己打開影片截一張
    if (isAudio(path)) { readDuration(id, key, path); throw new Error(); } // 沒有專輯封面的音樂
    const video = el('video', { muted: true, preload: 'auto' });
    try {
      await wait(video, 'loadeddata', () => { video.src = videoUrl(id, path); });
      if (Number.isFinite(video.duration)) remember(key, video.duration);
      // 片頭常常是黑畫面，所以取兩成的位置，最多第 80 秒
      const at = Number.isFinite(video.duration) ? Math.min(video.duration * 0.2, 80) : 0;
      if (at > 0) await wait(video, 'seeked', () => { video.currentTime = at; });
      await host.call('saveCover', { key, data: capture(video), custom: false });
    } finally { release(video); }
  }
  // Windows 不知道長度的影片，只讀開頭的資料
  async function readDuration(id, key, path) {
    const video = el('video', { muted: true, preload: 'metadata' });
    try {
      await wait(video, 'loadedmetadata', () => { video.src = videoUrl(id, path); });
      if (Number.isFinite(video.duration)) remember(key, video.duration);
    } catch { /* 沒有長度也沒關係 */ } finally { release(video); }
  }
  function release(video) {
    video.removeAttribute('src');
    video.load(); // 立刻放開檔案
  }

  function wait(video, event, start) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('逾時')), 20000);
      const done = fn => value => { clearTimeout(timer); fn(value); };
      video.addEventListener(event, done(resolve), { once: true });
      video.addEventListener('error', done(() => reject(new Error('無法讀取影片'))), { once: true });
      start();
    });
  }

  function capture(video) {
    const { videoWidth: w, videoHeight: h } = video;
    if (!w || !h) throw new Error(tr('這部影片沒有畫面可以當封面'));
    const scale = Math.min(1, 640 / w, 480 / h);
    const canvas = el('canvas', { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) });
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  }

  function remember(key, duration) {
    if (data.durations[codeOf(key)]) return;
    data.durations[codeOf(key)] = Math.round(duration);
    save('durations', 1500);
    for (const badge of document.querySelectorAll(`.badge[data-key="${key}"]`)) { badge.textContent = clock(duration); badge.hidden = false; }
  }

  const api = { base, image, load, ready, refresh, pause, capture, remember, coverUrl, videoUrl, imageUrl, get total() { return total; }, get done() { return Math.max(0, total - queue.length - busy); } };
  return api;
})();
