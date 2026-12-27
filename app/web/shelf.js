'use strict';
// 看漫畫時的側邊清單：不用回到書庫，就能換另一部漫畫。蓋在漫畫上面，不會擠壓漫畫
const shelf = (() => {
  const box = $('#reader'), panel = $('#shelf'), grid = $('#shelf-grid'), options = $('#shelf-settings');
  const gap = 12, size = 140, standard = 26; // 卡片的 100%，和清單佔畫面寬度的百分比
  let comic = null;   // 正在看的 { root, path }
  let folder = '';    // 清單顯示哪個資料夾
  let shown = false, held = false; // held：用 Tab 或按鈕打開的，滑鼠離開也不收起來
  let listed = '', lastCard = null;

  const parentOf = path => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
  const items = () => (library.find(folder)?.k || []).filter(n => n.c || n.k && n.holds?.includes('c'));
  const cards = () => [...grid.children];
  const seen = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) { seen.unobserve(e.target); covers.load($('img', e.target)); }
  }, { root: panel, rootMargin: '300px' });

  // ---------- 內容 ----------
  /** 換了一部漫畫，或媒體庫有變動 */
  function follow(next) {
    comic = next;
    // 用上一話、下一話看到別的資料夾時，清單跟著過去
    if (!items().some(n => n.c && n.p === comic.path)) folder = library.find(comic.path)?.k ? comic.path : parentOf(comic.path);
    if (shown) draw();
  }
  function draw() {
    const list = items(), text = JSON.stringify([comic.root, folder, list.map(n => [n.p, n.t, n.k?.length])]);
    if (text !== listed) {
      const inside = grid.contains(document.activeElement);
      listed = text;
      seen.disconnect();
      grid.replaceChildren(...list.map(card));
      for (const node of cards()) if ($('img', node)) seen.observe(node);
      $('#shelf-name').textContent = $('#shelf-name').title = folder ? folder.split('/').pop() : library.rootName;
      $('#shelf-up').disabled = !folder;
      if (inside) focusCard(lastCard);
    }
    cards().forEach(node => node.classList.toggle('now', !!node.item.c && node.item.p === comic.path));
  }
  function card(item) {
    const cover = el('div', { className: 'cover' });
    if (item.t) cover.append(covers.image({ key: item.t, path: item.v, root: comic.root }));
    if (item.k) { cover.classList.add('folder'); cover.append(el('div', { className: 'strip' }, el('i'), el('b', { textContent: item.k.length }))); }
    const node = el('button', { className: 'shelf-card', title: item.n, onclick: e => choose(item, e),
      oncontextmenu: e => library.cardMenu(e, { root: comic.root, path: item.p }) }, cover, el('div', { className: 'name', textContent: item.n }));
    node.item = item;
    return node;
  }
  function choose(item, e) {
    if (item.k && !item.c) return enter(item.p);
    if (item.p !== comic.path) library.openComic(item.p);
    else if (!e.detail && !fullscreen.on) fullscreen.set(true, 'viewer'); // 和影片清單一樣，在正在看的那一部按 Enter 是全螢幕，但不會離開全螢幕
  }
  /** 清單換到別的資料夾，漫畫不變 */
  function enter(path, from) {
    folder = path;
    draw();
    panel.scrollTop = 0;
    if (document.body.classList.contains('keyboard')) focusCard(from);
  }
  const up = () => { if (folder) enter(parentOf(folder), folder); };

  // ---------- 打開、收起 ----------
  function show(on) {
    if (on === shown) return;
    shown = on;
    box.classList.toggle('shelf', on);
    if (!on) {
      held = false;
      if (options.matches(':popover-open')) options.hidePopover();
      if (panel.contains(document.activeElement)) $('#pages').focus({ preventScroll: true });
      return;
    }
    apply();
    draw();
    $('.now', grid)?.scrollIntoView({ block: 'center' });
  }
  function toggle() {
    if (shown && held) return show(false);
    follow(comic);
    show(true);
    held = true;
    focusCard();
  }
  /** 滑鼠碰到右邊緣時打開，離開就收起來 */
  function hover(x, atEdge) {
    if (atEdge) show(true);
    else if (shown && !held && x < panel.getBoundingClientRect().left && !options.matches(':popover-open') && !library.menuOpen) show(false);
  }

  // ---------- 鍵盤 ----------
  /** 沒有指定就是正在看的那一部 */
  function focusCard(path = comic.path) {
    const all = cards(), node = all.find(c => c.item.p === path) || $('.now', grid) || all[0];
    if (!node) return focusKey($('#shelf-up'));
    lastCard = node.item.p;
    document.body.classList.add('keyboard');
    node.focus({ preventScroll: true, focusVisible: true });
    node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  /** 回傳 null 表示這個按鍵和清單無關 */
  function key(e) {
    if (e.ctrlKey || e.altKey) return null;
    const at = document.activeElement, all = cards(), index = all.indexOf(at), by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (e.key === 'Enter') return panel.contains(at) ? false : null;
    if (!by && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return null;
    if ($('#shelf-head').contains(at)) {
      if (by) stepFocus([...$('#shelf-head').querySelectorAll('button:enabled')], at, by);
      else if (e.key === 'ArrowDown') focusCard(lastCard);
      return true;
    }
    if (index < 0) { focusCard(); return true; }
    const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length, lastRow = Math.floor((all.length - 1) / columns);
    if (e.key === 'ArrowUp' && index < columns) { focusKey($('#shelf-head').querySelector('button:enabled')); panel.scrollTop = 0; return true; }
    const next = by ? index + by : e.key === 'ArrowUp' ? index - columns : Math.floor(index / columns) < lastRow ? Math.min(index + columns, all.length - 1) : index;
    if (all[next]) focusCard(all[next].item.p);
    return true;
  }

  // ---------- 寬度、每行數量、卡片大小 ----------
  function apply() {
    const s = data.settings, wide = s.shelfWidth || standard, width = Math.max(240, innerWidth * wide / 100);
    const card = s.shelfCard || size, columns = s.shelfColumns, most = Math.max(1, Math.floor((width - 44 + gap) / (card + gap)));
    box.style.setProperty('--shelf', width + 'px');
    box.style.setProperty('--shelf-card', card + 'px');
    box.style.setProperty('--shelf-grid', columns ? columns * (card + gap) - gap + 'px' : 'none');
    $('#shelf-width').value = wide;
    $('#shelf-width-value').textContent = wide + '%';
    $('#shelf-width-auto').classList.toggle('picked', !s.shelfWidth);
    $('#shelf-columns').max = most;
    $('#shelf-columns').value = $('#shelf-columns-value').textContent = Math.min(columns || most, most);
    $('#shelf-columns-auto').classList.toggle('picked', !columns);
    $('#shelf-card').value = card;
    $('#shelf-card-value').textContent = Math.round(card / size * 100) + '%';
    $('#shelf-card-auto').classList.toggle('picked', !s.shelfCard);
  }
  for (const [id, name] of [['width', 'shelfWidth'], ['columns', 'shelfColumns'], ['card', 'shelfCard']]) {
    const change = value => { data.settings[name] = value; save('settings', 200); apply(); };
    $('#shelf-' + id).oninput = e => change(Number(e.target.value));
    $(`#shelf-${id}-auto`).onclick = () => change(0);
  }
  addEventListener('resize', () => { if (shown) apply(); });

  $('#r-list').onclick = toggle;
  $('#shelf-close').onclick = () => show(false);
  $('#shelf-up').onclick = up;

  return { follow, toggle, hover, key, apply, close: () => show(false), get shown() { return shown; }, get focused() { return shown && panel.contains(document.activeElement); } };
})();
