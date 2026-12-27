'use strict';
// 選取多個項目，移動或刪除
const organize = (() => {
  const grid = $('#grid'), bar = $('#actions');
  let on = false, busy = false;
  let picked = new Set();  // 相對路徑
  let last = null;         // Shift 連續選取的起點
  let range = null;        // Shift＋方向鍵的選取：從哪一張開始、到哪一張、之前已經選的
  let doomed = [];         // 正在詢問要不要刪除的路徑，用深紅色標示
  let moved = [];          // 剛移動過去的路徑，避免顯示成「新增了漫畫」

  const cards = () => [...grid.children].filter(c => c.item && canPick(c.item));
  // 資料夾裡同時有圖片和子資料夾時，那些圖片會列成一張卡片，但它不是獨立的資料夾
  const canPick = item => !!item.p && !(item.c && library.find(item.p)?.k);

  function start(card) {
    if (busy) return;
    on = true;
    if (card) toggle(card);
    refresh();
  }
  // 長按封面開始選取
  let pressed = false;
  function press(card, e) {
    pressed = false;
    if (!on && !busy) longPress(e, () => { pressed = true; start(card); });
  }

  function stop() { on = false; picked.clear(); last = range = null; refresh(); }

  function pickable(card) {
    if (canPick(card.item)) return true;
    toast(tr('這些圖片和子資料夾放在一起，請到上一層移動整個資料夾'));
    return false;
  }
  function toggle(card) {
    range = null;
    if (!pickable(card)) return;
    const path = card.item.p;
    if (picked.has(path)) picked.delete(path); else picked.add(path);
    last = path;
  }

  // 回傳 true 表示這次點擊是選取，不要打開
  function click(card, e) {
    if (pressed) { pressed = false; return true; } // 長按放開時的那一下不算點擊
    if (busy) return true;
    if (!on && !e.ctrlKey && !e.shiftKey) return false;
    on = true;
    range = null;
    const list = cards(), from = list.findIndex(c => c.item.p === last), to = list.indexOf(card);
    if (e.shiftKey && from >= 0 && to >= 0) {
      for (const c of list.slice(Math.min(from, to), Math.max(from, to) + 1)) picked.add(c.item.p);
    } else toggle(card);
    refresh();
    return true;
  }

  // 空白鍵：選取或取消目前這張。
  function pick(card) {
    if (busy || !card.item) return;
    if (!on) return start(card);
    toggle(card);
    refresh();
  }

  // Shift＋方向鍵：選取從起點到 to 的每一張，往回走就縮小。之前選的會留著
  function extend(from, to) {
    if (busy || !from.item || !to.item) return;
    const all = [...grid.children];
    let start = range ? all.findIndex(c => c.item?.p === range.from) : -1;
    if (start < 0 || range.to !== from.item.p) {
      range = { from: from.item.p, before: new Set(picked) };
      start = all.indexOf(from);
    }
    const end = all.indexOf(to), between = all.slice(Math.min(start, end), Math.max(start, end) + 1).filter(c => c.item && canPick(c.item));
    range.to = to.item.p;
    last = range.from;
    picked = new Set([...range.before, ...between.map(c => c.item.p)]);
    on = true;
    refresh();
  }

  function paint(card) {
    const path = card.item && canPick(card.item) ? card.item.p : null;
    card.classList.toggle('picked', path !== null && picked.has(path));
    card.classList.toggle('doomed', path !== null && doomed.some(p => inside(path, p)));
  }

  function refresh() {
    if (on) {
      const shown = new Set(cards().map(c => c.item.p));
      picked = new Set([...picked].filter(p => shown.has(p)));
      if (!picked.size && !busy) { on = false; last = range = null; } // 一個都沒選就結束選取
    }
    document.body.classList.toggle('selecting', on);
    [...grid.children].forEach(paint);
    bar.hidden = !on;
    $('#search-box').hidden = on; // 選取時，按鈕顯示在搜尋欄的位置
    $('#selected-count').textContent = busy ? tr('處理中，請稍候…') : tr('已選 {0} 個', picked.size);
    $('#move').disabled = $('#delete').disabled = $('#tag-add').disabled = $('#tag-remove').disabled = busy || !picked.size;
    $('#select-done').disabled = busy;
    // 只選一個時，可以把它設為目前這個資料夾的封面
    const cover = on && picked.size === 1 ? library.coverState([...picked][0]) : '';
    $('#set-cover').hidden = !cover;
    $('#set-cover').disabled = busy;
    $('#set-cover').textContent = cover === 'reset' ? tr('恢復預設封面') : tr('設為資料夾封面');
  }

  function all() {
    range = null;
    const list = cards();
    const every = list.every(c => picked.has(c.item.p));
    picked = new Set(every ? [] : list.map(c => c.item.p));
    refresh();
  }

  const fileOf = path => path.split('/').pop(); // 影片包含副檔名
  const parentOf = path => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
  const inside = (path, folder) => path === folder || path.startsWith(folder + '/');
  // 搜尋時可能同時選到資料夾和它裡面的東西，只處理外層
  const chosen = () => [...picked].filter(p => ![...picked].some(q => q !== p && inside(p, q)));
  const describe = paths => (paths.length === 1 ? tr('「{0}」', nameOf(paths[0])) : tr(' {0} 個項目', paths.length));

  // ---------- 移動 ----------
  let folders = [], target = null, moving = [], destRoot = null;
  let here = ''; // 要移動的項目現在所在的資料夾
  const unfolded = new Set();

  async function openMove(paths = chosen()) {
    if (busy || !paths.length) return;
    moving = paths;
    destRoot = library.root;
    try { folders = await host.call('folders', { root: destRoot }); }
    catch (e) { toast(e.message); return; }
    target = null;
    here = parentOf(moving[0]);
    unfolded.clear();
    for (const f of [here, ...above(here)]) unfolded.add(f); // 打開時就看得到目前的資料夾
    $('#move-dialog h3').textContent = tr('把{0}移動到哪裡？', describe(moving));
    $('#move-filter').value = $('#new-name').value = '';
    listFolders();
    $('#move-dialog').showModal();
    // 從目前的資料夾開始選；直接打字就是找資料夾
    const row = rowOf(here);
    if (!row) { $('#move-filter').focus(); return; }
    row.scrollIntoView({ block: 'center' });
    focusKey(row.querySelector('.go'));
  }

  const blocked = folder => moving.some(p => inside(folder, p)) || moving.every(p => parentOf(p) === folder);

  // 收合的資料夾只顯示名稱。不在清單裡的上層（例如漫畫的資料夾）當成展開的
  const above = folder => { const list = []; for (let p = folder; p; ) list.push(p = parentOf(p)); return list; };
  const hasChildren = folder => folders.some(f => f !== folder && (!folder || inside(f, folder)));
  function unfold(folder, on = !unfolded.has(folder)) {
    if (on) unfolded.add(folder); else unfolded.delete(folder);
    listFolders();
  }

  function listFolders() {
    const words = $('#move-filter').value.normalize('NFKC').toLowerCase().trim(), list = $('#move-list');
    const known = new Set(folders), kept = list.contains(document.activeElement) && document.activeElement.closest('.place')?.path;
    const shown = ['', ...folders].filter(f => (words ? (f || library.rootName).normalize('NFKC').toLowerCase().includes(words)
      : above(f).every(p => unfolded.has(p) || p && !known.has(p))));
    list.replaceChildren(...shown.map(f => {
      const no = blocked(f), foldable = !words && hasChildren(f), name = !f ? tr('{0}（最上層）', library.rootName) : words ? f : nameOf(f); // 篩選時顯示完整路徑
      const button = el('button', {
        type: 'button', title: f || destRoot, className: f === target ? 'go picked' : 'go', textContent: name,
        // 不能選的，點了就展開或收合
        onclick: () => { if (!no) { target = f; listFolders(); } else if (foldable) unfold(f); },
      });
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', f === target);
      button.setAttribute('aria-disabled', no);
      const row = el('div', { className: 'place' }, button);
      if (!words) {
        const fold = el('button', { type: 'button', className: 'fold', tabIndex: -1, onclick: () => unfold(f) });
        fold.title = fold.ariaLabel = unfolded.has(f) ? tr('收合') : tr('展開');
        fold.ariaExpanded = unfolded.has(f);
        fold.style.visibility = foldable ? '' : 'hidden';
        row.prepend(fold);
        row.style.paddingLeft = (f ? f.split('/').length * 20 : 0) + 'px';
      }
      if (f === here) row.append(el('small', { textContent: tr('目前位置') }));
      row.path = f;
      return row;
    }));
    if (kept !== false && kept !== undefined) rowOf(kept)?.querySelector('.go').focus({ preventScroll: true });
    $('#move-ok').disabled = target === null;
    $('#move-note').textContent = target === null ? tr('點選一個資料夾。新增的資料夾會放在選到的資料夾裡，沒選就放在目前的資料夾。')
      : tr('目的地：{0}', target ? library.rootName + '/' + target : tr('{0}（最上層）', library.rootName));
  }
  const rowOf = folder => [...$('#move-list').children].find(r => r.path === folder);

  // 上下移動，右是展開，左是收合或回到上一層；在選好的資料夾上再按一次 Enter 就移動
  function folderKey(e) {
    if ((e.key.length === 1 && e.key !== ' ' || e.key === 'Process') && !e.ctrlKey && !e.altKey && e.target.closest('.place')) { $('#move-filter').focus(); return; }
    if (!/^Arrow|^Enter$/.test(e.key) || e.isComposing || e.ctrlKey || e.altKey) return;
    const rows = [...$('#move-list').children], row = document.activeElement.closest('.place'), focus = r => { focusKey(r?.querySelector('.go')); r?.scrollIntoView({ block: 'nearest' }); };
    if (!row) {
      if (e.target.id !== 'move-filter' || e.key !== 'ArrowDown') return;
      e.preventDefault();
      focus($('#move-filter').value ? rows[0] : rowOf(target ?? here) || rows[0]);
      return;
    }
    if (e.key === 'Enter') { if (row.path === target) { e.preventDefault(); confirmMove(); } return; }
    e.preventDefault();
    const at = rows.indexOf(row), folds = !$('#move-filter').value && hasChildren(row.path), open = unfolded.has(row.path);
    if (e.key === 'ArrowDown') focus(rows[at + 1]);
    else if (e.key === 'ArrowUp') { if (at) focus(rows[at - 1]); else $('#move-filter').focus(); }
    else if (e.key === 'ArrowRight') { if (folds && !open) unfold(row.path, true); else if (folds) focus(rows[at + 1]); }
    else if (folds && open) unfold(row.path, false);
    else if (row.path) focus(rowOf(parentOf(row.path)));
  }

  async function createFolder() {
    try {
      const parent = target ?? here;
      const path = await host.call('createFolder', { root: destRoot, parent, name: $('#new-name').value });
      // 插在上層資料夾的後面，維持上下層的順序
      folders.splice(parent ? folders.indexOf(parent) + 1 : 0, 0, path);
      target = path;
      for (const f of above(path)) unfolded.add(f);
      $('#new-name').value = $('#move-filter').value = '';
      listFolders();
      $('#move-list .picked')?.scrollIntoView({ block: 'nearest' });
    } catch (e) { $('#move-note').textContent = tr('無法新增資料夾：') + e.message; }
  }

  function confirmMove() {
    if (target === null || blocked(target)) return;
    $('#move-dialog').close();
    const dest = target;
    move(moving.map(path => ({ path, dest })), dest ? nameOf(dest) : library.rootName);
  }

  async function move(items, destName, undoing = false) {
    const root = library.root;
    const targets = items.map(i => (i.dest ? i.dest + '/' : '') + fileOf(i.path));
    moved = targets;
    const result = await run('move', { root, items });
    setTimeout(() => { if (moved === targets) moved = []; }, 10000);
    if (!result) return;
    for (const { from, to } of result.done) relocate(root, from, to);
    if (result.done.length) {
      const back = result.done.map(({ from, to }) => ({ path: to, dest: parentOf(from) }));
      const text = undoing ? tr('已復原') : tr('{0}已移動到「{1}」', describe(result.done.map(d => d.from)), destName).trim();
      if (undoing) toast(text);
      else toast(text, tr('復原'), () => { if (library.root === root) move(back, '', true); else toast(tr('請先切回原本的媒體庫再移動')); });
    }
    report(result.failed, '{0} 個項目沒有移動');
  }

  async function rename(item, name) {
    const root = library.root, to = (parentOf(item.p) ? parentOf(item.p) + '/' : '') + name, targets = [to];
    moved = targets;
    const result = await run('rename', { root, path: item.p, name });
    setTimeout(() => { if (moved === targets) moved = []; }, 10000);
    if (!result) return;
    for (const { from, to } of result.done) {
      if (library.root === root) library.renamed(from, to);
      relocate(root, from, to);
    }
    if (result.failed.length) toast(trError(result.failed[0].reason));
  }

  // 標籤和觀看紀錄跟著搬
  function relocate(root, from, to) {
    const fix = path => (inside(path, from) ? to + path.slice(from.length) : path);
    const renamed = parentOf(from) === parentOf(to);
    tabs.relocate(root, from, to);
    for (const t of data.tags) {
      if (t.root !== root) continue;
      t.path = fix(t.path);
      if (t.path === to) t.name = nameOf(to);
    }
    // 封面記的是名稱：在原地改名就跟著改；搬走後找不到，自然變回預設
    for (const c of data.folderCovers) {
      if (c.root !== root) continue;
      if (renamed && c.path === parentOf(from) && c.name === fileOf(from)) c.name = fileOf(to);
      c.path = fix(c.path);
    }
    for (const h of data.history) {
      if (h.root !== root || !inside(h.path, from)) continue;
      h.path = fix(h.path);
      if (h.video) { if (h.path === to) h.name = nameOf(to); continue; }
      // 只搬走其中一話時，它就不再屬於原本的系列
      if (inside(h.series, from)) h.series = fix(h.series);
      else if (!renamed) h.series = h.path;
      if (h.path === to && h.chapter) h.chapter = nameOf(to);
      if (h.series === to + '/*' || h.series === to) h.name = nameOf(to);
    }
    tags.changed();
    save('history');
    save('folderCovers');
    library.render();
  }

  // ---------- 刪除 ----------
  /** @param paths 沒有指定就是選取的項目 */
  async function remove(paths = chosen()) {
    const root = library.root;
    if (busy || !paths.length) return;
    const names = paths.slice(0, 8).map(p => '・' + nameOf(p)).join('\n') + (paths.length > 8 ? '\n' + tr('…還有 {0} 個', paths.length - 8) : '');
    doomed = paths;
    refresh();
    const marked = [...grid.children].filter(c => c.classList.contains('doomed'));
    if (!marked.some(onScreen)) marked[0]?.scrollIntoView({ block: 'center' });
    const yes = await ask(tr('要刪除{0}嗎？', describe(paths)), `${names}\n\n${tr(paths.some(p => !library.find(p)?.m) ? '會丟到資源回收筒，需要時可以從那裡還原。資料夾裡的所有檔案也會一起刪除。' : '會丟到資源回收筒，需要時可以從那裡還原。')}`, tr('刪除'), true, true, marked);
    doomed = [];
    refresh();
    const gone = yes && await erase(root, paths);
    if (gone) library.removed(root, gone);
  }
  function onScreen(card) {
    const r = card.firstChild.getBoundingClientRect(), view = $('#scroll').getBoundingClientRect();
    return r.bottom > view.top + 40 && r.top < view.bottom - 40;
  }

  // 丟到資源回收筒，標籤和紀錄也一起清掉。回傳刪掉的路徑，一個都沒刪掉是 null
  async function erase(root, paths) {
    const result = await run('delete', { root, paths });
    if (!result) return null;
    for (const { from } of result.done) {
      const gone = r => r.root === root && inside(r.path, from);
      data.tags = data.tags.filter(t => !gone(t));
      data.history = data.history.filter(h => !gone(h));
      data.folderCovers = data.folderCovers.filter(c => !gone(c));
    }
    if (result.done.length) {
      tags.changed();
      save('history');
      save('folderCovers');
      toast(tr('已刪除{0}', describe(result.done.map(d => d.from))));
    }
    report(result.failed, '{0} 個項目沒有刪除');
    return result.done.length ? result.done.map(d => d.from) : null;
  }

  // ---------- 共用 ----------
  async function run(method, args) {
    if (busy) return null;
    busy = true;
    refresh();
    player.forget();
    covers.pause(true); // 先放開正在讀的檔案，才搬得動
    try {
      const result = await host.call(method, args);
      busy = false;
      stop();
      return result;
    } catch (e) {
      busy = false;
      refresh();
      toast(e.message);
      return null;
    } finally { covers.pause(false); }
  }

  function report(failed, title) {
    if (failed.length) ask(tr(title, failed.length), failed.map(f => `・${nameOf(f.path)}：${trError(f.reason)}`).join('\n'));
  }

  /** @param clear 不要遮暗後面 @param marked 儘量不要擋住這些卡片 */
  function ask(title, text, label, danger = false, clear = false, marked = []) {
    const dialog = $('#ask-dialog'), [cancel, ok] = dialog.querySelectorAll('button');
    $('h3', dialog).textContent = title;
    $('p', dialog).textContent = text;
    cancel.textContent = label ? tr('取消') : tr('知道了');
    ok.hidden = !label;
    ok.textContent = label || '';
    ok.classList.toggle('danger', danger);
    dialog.classList.toggle('clear', clear);
    dialog.returnValue = '';
    dialog.style.margin = '';
    dialog.showModal();
    if (marked.length) keepClear(dialog, marked.filter(onScreen));
    (label ? ok : cancel).focus(); // Enter 是確定，Esc 是取消
    return new Promise(resolve => { dialog.onclose = () => resolve(dialog.returnValue === 'ok'); });
  }

  // 視窗原本在正中間；會擋住要刪除的卡片時，移到擋住最少的地方
  function keepClear(dialog, marked) {
    const boxes = marked.map(c => c.firstChild.getBoundingClientRect()), edge = '24px';
    const covered = margin => {
      dialog.style.margin = margin;
      const d = dialog.getBoundingClientRect(), shared = (a, b, c, e) => Math.max(0, Math.min(a, c) - Math.max(b, e));
      return boxes.reduce((sum, r) => sum + shared(d.right, d.left, r.right, r.left) * shared(d.bottom, d.top, r.bottom, r.top), 0);
    };
    const places = ['auto', `auto auto ${edge}`, `${edge} auto auto`, `auto ${edge} auto auto`, `auto auto auto ${edge}`,
      `auto ${edge} ${edge} auto`, `auto auto ${edge} ${edge}`, `${edge} ${edge} auto auto`, `${edge} auto auto ${edge}`];
    const areas = places.map(covered);
    dialog.style.margin = places[areas.indexOf(Math.min(...areas))];
  }

  function key(e) {
    if (e.target.matches?.('input')) return false;
    if (e.ctrlKey && e.key === 'a' && cards().length) { if (!busy) { on = true; all(); } return true; }
    // Delete 是刪除，M 是移動。中文輸入法時要看按鍵的位置
    const act = e.ctrlKey || e.altKey || e.shiftKey ? null : e.key === 'Delete' ? remove : e.code === 'KeyM' ? openMove : null;
    if (!on) {
      // 沒有選取時，是目前這一張
      const card = act && e.target.matches?.('.card > .open') && e.target.parentNode;
      if (!card || !card.item) return false;
      if (!e.repeat && pickable(card)) act([card.item.p]);
      return true;
    }
    if (e.key === 'Escape') { if (!busy) stop(); return true; }
    if (act) { if (!e.repeat) act(); return true; }
    return false;
  }

  $('#select-done').onclick = stop;
  $('#set-cover').onclick = () => { const [path] = picked; stop(); library.setCover(path); };
  $('#move').onclick = () => openMove();
  for (const kind of ['add', 'remove']) {
    const button = $('#tag-' + kind);
    let wasOpen = false; // 選單開著時再按一次是關閉
    button.onpointerdown = () => { wasOpen = button.classList.contains('on') && $('#tag-menu').matches(':popover-open'); };
    button.onclick = () => {
      if (wasOpen) { wasOpen = false; return; }
      tags.openMenu(button, cards().filter(c => picked.has(c.item.p)).map(c => c.tagged), kind);
      button.classList.add('on');
    };
    $('#tag-menu').addEventListener('toggle', e => { if (e.newState === 'closed') button.classList.remove('on'); });
  }
  $('#delete').onclick = () => remove();
  $('#move-filter').oninput = listFolders;
  $('#new-folder').onclick = createFolder;
  $('#move-ok').onclick = confirmMove;
  $('#move-dialog').addEventListener('keydown', folderKey);
  $('#move-dialog form').onkeydown = e => {
    if (e.key !== 'Enter' || e.isComposing || !e.target.matches('input')) return;
    e.preventDefault(); // 在輸入框按 Enter 不要關掉視窗
    if (e.target.id === 'new-name') createFolder();
  };

  return { pick, extend, stop, ask, erase, rename, canPick, press, click, paint, refresh, key, justMoved: path => moved.some(m => inside(path, m)) };
})();
