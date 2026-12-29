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
