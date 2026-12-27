'use strict';
// 分頁：每個分頁記住自己的書庫畫面，和正在看的漫畫、影片、看到哪裡。只有目前的分頁在畫面上，其他的只留紀錄，不占記憶體
// 往外拖就變成獨立的視窗
const tabs = (() => {
  const strip = $('#tabs');
  let now = { label: '' };
  let list = [now];
  let opened = 0;                   // 從目前分頁連續打開了幾個，新的依序排在後面
  let queue = Promise.resolve();    // 切換要一個一個來

  const parentOf = path => path.split('/').slice(0, -1).join('/');

  // 在背景打開，留在目前的畫面，才能連續開好幾個
  function open({ root, path, comic, video, name, page, thumb }) {
    const series = comic && root === library.root && library.chapters(path);
    const tab = {
      label: (comic || video ? '' : '📁 ') + (series ? series.name + ' ' : '') + name,
      browse: { root, view: { type: 'folder', path: comic || video ? parentOf(path) : path }, query: '', filter: [], scroll: 0 },
      showing: comic ? { comic, path, page } : video ? { video, path, thumb } : null,
    };
    list.splice(list.indexOf(now) + 1 + opened++, 0, tab);
    refresh();
  }

  // byKey：用鍵盤切換時，不要跳出閱讀和播放畫面的按鈕
  function select(tab, byKey) {
    queue = queue.then(() => {
      if (tab !== now && list.includes(tab)) return show(tab, byKey);
    }).catch(e => toast(e.message));
  }

  // closing：換過去之後要關掉的分頁
  async function show(tab, quiet, closing) {
    const ready = await library.prepare(tab.browse, tab.showing && { ...tab.showing, quiet });
    if (!ready) return;
    // 從這裡到結束沒有等待，畫面只會更新一次
    if (closing) list.splice(list.indexOf(closing), 1);
    else Object.assign(now, { label: label(), browse: library.snapshot(), showing: viewer()?.place || library.pending });
    if (!ready.comic) reader.leave(true);
    if (!ready.video) player.leave(true);
    if (!ready.comic && fullscreen.on) fullscreen.from = 'library';
    now = tab;
    opened = 0;
    library.restore(tab.browse, ready);
    refresh();
  }

  function close(tab, byKey) {
    queue = queue.then(() => drop(tab, byKey)).catch(e => toast(e.message));
  }
  async function drop(tab, byKey) {
    const at = list.indexOf(tab);
    if (at < 0 || list.length < 2) return;
    if (tab === now) return show(list[at + 1] || list[at - 1], byKey, tab);
    list.splice(at, 1);
    refresh();
  }

  // ---------- 拖出去變成獨立的視窗 ----------
  function detach(tab) {
    queue = queue.then(async () => {
      if (!list.includes(tab) || list.length < 2) return;
      const { label: name, browse, showing } = tab === now ? { label: label(), browse: library.snapshot(), showing: viewer()?.place || library.pending } : tab;
      const { cards, drawing, ...rest } = browse; // 畫面上的卡片不能傳過去
      await host.call('newWindow', { tab: { label: name, browse: rest, showing } });
      await drop(tab);
    }).catch(e => toast(e.message));
  }
  /** 這個視窗是拖出來的：一開始就顯示那個分頁。打不開時回傳 false */
  async function start(tab) {
    const ready = await library.prepare(tab.browse, tab.showing);
    if (!ready) return false;
    list = [now = tab];
    library.restore(tab.browse, ready);
    refresh();
    return true;
  }
  function draggable(node, tab) {
    node.onpointerdown = e => {
      if (e.button !== 0 || !e.target.closest('.go')) return;
      let moving = false;
      const move = m => {
        const x = m.clientX - e.clientX;
        if (!moving) {
          if (Math.hypot(x, m.clientY - e.clientY) < 6) return;
          moving = true;
          node.setPointerCapture(e.pointerId); // 滑鼠到視窗外面也收得到
          node.classList.add('dragging');
        }
        node.style.transform = `translateX(${x}px)`;
        const box = strip.getBoundingClientRect();
        if (m.clientY > box.bottom + 30 || m.clientY < box.top - 30 || m.clientX < -10 || m.clientX > innerWidth + 10) { end(); detach(tab); }
      };
      const end = () => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', end);
        removeEventListener('pointercancel', end);
        node.classList.remove('dragging');
        node.style.transform = '';
      };
      addEventListener('pointermove', move);
      addEventListener('pointerup', end);
      addEventListener('pointercancel', end);
    };
  }

  const label = () => viewer()?.label || library.label;

  let drawn = '';
  function refresh() {
    now.label = label();
    // 閱讀和播放時放在上方列裡面，跟著一起隱藏
    const home = reader.active ? $('#tools') : player.active ? $('#top') : $('#browse');
    if (strip.parentNode !== home) home.prepend(strip);
    strip.hidden = list.length < 2;
    const text = JSON.stringify([lang.current, list.indexOf(now), list.map(t => t.label)]);
    if (text === drawn) return;
    drawn = text;
    strip.replaceChildren(...list.map(tab => {
      const go = el('button', { className: 'go', textContent: tab.label, title: tab.label, onclick: () => select(tab) });
      go.setAttribute('role', 'tab');
      go.setAttribute('aria-selected', tab === now);
      const node = el('div', { className: tab === now ? 'tab on' : 'tab' }, go,
        el('button', { textContent: '×', title: tr('關閉分頁 (Ctrl+W)'), onclick: () => close(tab) }));
      onMiddle(node, () => close(tab));
      draggable(node, tab);
      return node;
    }));
    $('.on', strip).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // 按滑鼠滾輪鍵
  function onMiddle(node, action) {
    node.onmousedown = e => { if (e.button === 1) e.preventDefault(); }; // 不要變成自動捲動
    node.onauxclick = e => { if (e.button === 1) { e.preventDefault(); action(); } };
  }

  // 漫畫、影片或資料夾移動、改名後，其他分頁的位置跟著改
  function relocate(root, from, to) {
    const fix = path => (path === from || path?.startsWith(from + '/') ? to + path.slice(from.length) : path);
    for (const tab of list) {
      if (tab === now || tab.browse.root !== root) continue;
      const old = tab.showing?.path ?? tab.browse.view.path, name = nameOf(from);
      if (tab.browse.view.path) tab.browse.view.path = fix(tab.browse.view.path);
      if (tab.showing) tab.showing.path = fix(tab.showing.path);
      if (old === from && tab.label.endsWith(name)) tab.label = tab.label.slice(0, -name.length) + nameOf(to);
    }
    refresh();
  }

  function key(e) {
    if (!e.ctrlKey || e.altKey) return false;
    if (e.key === 'Tab') {
      const at = list.indexOf(now) + (e.shiftKey ? -1 : 1);
      select(list.at(at % list.length), true);
      return true;
    }
    // 和 Chrome 一樣：Ctrl+1～8 是第幾個分頁，Ctrl+9 是最後一個
    if (/^[1-9]$/.test(e.key)) {
      const tab = e.key === '9' ? list.at(-1) : list[e.key - 1];
      if (tab) select(tab, true);
      return true;
    }
    if (e.key === 'w' || e.key === 'W') { close(now, true); return true; }
    return false;
  }

  return { open, start, refresh, relocate, key, onMiddle, get buttons() { return strip.hidden ? [] : [...strip.querySelectorAll('.go')]; }, get now() { return now; } };
})();
