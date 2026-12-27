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

  // ---------- 開啟、關閉 ----------
  function open(node, from, { at = 0, paused = false, quiet = false, ready } = {}) {
    const prepared = takeEarly(node, from);
    if (!at) ready ||= prepared; else if (prepared) release(prepared);
    const first = !now;
    if (now) record();
    if (chosen === now?.path) chosen = chosen && node.p; // 選擇框原本在這一部，就跟著走
    $('#toast').hidden = true;
    covers.pause(true);
    now = { root: from.root, id: from.id, path: node.p, thumb: node.t, name: node.n };
    box.hidden = false;
    $('#broken').hidden = true;
    keyframes = [];
    wanted = null;
    slow = false;
    askedAt = NaN;
    showSound();
    $('#v-title').textContent = node.n;
    replace(ready || load(covers.videoUrl(from.id, node.p), at));
    video.volume = data.settings.volume ?? 1;
    video.muted = !!data.settings.muted;
    video.playbackRate = video.defaultPlaybackRate = speed;
    if (paused) showPlay(); else start();
    showTime();
    showVolume();
    if (placed && placed !== folder()) keepPlace();
    refresh();
    const listOpen = !first && box.classList.contains('list');
    showList(listOpen); // 換影片時清單維持原狀
    if (listOpen && !panel.matches(':hover')) $('.now', panel)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    wake();
    hush = quiet && !paused;
    if (quiet) box.classList.add('idle');
    if (video.error) broken(); else if (video.readyState) opened();
    video.focus();
    tabs.refresh();
  }
  // 換影片時，上一部的播放會被中斷，這不是錯誤
  const start = () => video.play().catch(() => {});

  function close() {
    const closed = now, at = place();
    leave();
    library.returnFromVideo(closed, at);
  }
  // 收起播放畫面，全螢幕維持不變
  function leave() {
    if (!now) return;
    record();
    $('#toast').hidden = true;
    if (speeds.matches(':popover-open')) speeds.hidePopover();
    keepPlace();
    now = chosen = null;
    gone.clear();
    box.querySelectorAll('video').forEach(release);
    box.prepend(video = el('video', { id: 'video', tabIndex: -1 }));
    box.hidden = true;
    seen.disconnect();
    $('#list-items').replaceChildren();
    listed = '';
    clearTimeout(idleTimer);
    covers.pause(false);
  }

  function step(by) {
    const next = list()[index() + by];
    if (index() >= 0 && next) open(next, library.current);
  }

  // 清單，以及媒體庫有變動時的更新。內容沒變就不重做，捲動的位置才不會跑掉
  let listed = '';
  function refresh() {
    const known = new Set(library.siblings(now.path).map(n => n.p));
    for (const path of gone) if (!known.has(path)) gone.delete(path);
    const items = list(), at = index();
    $('#v-prev').disabled = at <= 0;
    $('#v-next').disabled = at < 0 || at >= items.length - 1;
    const text = JSON.stringify([now.root, items.map(n => [n.p, n.t])]);
    if (text !== listed) {
      listed = text;
      seen.disconnect();
      $('#list-items').replaceChildren(...items.map(n => {
        const img = covers.image({ key: n.t, path: n.p, root: now.root });
        const cover = el('div', { className: 'cover' }, img), badge = el('span', { className: 'badge resolution', textContent: data.resolutions[codeOf(n.t)] || '' });
        badge.dataset.code = codeOf(n.t);
        cover.append(badge);
        return el('button', { item: n, title: n.n, oncontextmenu: e => library.cardMenu(e, { root: now.root, path: n.p, video: true }), onclick: () => { chosen &&= n.p; if (n.p !== now.path) open(n, library.current); else mark(); } },
          cover, el('div', { className: 'name', textContent: n.n }));
      }));
    }
    [...$('#list-items').children].forEach((b, i) => b.classList.toggle('now', i === at));
    mark();
    if (box.classList.contains('list')) loadList();
  }

  // ---------- 觀看紀錄 ----------
  function record() {
    if (!video.duration || !Number.isFinite(video.duration) || video.startAt) return;
    savedAt = Date.now();
    const { root, path, thumb, name } = now;
    data.history = data.history.filter(h => !(h.video && (codeOf(h.thumb) === codeOf(thumb) || h.root === root && h.path === path)));
    data.history.unshift({ video: true, root, path, thumb, name, time: Math.floor(video.currentTime), duration: Math.round(video.duration), at: Date.now() });
    data.history.length = Math.min(data.history.length, historyLimit);
    save('history');
  }

  // ---------- 影片事件 ----------
  on('loadedmetadata', opened);
  function opened() {
    if (Number.isFinite(video.duration)) covers.remember(now.thumb, video.duration);
    showTime();
    const { root, path } = now;
    // 稍等一下，不要和剛開始播放的影片搶硬碟
    if (!isAudio(path)) setTimeout(() => { if (now?.path === path) host.call('keyframes', { root, path }).then(times => { if (now?.path === path) keyframes = times; }).catch(() => {}); }, 400);
    // 有聲音但沒有畫面：影像格式不支援
    if (!video.videoWidth && !isAudio(now.path)) broken();
  }
  on('seeked', () => {
    if (performance.now() - askedAt > 250) slow = true;
    askedAt = NaN;
    if (wanted !== null) seekTo(wanted);
  });
  on('timeupdate', () => {
    showTime();
    checkSound();
    if (Date.now() - savedAt > 5000) record();
  });
  on('error', () => broken());
  on('ended', () => {
    record();
    if (!$('#v-next').disabled) step(1); else wake();
  });
  for (const event of ['play', 'pause']) on(event, () => {
    showPlay();
    if (video.paused && !video.ended) record();
    if (!hush) wake();
    hush = false;
  });
  const label = (button, text) => { button.title = button.ariaLabel = text; };
  function showPlay() {
    box.classList.toggle('paused', video.paused);
    label($('#v-play'), video.paused ? tr('播放 (空白鍵)') : tr('暫停 (空白鍵)'));
  }
  function showVolume() {
    const level = video.muted ? 0 : video.volume, button = $('#v-mute');
    button.className = !level ? 'muted' : level < 0.5 ? 'low' : '';
    label(button, level ? tr('靜音 (M)') : tr('取消靜音 (M)'));
    $('#v-volume').value = level;
    $('#v-volume').style.setProperty('--at', level * 100 + '%');
  }
  on('volumechange', () => {
    showVolume();
    data.settings.volume = video.volume;
    data.settings.muted = video.muted;
    save('settings', 300);
  });
  // 常見於 MKV、AVI 的 AC3、DTS 音軌：畫面正常但沒有聲音
  let soundChecked = '', playedFrom = 0;
  on('playing', () => { playedFrom = video.currentTime; });
  function checkSound() {
    if (soundChecked === now.thumb || video.currentTime - playedFrom < 2 || video.webkitAudioDecodedByteCount === undefined) return;
    soundChecked = now.thumb;
    if (!video.webkitAudioDecodedByteCount) toast(tr('這部影片沒有聲音，或聲音格式無法在這裡播放'), tr('用電腦的播放器開啟'), openExternal);
  }
  function openExternal() {
    if (now) host.call('openExternal', { root: now.root, path: now.path }).then(close, e => toast(e.message));
  }
  // 音樂沒有畫面，改成顯示專輯封面；沒有封面就顯示音符
  function showSound() {
    const on = isAudio(now.path), img = $('#sound img');
    $('#sound').hidden = !on;
    $('#v-cover').hidden = on;
    img.hidden = true;
    img.onload = () => { img.hidden = false; };
    if (on) img.src = covers.coverUrl(now.thumb); else img.removeAttribute('src');
  }
  // 同樣是 MP4，裡面的影像格式可能不同
  const reasons = {
    hevc: '這部影片的影像格式是 HEVC（H.265）。要裝 Windows 的「HEVC 視訊延伸模組」才能在這裡播放。按下面的按鈕會打開 Microsoft Store，在那裡按「取得」或「安裝」，裝好後重新打開這個程式。',
    h264: '這部影片的影像格式是 10 位元的 H.264，這裡無法播放。',
  };
  function broken() {
    const { root, path } = now, reason = $('#v-reason');
    reason.textContent = tr('可能是影片的格式不支援，或檔案已經損壞。');
    $('#v-chrome').hidden = $('#v-hevc').hidden = true;
    host.call('videoFormat', { root, path }).then(kind => {
      if (now?.path !== path) return;
      if (reasons[kind]) reason.textContent = tr(reasons[kind]);
      $('#v-hevc').hidden = kind !== 'hevc';
      $('#v-chrome').hidden = kind !== 'hevc' || !/\.(mp4|m4v)$/i.test(path); // 其他檔案 Chrome 會變成下載
    }).catch(() => {});
    video.pause();
    $('#broken').hidden = false;
    wake();
  }
  function showTime() {
    const total = Number.isFinite(video.duration) ? video.duration : 0;
    seek.max = total;
    if (!seeking) seek.value = position();
    seek.style.setProperty('--at', (total ? seek.value / total * 100 : 0) + '%');
    $('#v-time').textContent = `${clock(seek.value)} / ${clock(total)}`;
  }

  // ---------- 跳到別的時間 ----------
  // 影片只有少數幾格是完整的畫面，跳到其他地方時，要從前一個完整畫面開始一格一格算過去。
  // 4K 影片算得慢，會停頓，所以改成跳到最近的完整畫面
  let keyframes = [], wanted = null; // wanted：上一次還沒跳完時，接下來要去的地方
  let slow = false, askedAt = NaN;   // slow：這部影片跳得慢
  const heavy = () => slow || video.videoWidth * video.videoHeight > 3e6;
  const position = () => wanted ?? video.currentTime;
  function seekTo(time) {
    if (video.seeking) { wanted = time; showTime(); return; } // 拖曳時只留最後一個，不要排隊
    wanted = null;
    askedAt = performance.now();
    video.currentTime = time;
  }
  /** 離 time 最近的完整畫面；太遠就用原本的時間。by：按方向鍵時移動的秒數，不能跳到反方向，也不能差太多 */
  function nearby(time, by = 0) {
    if (time <= 0) return 0;
    const from = position();
    let best = time, gap = by ? Math.abs(by) * 0.8 : heavy() ? 10 : Math.min(10, video.duration / 100);
    for (const at of keyframes) {
      if (by && (at - from) * Math.sign(by) < 1 || Math.abs(at - time) >= gap) continue;
      gap = Math.abs(at - time);
      best = at + 0.005; // 剛好在邊界時，避免因為小數誤差變成前一格
    }
    return Math.min(best, video.duration);
  }
  const jumpTo = part => { if (video.duration) { seekTo(nearby(video.duration * part)); wake(); } };

  // ---------- 操作 ----------
  const toggle = () => { if (video.paused) start(); else video.pause(); };
  const jump = by => {
    if (!video.duration) return;
    const to = Math.max(0, Math.min(video.duration, position() + by));
    seekTo(heavy() ? nearby(to, by) : to);
    wake();
  };
  const volume = by => {
    video.volume = Math.max(0, Math.min(1, Math.round((video.volume + by) * 100) / 100));
    video.muted = false;
    wake();
  };
  const toggleFullscreen = () => fullscreen.set(!fullscreen.on, 'library');
  async function setCover() {
    if (!now || isAudio(now.path)) return;
    try {
      const key = now.thumb;
      await host.call('saveCover', { key, data: covers.capture(video), custom: true });
      covers.refresh(key);
      toast(tr('已更換封面'));
    } catch (e) { toast(tr('無法更換封面：') + e.message); }
  }

  // ---------- 播放速度 ----------
  const speeds = $('#speeds');
  function setSpeed(value) {
    speed = video.playbackRate = video.defaultPlaybackRate = value;
    $('#v-speed').textContent = 'x' + value;
    for (const b of speeds.children) b.classList.toggle('picked', Number(b.value) === value);
  }
  speeds.append(...[3, 2.5, 2, 1.5, 1.25, 1, 0.75, 0.5].map(value => el('button', { className: 'link', value, textContent: 'x' + value, onclick: () => {
    setSpeed(value);
    speeds.hidePopover();
    video.focus();
  } })));
  speeds.addEventListener('toggle', () => wake());

  // 點旁邊關閉速度選單時，不要同時暫停
  let closing = false;
  on('pointerdown', () => { closing = speeds.matches(':popover-open') || library.menuOpen; });
  on('click', () => { if (closing) closing = false; else toggle(); });
  // 滾輪一格是 10%；觸控板會送出很多小訊號，每次只調一點
  box.addEventListener('wheel', e => {
    if (!e.deltaY || $('#playlist').contains(e.target)) return;
    volume(-Math.sign(e.deltaY) * Math.max(0.01, Math.min(0.1, Math.abs(e.deltaY) / 500)));
  }, { passive: true });
  seek.oninput = () => { seeking = true; seekTo(nearby(Number(seek.value))); showTime(); };
  seek.onchange = () => { seeking = false; video.focus(); };
  $('#v-volume').onchange = () => video.focus();
  $('#v-volume').oninput = e => { video.muted = false; video.volume = Number(e.target.value); };
  $('#v-back').onclick = close;
  $('#v-play').onclick = toggle;
  $('#v-prev').onclick = () => step(-1);
  $('#v-next').onclick = () => step(1);
  $('#v-mute').onclick = () => { video.muted = !video.muted; };
  $('#v-full').onclick = toggleFullscreen;
  $('#v-cover').onclick = setCover;
  $('#v-external').onclick = openExternal;
  for (const [id, paid] of [['#v-install', false], ['#v-paid', true]]) $(id).onclick = () => host.call('openHevcStore', { paid }).catch(e => toast(e.message));
  $('#v-chrome').onclick = () => host.call('openChrome', { root: now.root, path: now.path }).then(close, () => toast(tr('找不到 Chrome')));
  // 用滑鼠按過按鈕後，空白鍵和 Enter 仍然是播放和全螢幕
  box.addEventListener('click', e => { if (e.detail && e.target.closest('button:not(#v-speed)')) video.focus(); });

  // ---------- 自動隱藏 ----------
  // 滑鼠停著一秒就藏起來。正在拖曳、選速度、看清單，或用 Tab 選到按鈕時不藏。固定的清單一直都在，滑鼠在上面才算正在看
  const inUse = () => !now || deleting || library.menuOpen || seeking || !$('#broken').hidden || speeds.matches(':popover-open') || (pinned() ? $('#playlist').matches(':hover') : box.classList.contains('list'))
    || $('button:focus-visible, input:active', box);
  function wake() {
    box.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (inUse()) { if (now) wake(); } else box.classList.add('idle'); }, 1000);
  }
  function pin(on) { data.settings.listPinned = on; save('settings'); }
  const pinned = () => !!data.settings.listPinned;
  function showList(on) {
    if (deleting) return;
    on ||= pinned();
    box.classList.toggle('pinned', pinned());
    $('#v-pin').setAttribute('aria-pressed', pinned());
    if (on === box.classList.contains('list') && (!on || placed === folder())) return;
    box.classList.toggle('list', on);
    if (!on) return;
    loadList();
    mark();
    if (placed === folder()) return; // 停在上次離開的位置
    placed = folder();
    if (places.has(placed)) panel.scrollTop = places.get(placed);
    else $('.now', panel)?.scrollIntoView({ block: 'center' });
  }

  // ---------- 用鍵盤操作清單 ----------
  const panel = $('#playlist'), frame = $('#list-frame');
  const places = new Map(); // 資料夾 → 清單捲到哪裡
  let placed = '';          // 清單目前停在哪個資料夾的位置
  let chosen = null;        // 選擇框在哪一部，不一定是正在播放的
  let deleting = false;
  const folder = () => now.root + '|' + now.path.slice(0, now.path.lastIndexOf('/') + 1);
  function keepPlace() {
    if (placed) places.set(placed, panel.scrollTop);
    placed = '';
  }
  /** Tab：打開並固定清單，選擇正在播放的那一部；再按一次就取消固定並收起來 */
  function toggleList() {
    const on = !pinned();
    pin(on);
    chosen = on ? now.path : null;
    showList(on);
    mark();
    if (on) showChosen();
    wake();
  }
  // 選擇框是一個獨立的框，移動時才會滑過去
  function mark() {
    const at = chosen === null ? -1 : list().findIndex(n => n.p === chosen), button = $('#list-items').children[at];
    if (!button) chosen = null;
    const moving = button && !frame.hidden;
    frame.hidden = !button;
    if (!button) return;
    if (!moving) frame.style.transition = 'none'; // 第一次出現時直接在那個位置
    frame.style.height = button.offsetHeight + 'px';
    frame.style.transform = `translateY(${button.offsetTop}px)`;
    if (!moving) { frame.offsetTop; frame.style.transition = ''; }
  }
  function choose(by) {
    const items = list(), from = items.findIndex(n => n.p === (chosen ?? now.path));
    if (chosen === null) { chosen = items[from]?.p ?? null; mark(); } // 從正在播放的那一部開始滑
    const next = items[Math.max(0, Math.min(items.length - 1, from + by))];
    if (!next) return;
    chosen = next.p;
    mark();
    showChosen();
    wake();
  }
  const showChosen = () => $('#list-items').children[list().findIndex(n => n.p === chosen)]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });

  // ---------- 刪除 ----------
  async function remove() {
    if (deleting) return;
    const listOpen = box.classList.contains('list'), before = chosen, { root } = now;
    const node = list().find(n => n.p === (listOpen && chosen || now.path));
    if (!node) return;
    deleting = true;
    if (listOpen) { chosen = node.p; mark(); showChosen(); }
    frame.classList.add('danger');
    const yes = await organize.ask(tr('要刪除「{0}」嗎？', node.n), tr('會丟到資源回收筒，需要時可以從那裡還原。'), tr('刪除'), true, listOpen);
    frame.classList.remove('danger');
    deleting = false;
    if (!now) return;
    if (!yes) { chosen = before; mark(); return; }
    const items = list(), at = items.findIndex(n => n.p === node.p), next = items[at + 1] || items[at - 1];
    const playing = now.path === node.p, place = { at: position(), paused: video.paused };
    if (playing) { record(); video.removeAttribute('src'); video.load(); } // 先放開檔案才刪得掉
    const done = await organize.erase(root, [node.p]);
    if (!now) return;
    covers.pause(true);
    if (done) {
      gone.add(node.p);
      if (chosen === node.p) chosen = next?.p ?? null;
    }
    if (!playing || now.path !== node.p) return refresh();
    if (!done) open(node, library.current, place);
    else if (next) { open(next, library.current); toast(tr('已刪除{0}', tr('「{0}」', node.n))); }
    else close();
  }
  $('#v-pin').onclick = () => {
    pin(!pinned());
    showList(true); // 取消固定時滑鼠還在清單上，離開才收起來
  };
  // 縮圖和畫質看到時才讀。影片很多時一次全部讀，會拖慢正在打開的影片
  const seen = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) {
      seen.unobserve(e.target);
      covers.load($('img', e.target));
      library.askResolution(e.target.item);
    }
  }, { root: panel, rootMargin: '300px' });
  const loadList = () => { for (const button of $('#list-items').children) if (!$('img', button).src) seen.observe(button); };
  let mouse = '';
  box.addEventListener('mousemove', e => {
    // 按鈕藏起來時，瀏覽器會在滑鼠沒動的情況下也送出一次
    const at = e.clientX + ',' + e.clientY;
    if (at === mouse) return;
    mouse = at;
    wake();
    // 滑鼠碰到右邊緣時出現清單，離開清單就收起來。下方留給控制列的按鈕
    const inside = $('#playlist').contains(e.target);
    showList(inside || library.menuOpen || e.clientX > innerWidth - 24 && e.clientY > 110 && e.clientY < innerHeight - 110);
  });
  document.addEventListener('mouseleave', () => showList(false));

  function key(e) {
    if (e.key === 'Escape') { close(); return true; }
    if (e.ctrlKey && !e.altKey && ['ArrowLeft', 'ArrowRight'].includes(e.key)) { step(e.key === 'ArrowLeft' ? -1 : 1); return true; }
    if (e.ctrlKey || e.altKey) return false;
    if (e.key === 'Tab') { if (!e.repeat) toggleList(); return true; }
    if (e.code === 'Backquote' && video.duration) { jumpTo(0); return true; } // 在 1 的左邊，比 0 順手
    if (/^[0-9]$/.test(e.key)) { jumpTo(e.key / 10); return true; }
    if (e.key === 'Delete') { if (!e.repeat) remove(); return true; }
    // 清單開著時，上下是選影片，Enter 是播放選到的那一部
    if (box.classList.contains('list')) {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { choose(e.key === 'ArrowUp' ? -1 : 1); return true; }
      const node = e.key === 'Enter' && chosen !== now.path && !e.target.matches?.('button:focus-visible') && list().find(n => n.p === chosen);
      if (node) { open(node, library.current); chosen = node.p; mark(); return true; }
    }
    const act = {
      ArrowLeft: () => jump(-3), ArrowRight: () => jump(3), ArrowUp: () => volume(0.05), ArrowDown: () => volume(-0.05),
      c: setCover, m: () => { video.muted = !video.muted; }, n: () => step(1), p: () => step(-1),
    }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (act) { act(); return true; }
    if (e.target.matches?.('button')) return false; // 按鈕自己會處理空白鍵和 Enter
    if (e.key === ' ') { toggle(); return true; }
    // 在清單裡選影片時，按住或多按一次 Enter 不要離開全螢幕
    if (e.key === 'Enter') { if (!e.repeat && !(fullscreen.on && chosen !== null)) toggleFullscreen(); return true; }
    return false;
  }

  // 啟動時和切換語言後，更新按鈕的說明
  const relabel = () => { showPlay(); showVolume(); };
  setSpeed(1);

  // 分頁用：看到哪裡
  const place = () => now && { video: true, path: now.path, thumb: now.thumb, at: video.startAt || (video.ended ? 0 : position()), paused: video.paused && !video.ended };

  return { expect, forget, pause: () => video.pause(), prepare, open, close, leave, get place() { return place(); }, get label() { return now?.name; }, key, refresh, relabel, get active() { return !!now; } };
})();
