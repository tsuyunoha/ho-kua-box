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
