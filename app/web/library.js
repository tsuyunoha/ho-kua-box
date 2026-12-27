'use strict';
// 書庫畫面：封面、搜尋、用標籤篩選、觀看紀錄
// 節點欄位（由 Library.cs 產生）：n 名稱、p 路徑、c 是漫畫、g 頁數、m 是影片、v 封面取自哪個檔案、t 封面代號、k 子項目（有 k 的是資料夾）、e 裡面是空的
// holds 是這裡加上的：裡面有漫畫 c、影片 v，或兩種都有 cv
const library = (() => {
  let current = null;          // { root, id, tree, scanning, missing }
  let view = { type: 'folder', path: '' };
  const positions = new Map(); // 記住每個畫面捲到哪裡
  let cards = new Map();       // 重複使用沒變的卡片，更新時才不會閃
  let query = '';
  const filter = new Set();    // 篩選用的標籤，要全部都有才會顯示

  let missed = null;           // 還沒收到打開的回覆，就先收到的掃描結果
  let coming = null;           // 已經打開、還沒換到畫面上的媒體庫
  const rootName = root => root.split(/[\\/]/).filter(Boolean).pop() || root;
  const parentOf = path => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

  function find(path, tree = current?.tree) {
    if (!tree) return null;
    if (!path) return tree;
    let node = tree, at = '';
    for (const part of path.split('/')) {
      at = at ? at + '/' + part : part;
      node = node.k?.find(c => c.p === at && (c.k || c.p === path));
      if (!node) return null;
    }
    return node;
  }

  function walk(node, visit) {
    for (const child of node?.k || []) { visit(child); walk(child, visit); }
  }

  /** 資料夾裡最前面的幾部影片，順序和選封面時相同 */
  function firstVideos(node, limit = 6) {
    const list = node.k.filter(n => n.m).slice(0, limit);
    for (const folder of node.k) if (folder.k && list.length < limit) list.push(...firstVideos(folder, limit - list.length));
    return list;
  }

  // ---------- 資料夾的封面和內容 ----------
  // 封面用指定的那一個；沒有指定，或它已經不在這個資料夾裡，就用第一部影片，再來是第一個有封面的
  const coverOf = path => data.folderCovers.find(c => c.root === current?.root && c.path === path);
  function applyCovers() {
    const chosen = new Map(data.folderCovers.filter(c => c.root === current?.root).map(c => [c.path, c.name]));
    (function visit(node) {
      const holds = new Set();
      for (const child of node.k) {
        if (child.k) visit(child); else child.holds = child.c ? 'c' : 'v';
        for (const kind of child.holds) holds.add(kind);
      }
      node.holds = [...holds].sort().join('');
      const name = chosen.get(node.p);
      const from = (name && node.k.find(c => c.t && c.p === node.p + '/' + name)) || node.k.find(c => c.m) || node.k.find(c => c.t);
      node.v = from?.v;
      node.t = from?.t;
    })(current?.tree || { k: [] });
  }
  // 目前的資料夾可不可以用這個當封面：'' 不行、'set' 可以、'reset' 已經是了
  function coverState(path) {
    if (view.type !== 'folder' || !view.path || !find(path)?.t) return '';
    return view.path + '/' + coverOf(view.path)?.name === path ? 'reset' : 'set';
  }
  function setCover(path) {
    const reset = coverState(path) === 'reset', folder = view.path;
    data.folderCovers = data.folderCovers.filter(c => c !== coverOf(folder));
    if (!reset) data.folderCovers.push({ root: current.root, path: folder, name: path.split('/').pop() });
    save('folderCovers');
    syncThumbs();
    render();
    toast(tr(reset ? '「{0}」恢復成預設的封面' : '已設為「{0}」的封面', folder.split('/').pop()));
  }

  const seen = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) {
      seen.unobserve(e.target);
      covers.load($('img', e.target));
      if (e.target.item?.m) askResolution(e.target.item);
    }
  }, { root: $('#scroll'), rootMargin: '400px' });

  // ---------- 影片的畫質和檔案大小 ----------
  // 畫質要打開檔案才知道，所以看到卡片時才問，問過就記住
  const asking = new Map(); // 影片代號 → 相對路徑
  function askResolution({ t, p }) {
    if (codeOf(t) in data.resolutions || isAudio(p)) return;
    if (!asking.size) setTimeout(tellResolutions, 60);
    asking.set(codeOf(t), p);
  }
  async function tellResolutions() {
    const items = [...asking].map(([key, path]) => ({ key, path }));
    asking.clear();
    await findResolutions(current?.root, items);
  }
  async function findResolutions(root, items) {
    const found = root ? await host.call('resolutions', { root, items }).catch(() => ({})) : {};
    if (!Object.keys(found).length) return;
    Object.assign(data.resolutions, found);
    if (!saveTimers.resolutions) save('resolutions', 1500); // 背景會一直有新的，不要每次都重新計時
    for (const badge of document.querySelectorAll('.badge.resolution')) badge.textContent = data.resolutions[badge.dataset.code] || '';
  }
  function sizeText(bytes) {
    const mb = bytes / 1048576, gb = mb / 1024;
    return gb >= 1 ? gb.toFixed(gb < 10 ? 2 : 1) + ' GB' : (mb < 10 ? Math.max(mb, 0.1).toFixed(1) : Math.min(Math.round(mb), 1023)) + ' MB';
  }

  // ---------- 卡片 ----------
  function card({ key, name, sub, badge, folder, cover, size, open, corner, item, tagged, place = tagged }) {
    const id = JSON.stringify([key, name, sub, badge, folder, cover?.key, size]);
    let node = cards.get(id);
    if (!node) {
      const box = el('div', { className: folder ? 'cover folder' : 'cover' });
      if (place.video) box.append(el('i'));
      if (cover?.key) box.append(covers.image(cover));
      if (folder) box.append(el('div', { className: 'strip' }, el('i'), el('b', { textContent: folder.count ?? '' })));
      else {
        const label = el('span', { className: 'badge', textContent: badge || '', hidden: !badge });
        label.dataset.key = cover?.key || '';
        box.append(label);
      }
      if (isAudio(place.path || '')) box.classList.add('sound');
      if (place.video) box.classList.add('film');
      if (size) {
        const resolution = el('span', { className: 'badge resolution', textContent: data.resolutions[codeOf(cover.key)] || '' });
        resolution.dataset.code = codeOf(cover.key);
        box.append(el('div', { className: 'details' }, resolution, el('span', { className: 'badge size', textContent: sizeText(size) })));
      }
      // 只有封面可以點；文字在按鈕外面，才能用滑鼠反白
      node = el('div', { className: folder ? 'card of-folder' : 'card' }, el('button', { className: 'open', title: name }, box),
        el('div', { className: 'name', textContent: name, title: name }));
      if (item && organize.canPick(item)) editable(node, name);
      node.firstChild.setAttribute('aria-label', name);
      if (sub) node.append(el('div', { className: 'sub', textContent: sub, title: sub }));
      if (cover?.key) seen.observe(node);
    }
    node.nav = key;
    node.item = item; // 可以選取的項目；觀看紀錄沒有
    node.holds = place.comic ? 'c' : place.video ? 'v' : place.holds;
    node.firstChild.onclick = e => { if (!item || !organize.click(node, e)) open(); };
    node.onpointerdown = e => { if (item && e.button === 0 && e.target.closest('.open')) { early?.(0); organize.press(node, e); } };
    tabs.onMiddle(node, () => tabs.open({ ...place, name }));
    node.oncontextmenu = e => cardMenu(e, place, true);
    const early = item?.m && (wait => { if (!document.body.classList.contains('selecting')) player.expect(item, current, wait); });
    node.firstChild.onpointerenter = early ? () => early(120) : null;
    node.firstChild.onfocus = early ? () => { if (document.body.classList.contains('keyboard')) early(200); } : null;
    node.firstChild.onpointerleave = node.firstChild.onblur = early ? () => player.forget(item.p) : null;
    organize.paint(node);
    node.tagged = tagged;
    node.querySelector('.mark')?.remove();
    node.querySelector('.tags')?.remove();
    node.append(tags.row(tagged));
    if (corner) node.append(corner);
    nextCards.set(id, node);
    return node;
  }
  let nextCards = new Map();

  // ---------- 右鍵選單 ----------
  const menu = $('#item-menu');
  /** @param create 要不要加上「新增資料夾」（在目前的資料夾裡） */
  function cardMenu(e, { root, path, video }, create) {
    if (e.target.closest('input')) return;
    const button = (text, method) => el('button', { className: 'link', textContent: text, onclick: () => {
      menu.hidePopover();
      if (method === 'openExternal') player.pause(); // 不要兩邊同時有聲音
      host.call(method, { root, path }).catch(error => toast(error.message));
    } });
    const items = [button(tr('在檔案總管中顯示'), 'reveal')];
    if (video) items.push(button(tr('用電腦的播放器開啟'), 'openExternal'));
    if (create && canCreate()) items.push(createButton());
    openMenu(e, items);
  }
  function openMenu(e, items) {
    e.preventDefault();
    menu.replaceChildren(...items);
    const show = () => {
      menu.showPopover();
      menu.style.left = Math.min(e.clientX, innerWidth - menu.offsetWidth - 8) + 'px';
      menu.style.top = Math.min(e.clientY, innerHeight - menu.offsetHeight - 8) + 'px';
      menu.firstChild.focus();
    };
    // 有些系統按下時就會觸發，要等放開，選單才不會馬上被關掉
    if (e.buttons) addEventListener('pointerup', () => setTimeout(show), { once: true }); else show();
  }

  // ---------- 新增資料夾 ----------
  const canCreate = () => view.type === 'folder' && !!find(view.path)?.k && !current.missing;
  const createButton = () => el('button', { className: 'link', textContent: tr('新增資料夾'), onclick: () => { menu.hidePopover(); askFolder(); } });
  $('#scroll').addEventListener('contextmenu', e => {
    if (!e.target.closest('.card, input') && canCreate()) openMenu(e, [createButton()]);
  });
  const folderDialog = $('#folder-dialog'), folderName = $('#folder-name');
  function askFolder() {
    folderName.value = $('p', folderDialog).textContent = '';
    folderDialog.showModal();
    folderName.focus();
  }
  async function createFolder() {
    const from = current, parent = view.path;
    try {
      const path = await host.call('createFolder', { root: from.root, parent, name: folderName.value });
      folderDialog.close();
      if (current !== from) return;
      // 先放進畫面，不用等重新掃描
      const siblings = find(parent)?.k, node = { n: nameOf(path), p: path, k: [], e: 1 };
      if (siblings && !siblings.some(n => n.p === path)) {
        const at = siblings.findIndex(n => !n.k || n.n.localeCompare(node.n, undefined, { numeric: true }) > 0);
        siblings.splice(at < 0 ? siblings.length : at, 0, node);
      }
      render();
      focusCard('f:' + from.id + '/' + path);
    } catch (e) { $('p', folderDialog).textContent = tr('無法新增資料夾：') + e.message; }
  }
  $('#folder-ok').onclick = createFolder;
  folderName.onkeydown = e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    if (!e.repeat) createFolder();
  };

  // ---------- 重新命名 ----------
  let renaming = null, waiting = false;
  function editable(node, name) {
    const box = node.children[1], pen = el('button', { className: 'pen', title: tr('重新命名 (F2)'), onclick: () => startRename(node) });
    pen.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16.5V20h3.5L17.8 9.7l-3.5-3.5zM20.7 6.8a1 1 0 0 0 0-1.4l-2.1-2.1a1 1 0 0 0-1.4 0l-1.7 1.7 3.5 3.5z"/></svg>';
    // 筆和最後一個字黏在一起，不會自己掉到下一行
    const letters = [...name], last = el('span', { className: 'last' }, letters.pop(), pen);
    box.replaceChildren(letters.join(''), last);
    box.classList.add('editable');
    names.observe(box);
  }
  // 名稱超過兩行時，筆固定在第二行的最右邊
  const names = new ResizeObserver(entries => requestAnimationFrame(() => {
    for (const { target } of entries) {
      if (!target.isConnected || !target.clientWidth) continue;
      target.classList.remove('long');
      target.classList.toggle('long', target.scrollHeight > target.clientHeight + 3);
    }
  }));
  function measureNames() { for (const n of $('#grid').querySelectorAll('.name.editable')) { names.unobserve(n); names.observe(n); } }
  document.fonts.addEventListener('loadingdone', measureNames);

  function startRename(node) {
    if (renaming || !node?.item || !organize.canPick(node.item)) return;
    const item = node.item, box = node.children[1];
    const input = el('input', { className: 'rename', value: item.n, maxLength: 200, spellcheck: false, autocomplete: 'off' });
    input.setAttribute('aria-label', tr('新名稱'));
    renaming = input;
    const finish = async (saving, byKey) => {
      if (renaming !== input) return;
      renaming = null;
      const name = input.value.trim();
      input.replaceWith(box);
      if (waiting) { waiting = false; render(); }
      if (byKey) focusCard(node.nav);
      if (saving && name && name !== item.n) await organize.rename(item, name);
    };
    input.onkeydown = e => {
      e.stopPropagation();
      if (e.isComposing || !['Enter', 'Escape'].includes(e.key)) return;
      e.preventDefault();
      finish(e.key === 'Enter', true);
    };
    input.onblur = () => { if (document.hasFocus()) finish(true); }; // 點別的地方也會儲存
    box.replaceWith(input);
    input.focus();
    input.select();
  }
  // 改名成功後先換掉畫面上的名稱，不用等重新掃描
  function renamed(from, to) {
    const node = find(from);
    if (!node) return;
    const fix = path => (path === from || path?.startsWith(from + '/') ? to + path.slice(from.length) : path);
    node.n = nameOf(to);
    walk({ k: [current.tree] }, n => { n.p = fix(n.p); if (n.v) n.v = fix(n.v); });
    const focused = active()?.item === node;
    render();
    if (focused) focusCard(navOf(node));
  }

  const navOf = node => (node.c ? 'c:' : node.m ? 'v:' : 'f:') + current.id + '/' + node.p;
  function nodeCard(node, showParent) {
    const folder = !!node.k;
    return card({
      key: navOf(node), name: node.n,
      sub: showParent ? parentOf(node.p) || rootName(current.root) : '',
      badge: node.c ? tr('{0} 頁', node.g) : node.m ? durationOf(node.t) : '',
      folder: folder ? { count: node.k.length } : null,
      cover: node.t && { key: node.t, path: node.v, root: current.root, others: folder && isVideo(node.v) ? firstVideos(node).filter(n => n.t !== node.t) : [] },
      size: node.s,
      open: () => (folder ? go({ type: 'folder', path: node.p }) : node.c ? openComic(node.p) : play(node)),
      item: node,
      tagged: placeOf(node),
    });
  }
  const placeOf = node => ({ root: current.root, path: node.p, comic: !!node.c, video: !!node.m, holds: node.holds, name: node.n, thumb: node.t });
  const durationOf = thumb => (data.durations[codeOf(thumb)] ? clock(data.durations[codeOf(thumb)]) : '');

  // ---------- 畫面 ----------
  const viewKey = v => [v.type, current?.root, v.path, v.query].join('|');

  function go(next, focus, keep) {
    opening++;
    if (!keep) forward = [];
    organize.stop();
    positions.set(viewKey(view), $('#scroll').scrollTop);
    view = next;
    if (next.type !== 'search') { query = ''; filter.clear(); $('#search').value = ''; closePanel(); }
    render();
    $('#scroll').scrollTop = positions.get(viewKey(view)) || 0;
    focusCard(focus);
  }

  // ---------- 上一層、下一層 ----------
  // 返回時記下離開的那一層，Alt+→ 可以再進去。自己走到別的地方就清掉
  let forward = [];
  const thisView = () => ({ view: { ...view }, query, filter: [...filter] });
  async function goForward() {
    const next = forward.pop();
    if (!next || !current) return;
    if (next.video || next.comic) {
      const id = ++opening;
      if (next.video) {
        const node = findVideo(next, current.tree);
        if (node) player.open(node, current, { at: next.at }); else toast(tr('找不到這部影片，可能已經移動或刪除'));
        return;
      }
      try {
        const comic = await prepareComic(current, next.path, next.page, { offset: next.offset });
        if (id === opening) reader.open({ ...comic, series: chapters(next.path) });
      } catch (e) { toast(e.message); }
      return;
    }
    if (next.view.type === 'folder' && !find(next.view.path)) return;
    go(next.view, null, true);
    if (next.view.type !== 'search') return;
    query = $('#search').value = next.query;
    next.filter.forEach(name => filter.add(name));
    render();
    focusCard();
  }

  // ---------- 分頁：記下現在的畫面，之後再回來 ----------
  let drawing = 0; // 語言或卡片大小改了，留著的卡片就不能再用
  const snapshot = () => ({
    root: current?.root, view: { ...view }, query, filter: [...filter], scroll: $('#scroll').scrollTop, nav: active()?.nav, cards, drawing, forward: [...forward],
  });
  // 切換分頁分成兩步：先在背後把要用的東西讀好（prepare），再一次換掉畫面（restore），中間才不會閃過別的畫面
  async function prepare(saved, showing) {
    const lib = saved.root ? await load(saved.root) : current;
    if (saved.root && !lib) return null;
    if (showing?.comic) {
      try { return { comic: await prepareComic(lib, showing.path, showing.page, showing) }; }
      catch (e) { toast(e.message); }
    }
    if (!showing?.video) return {};
    if (!lib.tree && !lib.missing) return { later: showing }; // 還在第一次掃描，先換過去等
    const node = findVideo(showing, lib.tree);
    return node ? { video: await player.prepare(node, lib, showing) } : { lost: true };
  }
  function restore(saved, { comic, video, later, lost }) {
    opening++;
    organize.stop();
    closePanel();
    adopt();
    // 封面已經載入的卡片直接拿回來用
    if (saved.cards && saved.drawing === drawing) cards = new Map([...saved.cards].filter(([, node]) => { const img = $('.cover img', node); return !img || covers.ready(img); }));
    view = { ...saved.view };
    forward = [...saved.forward || []];
    query = $('#search').value = saved.query;
    filter.clear();
    saved.filter.forEach(name => filter.add(name));
    render();
    focusCard(saved.nav);
    $('#scroll').scrollTop = saved.scroll;
    if (comic) reader.open({ ...comic, series: chapters(comic.path) });
    if (video) player.open(video.node, video.from, video.options);
    if (later) openVideo(later, later);
    if (lost) toast(tr('找不到這部影片，可能已經移動或刪除'));
  }
  function label() {
    if (view.type !== 'folder') return $('#place').textContent;
    return '📁 ' + (view.path ? view.path.split('/').pop() : current ? rootName(current.root) : tr('媒體庫'));
  }

  function up() {
    if (view.type === 'folder' && !view.path) return;
    forward.push(thisView());
    if (view.type !== 'folder') return go({ type: 'folder', path: view.from || '' }, null, true);
    const i = view.path.lastIndexOf('/');
    go({ type: 'folder', path: i < 0 ? '' : view.path.slice(0, i) }, 'f:' + current.id + '/' + view.path, true);
  }

  // ---------- 鍵盤 ----------
  const active = () => document.activeElement?.closest?.('.card');

  // 把焦點放到指定的卡片；沒指定或找不到就放在第一張
  function focusCard(...navs) {
    const all = [...$('#grid').children];
    const card = navs.map(n => n && all.find(c => c.nav === n)).find(Boolean);
    const target = (card || all[0])?.firstChild || $('#scroll');
    target.focus({ preventScroll: true });
    if (card) card.scrollIntoView({ block: 'nearest' });
  }

  // ---------- 用方向鍵到上方的兩列（按鈕和搜尋欄、分頁） ----------
  const columnsOf = () => getComputedStyle($('#grid')).gridTemplateColumns.split(' ').length;
  const barItems = () => [...$('#bar').querySelectorAll('button, #search')].filter(b => !b.disabled && !panel.contains(b) && b.checkVisibility());
  // 不要因為方向鍵經過搜尋欄就打開下面的選單，按 Enter 或 ↓ 才打開
  let passing = false;
  function focusBar(node) { passing = true; focusKey(node); passing = false; if (node !== $('#search')) closePanel(); }
  /** 移到上方離這張卡片最近的按鈕 */
  function toBar(card) {
    if (card) lastCard = card.nav;
    const x = n => { const r = n.getBoundingClientRect(); return (r.left + r.right) / 2; };
    const from = card ? x(card) : innerWidth / 2;
    const gap = n => { const r = n.getBoundingClientRect(); return Math.max(r.left - from, from - r.right, 0); };
    focusBar(barItems().reduce((a, b) => (gap(b) < gap(a) ? b : a)));
  }
  let lastCard = null;
  function backToGrid() {
    closePanel();
    const all = [...$('#grid').children], card = all.find(c => c.nav === lastCard) || all[0];
    if (card) show(card); else $('#scroll').focus();
  }
  function barKey(e) {
    const at = e.target, by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if ($('#tabs').contains(at)) {
      if (by) { stepFocus(tabs.buttons, at, by); return true; }
      if (e.key === 'ArrowDown') { focusBar(barItems()[0]); return true; }
      return e.key === 'ArrowUp';
    }
    if (at === $('#search')) {
      // 游標在字的中間時，左右鍵是移動游標
      if (by && (at.selectionStart !== at.selectionEnd || at.selectionStart !== (by < 0 ? 0 : at.value.length))) return false;
      if (e.key === 'Enter' && panel.hidden && !at.value && !filter.size) { openPanel(); return true; }
      if (e.key === 'ArrowDown' && panel.hidden) { backToGrid(); return true; }
    }
    if (by) {
      const list = barItems();
      focusBar(list[list.indexOf(at) + by] || at);
      return true;
    }
    if (e.key === 'ArrowUp') { closePanel(); if (tabs.buttons.length) focusKey(tabs.buttons.find(b => b.ariaSelected === 'true')); return true; }
    if (e.key === 'ArrowDown' && at !== $('#search')) { backToGrid(); return true; }
    return null;
  }

  function key(e) {
    if (!e.ctrlKey && !e.altKey && !e.shiftKey && (barItems().includes(e.target) || $('#tabs').contains(e.target))) {
      const done = barKey(e);
      if (done !== null) return done;
      if (e.target !== $('#search')) return false;
    }
    const input = e.target.matches?.('input');
    if (input && !['ArrowDown', 'Enter'].includes(e.key) && !(e.key === 'ArrowUp' && e.target === tagSearch)) return false;
    const arrow = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key);
    const extending = e.shiftKey && arrow && !input && !!active(); // Shift＋方向鍵：一次選取多個
    if (e.ctrlKey || e.altKey || e.shiftKey && !extending) return false;
    if (panel.contains(e.target)) return panelKey(e);
    if (input) {
      search(e.target.value);
      if (e.key === 'ArrowDown' && !query && !panel.hidden) { $('#go-history').focus(); return true; }
      closePanel();
    }
    const all = [...$('#grid').children], now = all.indexOf(active());
    if (e.key === 'F2' && now >= 0) { startRename(all[now]); return true; }
    if (e.key === ' ' && now >= 0 && e.target === all[now].firstChild) { if (!e.repeat) organize.pick(all[now]); return true; }
    if (e.key === 'ArrowUp' && !extending && (now >= 0 ? now < columnsOf() : !all.length)) { toBar(all[now]); return true; }
    if (!all.length) return false;
    if (e.key === 'Enter' && (input || e.target === document.body || e.target === $('#scroll'))) { show(all[0]); return true; }
    if (!arrow) return false;
    // 剛用過滑鼠時，第一次按方向鍵先顯示目前的位置
    if (now < 0 || !extending && !all[now].firstChild.matches(':focus-visible')) { show(all[Math.max(now, 0)]); return true; }
    const columns = columnsOf();
    const lastRow = Math.floor((all.length - 1) / columns);
    let next = now;
    if (e.key === 'ArrowLeft') next = now - 1;
    if (e.key === 'ArrowRight') next = now + 1;
    if (e.key === 'ArrowUp') next = now - columns;
    if (e.key === 'ArrowDown') next = Math.floor(now / columns) < lastRow ? Math.min(now + columns, all.length - 1) : now;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = all.length - 1;
    if (extending) organize.extend(all[now], all[next] || all[now]);
    if (all[next]) show(all[next]);
    return true;
  }
  function show(card) {
    lastCard = card.nav;
    document.body.classList.add('keyboard'); // 用鍵盤時不要同時標示滑鼠停著的那張
    card.firstChild.focus({ preventScroll: true, focusVisible: true });
    card.scrollIntoView({ block: 'nearest' });
  }

  // 看完回到書庫時，停在剛剛看的那一個
  const historyNav = h => 'h:' + h.root + '|' + (h.video ? h.path + '|v' : h.series);
  function returnFromVideo(video, place) {
    opening++;
    forward.push(place);
    // 從分頁切過來時，回到這一部所在的資料夾
    if (view.type === 'folder' && view.path !== parentOf(video.path) && find(video.path)) go({ type: 'folder', path: parentOf(video.path) }, null, true);
    else render();
    focusCard('v:' + current?.id + '/' + video.path, historyNav({ ...video, video: true }), 't:' + tags.keyOf(video));
  }
  function returnFrom(comic, place) {
    opening++;
    forward.push(place);
    // 用上一話、下一話看到別的資料夾時，回到現在這一部所在的地方
    const path = find(comic.path)?.k ? comic.path : parentOf(comic.path);
    if (view.type === 'folder' && view.path !== path && findComic(comic.path)) go({ type: 'folder', path }, null, true);
    else render();
    const record = data.history.find(h => !h.video && h.root === comic.root && h.path === comic.path);
    focusCard('c:' + current?.id + '/' + comic.path, record && historyNav(record), 't:' + tags.keyOf({ ...comic, comic: true }));
  }
  function focusTagged(item) {
    focusCard(cardOf(item)?.nav);
  }
  const cardOf = item => item && [...$('#grid').children].find(c => c.tagged && tags.keyOf(c.tagged) === tags.keyOf(item));

  // ---------- 進度 ----------
  let status = '';
  const percent = () => Math.floor((current?.progress?.value || 0) * 100);
  function showStatus() {
    $('#status').textContent = current?.scanning && current.tree ? tr('正在檢查媒體庫… {0}%', percent())
      : covers.total ? tr('正在製作封面 {0}／{1}', covers.done, covers.total) : status;
  }
  function progress(message) {
    if (message.root !== current?.root) return;
    current.progress = message;
    if (current.tree) return showStatus();
    const bar = $('#empty progress');
    if (!bar) return;
    bar.value = message.value;
    $('#empty .detail').textContent = progressText();
  }
  const progressText = () => {
    const { folders = 0, comics = 0, videos = 0, sounds = 0 } = current.progress || {};
    return tr('{0}%・已檢查 {1} 個資料夾，找到漫畫 {2} 部、影片 {3} 部、音樂 {4} 首', percent(), folders, comics, videos, sounds);
  };

  function render() {
    if (renaming) { waiting = true; return; } // 正在改名，改完再更新畫面
    const kept = active()?.nav;
    // 篩選的標籤已經沒有項目使用時拿掉；什麼條件都沒有了就回到書庫
    for (const name of filter) if (!tags.isKind(name) && !tags.names().includes(name)) filter.delete(name);
    if (view.type === 'search' && !query && !filter.size) view = { type: 'folder', path: view.from };
    applyCovers();
    nextCards = new Map();
    renderSide();
    const list = { folder: renderFolder, search: renderSearch, history: renderHistory }[view.type]();
    // 全部是影片時用橫的卡片；只要有漫畫就都用直的，才會排得整齊。空資料夾不影響
    const kinds = new Set(list.cards.map(c => c.holds).filter(Boolean));
    $('#grid').classList.toggle('wide', kinds.size === 1 && kinds.has('v'));
    const before = kept ? [...$('#grid').children].map(c => c.nav) : [];
    $('#grid').replaceChildren(...list.cards);
    cards = nextCards;
    if (kept) { // 書庫更新後，焦點留在同一張卡片
      let same = list.cards.find(c => c.nav === kept);
      if (!same) { // 這張不見了（例如刪除）：移到後面一張，沒有就前面一張
        const at = before.indexOf(kept), left = new Map(list.cards.map(c => [c.nav, c]));
        const near = [...before.slice(at + 1), ...before.slice(0, at).reverse()].find(nav => left.has(nav));
        same = left.get(near) || list.cards[0];
        if (near && document.body.classList.contains('keyboard')) show(same);
      }
      (same?.firstChild || $('#scroll')).focus({ preventScroll: true });
    }
    const empty = !list.cards.length && list.empty;
    $('#empty').hidden = !empty;
    if (empty) {
      $('#empty').replaceChildren(el('b', { textContent: empty[0] }), empty[1] || '');
      if (empty[2]) $('#empty').append(el('br'), el('button', { className: 'primary', textContent: tr('選擇資料夾'), onclick: pick }));
    }
    $('#back').disabled = view.type === 'folder' && !view.path;
    if (!panel.hidden) renderPanel();
    organize.refresh();
    status = list.status || '';
    showStatus();
    tabs.refresh();
    fullscreen.paint();
  }

  function renderSide() {
    $('#roots').replaceChildren(...(data.settings.roots || []).map(root => el('div', {
      className: 'root' + (root === current?.root ? ' on' : ''),
    },
    el('button', { textContent: '📁 ' + rootName(root), title: root, onclick: () => { $('#menu').hidePopover(); openLibrary(root); } }),
    el('button', { textContent: '×', title: tr('從清單移除（不會刪除檔案）'), onclick: () => removeRoot(root) }))));
  }

  // 按名稱回到最上層，旁邊的 ▾ 是媒體庫選單
  function title(text) {
    $('#place').textContent = text;
    $('#crumbs').replaceChildren();
  }

  function renderFolder() {
    if (!current) {
      title(tr('媒體庫'));
      return { cards: [], empty: [tr('選擇放漫畫或影片的資料夾'), tr('程式會自動分辨漫畫和影片。只有你選擇移動或刪除時，才會更動檔案。'), true] };
    }
    // 資料夾被移走時，退回還在的那一層
    let node = find(view.path);
    while (!node?.k && view.path) {
      view.path = view.path.includes('/') ? view.path.slice(0, view.path.lastIndexOf('/')) : '';
      node = find(view.path);
    }
    title(rootName(current.root));
    const crumbs = [];
    let at = '';
    for (const part of view.path ? view.path.split('/') : []) {
      at = at ? at + '/' + part : part;
      const path = at;
      crumbs.push(el('span'), el('button', { textContent: part, title: part, onclick: () => go({ type: 'folder', path }) }));
    }
    if (crumbs.length) crumbs.at(-1).className = 'here';
    $('#crumbs').replaceChildren(...crumbs);

    if (current.missing) return { cards: [], empty: [tr('找不到這個資料夾'), `${current.root}\n${tr('如果放在外接硬碟，請接上後再切回這個視窗。')}`] };
    if (!node) return { cards: [], empty: [tr('正在建立媒體庫…'), el('div', {}, el('progress', { value: current.progress?.value || 0, max: 1 }),
      el('div', { className: 'detail', textContent: progressText() }), tr('第一次要讀過每個資料夾，之後打開就不用再等。'))] };
    return {
      cards: node.k.map(child => nodeCard(child)),
      status: tr('{0} 個項目', node.k.length),
      empty: [tr('這裡還沒有漫畫或影片'), tr('放進來就會自動出現。漫畫請把每一部或每一話的圖片放在自己的資料夾裡。\n圖片支援 JPG、PNG、WebP、GIF、BMP、AVIF，影片支援 MP4、M4V、MKV、WebM、MOV、AVI、WMV、FLV，音樂支援 MP3、M4A、FLAC、WAV、OGG、OPUS、AAC。')],
    };
  }

  const normal = text => text.normalize('NFKC').toLowerCase();
  function matcher(folders = false) {
    const words = normal(query).split(/\s+/).filter(Boolean);
    // 只選了「漫畫」或「影片」時不列資料夾，不然裡面的東西會重複出現
    const itemsOnly = !folders && !words.length && filter.size && [...filter].every(tags.isKind);
    return (name, place) => {
      if (itemsOnly && !place.comic && !place.video) return false;
      const text = normal(name);
      return words.every(w => text.includes(w)) && (!filter.size || [...filter].every(t => tags.has(place, t)));
    };
  }
  // 篩選後剩下的項目還有哪些標籤。內建的「漫畫」「影片」排在最前面
  function remainingKinds() {
    const left = new Set(filter), matches = matcher();
    if (!query && !filter.size) for (const kind of current?.tree?.holds || '') left.add(tags.kinds[kind]);
    else if (current?.tree) walk(current.tree, n => { if (left.size < filter.size + 2 && matches(n.n, placeOf(n))) tags.kindsOf(placeOf(n)).forEach(k => left.add(k)); });
    return Object.values(tags.kinds).filter(k => left.has(k));
  }
  function remainingTags() {
    if (!query && !filter.size) return tags.names();
    const matches = matcher(true), left = new Set(filter);
    for (const t of data.tags) if (matches(t.name, t) && (t.root !== current?.root || find(t.path))) t.tags.forEach(n => left.add(n));
    return tags.names().filter(n => left.has(n));
  }
  function renderSearch() {
    title([query && tr('搜尋：{0}', query), ...[...filter].map(n => '#' + (tags.isKind(n) ? tr(n) : n))].filter(Boolean).join('　') || tr('搜尋'));
    const found = [], matches = matcher();
    if (current?.tree) walk(current.tree, n => { if (matches(n.n, placeOf(n))) found.push(n); });
    // 用自己加的標籤篩選時，也列出其他媒體庫的
    const others = [...filter].some(n => !tags.isKind(n)) ? data.tags.filter(t => t.root !== current?.root && matches(t.name, t)) : [];
    const limit = 500, count = found.length + others.length;
    return {
      cards: [...found.map(n => () => nodeCard(n, true)), ...others.map(t => () => card({
        key: 't:' + tags.keyOf(t), name: t.name, sub: rootName(t.root), folder: t.comic || t.video ? null : {}, cover: { key: t.thumb, film: t.video }, badge: t.video ? durationOf(t.thumb) : '',
        open: () => openPlace(t), tagged: t,
      }))].slice(0, limit).map(make => make()),
      status: count > limit ? tr('找到 {0} 個，顯示前 {1} 個', count, limit) : tr('找到 {0} 個', count),
      empty: [tr('找不到符合的項目'), filter.size > 1 ? tr('選了多個標籤時，只會顯示同時有這些標籤的項目。') : tr('試試看只輸入名稱的一部分。')],
    };
  }

  const forget = h => el('button', {
    className: 'mark', textContent: '×', title: tr('刪除這筆紀錄'),
    onclick: () => { data.history = data.history.filter(x => x !== h); save('history'); render(); },
  });
  function renderHistory() {
    title(tr('觀看紀錄'));
    return {
      cards: data.history.map(h => card(h.video ? {
        key: historyNav(h), name: h.name, sub: tr('看到 {0}／{1}', clock(h.time), clock(h.duration)), cover: { key: h.thumb, film: true },
        badge: durationOf(h.thumb),
        open: () => openPlace(h),
        tagged: { root: h.root, path: h.path, video: true, name: h.name, thumb: h.thumb },
        corner: forget(h),
      } : {
        key: historyNav(h), name: h.name, sub: [h.chapter, tr('第 {0}／{1} 頁', h.page + 1, h.pages)].filter(Boolean).join('・'), cover: { key: h.thumb },
        open: () => openPlace({ root: h.root, path: h.path, comic: true }, h.page),
        place: { root: h.root, path: h.path, comic: true, page: h.page },
        tagged: h.series.length > 2 && h.series.endsWith('/*') ? { root: h.root, path: h.series.slice(0, -2), comic: false, name: h.name, thumb: h.thumb }
          : { root: h.root, path: h.path, comic: true, name: h.name, thumb: h.thumb },
        corner: forget(h),
      })),
      empty: [tr('還沒有觀看紀錄'), tr('看過的漫畫和影片會出現在這裡，點一下就能打開。')],
    };
  }

  // ---------- 動作 ----------
  async function pick() {
    try {
      const root = await host.call('pickFolder', { title: tr('選擇放漫畫或影片的資料夾') });
      if (root) await openLibrary(root);
    } catch (e) { toast(tr('無法開啟資料夾：') + e.message); }
  }

  async function openLibrary(root, path = '') {
    if (!await load(root)) return false;
    adopt();
    go({ type: 'folder', path });
    return true;
  }
  async function load(root) {
    if (root === current?.root) return current;
    missed = null;
    try {
      const opened = await host.call('openLibrary', { root });
      // 很小的媒體庫可能在回覆之前就掃描完了，不能漏掉那個通知，不然會一直停在 0%
      return coming = missed?.root === opened.root ? missed : opened;
    }
    catch (e) { toast(tr('無法開啟資料夾：') + e.message); return null; }
  }
  // 換成剛打開的媒體庫
  function adopt() {
    if (coming) {
      positions.set(viewKey(view), $('#scroll').scrollTop);
      current = coming;
      forward = [];
      coming = null;
      cards = new Map();
    }
    if (!current) return;
    const roots = data.settings.roots ||= [];
    if (!roots.includes(current.root)) roots.push(current.root);
    data.settings.lastRoot = current.root;
    save('settings');
  }

  async function removeRoot(root) {
    data.settings.roots = data.settings.roots.filter(r => r !== root);
    toast(tr('已從清單移除，檔案還在原本的位置'));
    if (root === current?.root) {
      await host.call('closeLibrary');
      current = null;
      delete data.settings.lastRoot;
      save('settings');
      if (data.settings.roots.length) openLibrary(data.settings.roots[0]);
      else go({ type: 'folder', path: '' });
      return;
    }
    save('settings');
    render();
  }

  async function openPlace(place, page) {
    const from = view;
    if (!place.comic && !place.video) return openLibrary(place.root, place.path);
    if (place.root !== current?.root) {
      if (!await openLibrary(place.root)) return;
      go(from);
    }
    if (place.video) await openVideo(place); else openComic(place.path, page);
  }

  // 一話的上一話、下一話：同一層裡用數字命名的漫畫
  const numbered = /^(第|vol\.?|ch\.?|chapter|#)?\s*\d+(\.\d+)?\s*(話|话|章|回|卷|集|冊|册)?(\s|$|[-_.:：(（【\[])/i;
  function chapters(path) {
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    if (!path) return null;
    const list = (find(parent)?.k || []).filter(c => c.c && c.p !== parent && numbered.test(c.n));
    const index = list.findIndex(c => c.p === path);
    if (index < 0 || list.length < 2) return null;
    return { parent, name: parent ? parent.split('/').pop() : rootName(current.root), prev: list[index - 1]?.p, next: list[index + 1]?.p };
  }

  // 整個媒體庫裡的前一部和後一部漫畫，照書庫顯示的順序，不管是不是同一系列
  function neighbours(path) {
    const list = [];
    walk({ k: current.tree?.k }, n => { if (n.c) list.push(n); });
    const index = list.findIndex(n => n.p === path);
    return index < 0 ? {} : { prev: list[index - 1], next: list[index + 1] };
  }

  let opening = 0, waitingVideo = null; // 等圖片或掃描時又做了別的事，就不要再跳出來
  const play = node => { opening++; forward = []; player.open(node, current); };
  /** options 給分頁用：從哪裡接著播、是不是暫停中 */
  async function openVideo(place, options) {
    const id = ++opening;
    forward = [];
    waitingVideo = { ...place, video: true, id };
    await ready();
    if (id !== opening) return;
    waitingVideo = null;
    const node = findVideo(place, current.tree);
    if (node) player.open(node, current, options); else toast(tr('找不到這部影片，可能已經移動或刪除'));
  }
  function findVideo({ path, thumb }, tree) {
    let node = find(path, tree);
    if (!node?.m) { node = null; walk(tree, n => { if (n.m && codeOf(n.t) === codeOf(thumb)) node = n; }); } // 在別的地方改名或移動過
    return node;
  }
  // 第一次開啟的媒體庫要等掃描完才找得到影片
  let waitingTree = [];
  const ready = () => (current.tree || current.missing ? Promise.resolve() : new Promise(r => waitingTree.push(r)));
  /** 同一個資料夾裡的影片，依畫面上的順序 */
  const siblings = path => (find(parentOf(path))?.k || []).filter(n => n.m);

  async function openComic(path, page) {
    const id = ++opening;
    forward = [];
    try {
      const comic = await prepareComic(current, path, page);
      if (id === opening) reader.open({ ...comic, series: chapters(path) });
    } catch (e) { toast(e.message); }
  }
  async function prepareComic(lib, path, page, { offset, quiet } = {}) {
    const files = await host.call('pages', { root: lib.root, path });
    if (!files.length) throw new Error(tr('這個資料夾裡已經沒有圖片'));
    const thumb = findComic(path, lib.tree)?.t, stamp = codeOf(thumb) || Date.now().toString(36);
    return reader.prepare({
      root: lib.root, path, page, offset, quiet, thumb,
      name: path ? path.split('/').pop() : rootName(lib.root),
      urls: files.map(f => covers.imageUrl(lib.id, path ? path + '/' + f : f, stamp)),
    });
  }
  function findComic(path, tree) {
    const node = find(path, tree);
    return node?.c ? node : node?.k?.find(c => c.c && c.p === path);
  }

  // 背景掃描完成，或資料夾有變動
  function update(message) {
    if (message.root === coming?.root) { coming = message; return; }
    if (message.root !== current?.root) { missed = message; return; }
    const before = current.tree && new Set();
    if (before) walk(current.tree, n => { if (n.c) before.add(n.p); if (n.m) before.add(codeOf(n.t)); });
    current = message;
    waitingTree.splice(0).forEach(r => r());
    syncThumbs();
    if (before && message.tree) {
      const added = [];
      walk(message.tree, n => { if (n.c ? !before.has(n.p) && !organize.justMoved(n.p) : n.m && !before.has(codeOf(n.t))) added.push(n.n); });
      if (added.length) notice(added.length === 1 ? tr('新增了「{0}」', added[0]) : tr('新增了 {0} 部漫畫和影片', added.length));
    }
    const top = $('#scroll').scrollTop;
    render();
    $('#scroll').scrollTop = top;
    if (viewer()) viewer().refresh();
    else if (!message.scanning) relink();
  }

  function search(text) {
    forward = [];
    query = text.trim();
    organize.stop();
    const from = view.type === 'search' ? view.from : view.type === 'folder' ? view.path : '';
    if (query || filter.size) {
      if (view.type !== 'search') positions.set(viewKey(view), $('#scroll').scrollTop);
      view = { type: 'search', from };
      render();
      $('#scroll').scrollTop = 0;
    } else if (view.type === 'search') {
      view = { type: 'folder', path: from };
      render();
      $('#scroll').scrollTop = positions.get(viewKey(view)) || 0;
    }
  }

  // 點卡片上的標籤：只看這個標籤
  function showTag(name) {
    $('#search').value = '';
    filter.clear();
    filter.add(name);
    search('');
  }
  // 標籤改名後，正在使用的篩選跟著改
  function renameFilter(from, to) { if (filter.delete(from)) filter.add(to); }

  // ---------- 媒體庫換了位置（磁碟代號變了、換電腦），把標籤和紀錄接回來 ----------
  let relinking = false;
  async function relink() {
    const root = current?.root, skipped = data.settings.keepApart ||= [];
    if (relinking || !current?.tree || $('dialog[open]')) return;
    const records = [...data.tags, ...data.history], others = [...new Set(records.map(r => r.root))].filter(r => r !== root && !skipped.includes(r + '|' + root));
    if (!others.length) return;
    relinking = true;
    try {
      for (const old of await host.call('lostRoots', { roots: others })) {
        // 大部分的路徑在這裡都找得到，才算是同一個媒體庫
        const mine = records.filter(r => r.root === old), found = mine.filter(r => find(r.path)).length;
        if (found * 2 < mine.length || !found) continue;
        if (!await organize.ask(tr('要把標籤和觀看紀錄接過來嗎？'), tr('原本的媒體庫已經找不到了：\n{0}\n\n現在的媒體庫裡有一樣的內容（{1} 筆中有 {2} 筆相符）：\n{3}', old, mine.length, found, root), tr('接過來'))) {
          skipped.push(old + '|' + root);
          save('settings');
          continue;
        }
        if (current?.root !== root) return;
        for (const r of mine) r.root = root;
        data.tags = mergeTags(data.tags);
        data.history = mergeHistory(data.history);
        for (const c of data.folderCovers) if (c.root === old) c.root = root;
        data.folderCovers = mergeCovers(data.folderCovers);
        data.settings.roots = [...new Set(data.settings.roots.map(r => (r === old ? root : r)))]; // 留在清單裡原本的位置
        for (const name of ['settings', 'history', 'folderCovers']) save(name);
        tags.changed();
        syncThumbs();
        render();
        toast(tr('已接上標籤和觀看紀錄'));
      }
    } catch (e) { toast(e.message); } finally { relinking = false; }
  }

  // ---------- 搜尋欄下方：觀看紀錄、標籤 ----------
  const panel = $('#search-panel');
  function openPanel() { if (panel.hidden) { panel.hidden = false; renderPanel(); } }
  function closePanel() { panel.hidden = true; tagSearch.value = ''; }
  const tagSearch = $('#tag-search');
  function choose(name) {
    if (!filter.delete(name)) filter.add(name);
    tagSearch.value = '';
    search($('#search').value);
    renderPanel();
  }
  const place = {
    hint: $('#search-hint'),
    redraw: () => renderPanel(),
    back: () => $('#search').focus(),
    reopen: () => { search($('#search').value); openPanel(); $('#search').focus(); },
  };
  function renderPanel() {
    if (tags.editing) return; // 正在改名，不要打斷
    const all = remainingTags(), words = normal(tagSearch.value.trim()), names = all.filter(n => normal(n).includes(words));
    const focused = document.activeElement?.dataset?.tag, kinds = remainingKinds();
    tagSearch.hidden = $('#search-hint').hidden = !tags.names().length;
    $('#search-hint').textContent = tr('長按標籤可以改名，按 × 刪除。');
    const goButton = (name, text) => {
      const button = el('button', { className: 'go', textContent: text, title: text, onclick: () => choose(name) });
      button.dataset.tag = name;
      button.setAttribute('aria-pressed', filter.has(name));
      return button;
    };
    // 內建的永遠在最前面，不能改名或刪除
    $('#search-tags').replaceChildren(...kinds.map(name => el('span', { className: 'tag pick only kind' + (filter.has(name) ? ' picked' : '') }, goButton(name, tr(name)))), ...(names.length ? names.map(name => {
      return tags.editable(name, filter.has(name), goButton(name, name), place);
    }) : [tags.names().length ? tr('找不到標籤') : tr('還沒有標籤。按名稱下方的 + 就能新增。')]));
    if (focused) [...panel.querySelectorAll('.go')].find(b => b.dataset.tag === focused)?.focus();
  }
  tagSearch.oninput = renderPanel;
  function panelKey(e) {
    if (e.target === tagSearch && e.key === 'Enter') {
      const first = $('#search-tags .tag:not(.kind) .go');
      if (!tagSearch.value.trim()) { closePanel(); focusCard(); } else if (first) choose(first.dataset.tag);
      return true;
    }
    const list = [...panel.querySelectorAll('#go-history, #tag-search, #search-tags .go')].filter(b => !b.hidden), at = list.indexOf(e.target);
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step || at < 0) return false;
    (list[at + step] || (step < 0 ? $('#search') : e.target)).focus();
    return true;
  }
  // 點標籤時游標留在搜尋欄，按 Enter 就能到結果
  panel.onmousedown = e => {
    if (e.target.matches('input')) return;
    if (tags.editing) document.activeElement.blur(); // 改名改到一半點別的地方：先儲存
    e.preventDefault();
  };
  $('#search').onfocus = () => { if (!passing) openPanel(); };
  $('#search').onclick = openPanel;
  addEventListener('pointerdown', e => { if (!$('#search-box').contains(e.target)) closePanel(); });
  // 在搜尋欄按 Esc：先清除條件，沒有條件就關閉
  function leaveSearch() {
    if (!$('#search-box').contains(document.activeElement)) return false;
    if (tagSearch.value) { tagSearch.value = ''; renderPanel(); return true; }
    const left = view.type === 'search' && thisView();
    $('#search').value = '';
    filter.clear();
    search('');
    if (left) forward.push(left);
    closePanel();
    focusCard();
    return true;
  }

  // 封面換了，標籤和紀錄跟著更新。在別的地方改名或移動過的影片，用封面代號認出來，標籤和紀錄跟著走
  function syncThumbs() {
    if (!current.tree) return;
    applyCovers();
    let byCode = null;
    for (const name of ['tags', 'history']) {
      let changed = false;
      for (const r of data[name]) {
        if (r.root !== current.root) continue;
        const node = r.comic || name === 'history' && !r.video ? findComic(r.path) : find(r.path);
        if (node) {
          if (node.t && node.t !== r.thumb) { r.thumb = node.t; changed = true; }
          if (name === 'tags' && node.k && r.holds !== node.holds) { r.holds = node.holds; changed = true; }
          continue;
        }
        if (!r.video || !r.thumb) continue;
        if (!byCode) { byCode = new Map(); walk(current.tree, n => { if (n.m) byCode.set(codeOf(n.t), byCode.has(codeOf(n.t)) ? null : n); }); }
        const found = byCode.get(codeOf(r.thumb)); // 有兩個一模一樣的檔案時不猜
        if (found) Object.assign(r, { path: found.p, name: found.n, thumb: found.t }), changed = true;
      }
      if (!changed) continue;
      if (name === 'tags') { data.tags = mergeTags(data.tags); tags.changed(); } else { data.history = mergeHistory(data.history); save('history'); }
    }
  }

  /** 剛刪除的項目先從畫面拿掉，不用等重新掃描 */
  function removed(root, paths) {
    if (root !== current?.root || !current.tree) return;
    for (const path of paths) {
      const folder = find(parentOf(path));
      if (folder?.k) folder.k = folder.k.filter(n => n.p !== path);
    }
    render();
  }

  // 進入或離開全螢幕時每行的數量會變，讓正在看的那張卡片留在畫面上原本的高度
  let kept = null; // { card, top, until, scroll }
  function hold() {
    const box = $('#scroll'), view = box.getBoundingClientRect(), place = c => c.getBoundingClientRect().top - view.top;
    // 切換後沒有捲動過，就用同一張，來回切換才會回到原本的地方
    if (kept?.card.isConnected && Math.abs(kept.scroll - box.scrollTop) < 2) { kept.until = performance.now() + 1000; return; }
    const all = [...$('#grid').children], now = document.body.classList.contains('keyboard') && active(), shows = c => place(c) + c.offsetHeight > 40 && place(c) < view.height - 40;
    const card = now && shows(now) ? now : all.find(shows);
    kept = card && box.scrollTop > 0 ? { card, top: place(card), until: performance.now() + 1000 } : null;
  }
  function stay() {
    if (!kept || performance.now() > kept.until || !kept.card.isConnected) return;
    const box = $('#scroll');
    box.scrollTop += kept.card.getBoundingClientRect().top - box.getBoundingClientRect().top - kept.top;
    kept.scroll = box.scrollTop;
  }

  /** 整個媒體庫的影片 */
  function videos() {
    const list = [];
    walk(current.tree, n => { if (n.m && n.t) list.push(n); });
    return list;
  }

  return { hold, stay, cardMenu, get menuOpen() { return menu.matches(':popover-open'); }, videos, askResolution, findResolutions, removed, goForward, find: path => find(path), renamed, neighbours, coverState, setCover, snapshot, prepare, restore, get label() { return label(); }, get root() { return current?.root; }, get inHistory() { return view.type === 'history'; }, get rootName() { return rootName(current.root); }, key, focusCard, focusTagged, cardOf, showTag, renameFilter, leaveSearch, returnFrom, returnFromVideo, progress, showStatus, siblings, get current() { return current; }, get pending() { return waitingVideo?.id === opening ? waitingVideo : null; },
    redraw: () => { drawing++; cards = new Map(); render(); }, pick, openLibrary, openComic, update, search, up, go, render, chapters };
})();
