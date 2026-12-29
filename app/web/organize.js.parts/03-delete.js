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

