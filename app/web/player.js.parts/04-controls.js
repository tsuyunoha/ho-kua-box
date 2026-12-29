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

