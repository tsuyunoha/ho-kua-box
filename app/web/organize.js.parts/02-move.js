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

