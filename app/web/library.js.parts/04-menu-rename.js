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

