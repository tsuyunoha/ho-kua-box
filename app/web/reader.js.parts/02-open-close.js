  // ---------- 開啟、關閉 ----------
  // 先決定從哪一頁開始，把那一頁讀好，打開時才不會閃過空白。圖片很慢時最多等 0.8 秒
  async function prepare(next) {
    const last = next.urls.length - 1, record = data.history.find(h => !h.video && h.root === next.root && h.path === next.path);
    const resumed = resuming() && next.page === undefined && record?.page > 0 && record.page < last;
    const start = resumed ? record.page : Math.max(0, Math.min(next.page ?? 0, last)), ready = {};
    const wanted = mode() === 'vertical' ? [start - 1, start, start + 1] : [start];
    const loading = wanted.filter(i => i >= 0 && i <= last).map(async i => {
      const img = image(i);
      img.src = next.urls[i];
      try { await img.decode(); } catch { return; }
      img.classList.add('ready');
      ready[i] = img;
    });
    await Promise.race([Promise.all(loading), new Promise(done => setTimeout(done, 800))]);
    return { ...next, page: start, resumed, ready: { ...ready } };
  }

  function open(next) {
    flush();
    if (panel.matches(':popover-open')) panel.hidePopover();
    comic = next;
    page = next.page;
    if (next.resumed) toast(tr('從上次的第 {0} 頁繼續', page + 1));

    offset = next.offset || 0;
    box.hidden = false;
    $('#r-page').replaceChildren(...comic.urls.map((_, i) => el('option', { value: i, textContent: `${i + 1} / ${comic.urls.length}` })));
    showSeries();
    layout();
    comic.ready = {};
    shelf.follow(comic);
    tabs.refresh();
    inTop = false;
    hideTools(true); // 打開時直接看到漫畫，上方列要用滑鼠或 ↑ 叫出來
  }

  function showSeries() {
    $('#r-title b').textContent = comic.series ? comic.series.name : comic.name;
    $('#r-title span').textContent = comic.series ? comic.name : '';
    comic.near = library.neighbours(comic.path);
    for (const [button, target] of [[$('#r-prev'), comic.near.prev], [$('#r-next'), comic.near.next]]) {
      button.disabled = !target;
      button.title = target?.n || '';
    }
  }

  // 看到一半時書庫有變動，例如放進了新的一話
  function refresh() {
    comic.series = library.chapters(comic.path);
    showSeries();
    shelf.follow(comic);
    if (mode() === 'vertical') $('.end', pages)?.replaceWith(endButtons());
    if (!prompt.hidden) finish(Number(prompt.dataset.step));
  }

  function close() {
    const closed = comic, at = place();
    leave();
    library.returnFrom(closed, at);
  }
  // 收起閱讀畫面。切換分頁時，全螢幕維持不變
  function leave(keepFullscreen) {
    if (!comic) return;
    if (fullscreen.from === 'viewer' && !keepFullscreen) fullscreen.set(false);
    if (panel.matches(':popover-open')) panel.hidePopover();
    flush();
    shelf.close();
    comic = null;
    images = [];
    pages.replaceChildren();
    box.hidden = true;
    prompt.hidden = true;
  }

  // ---------- 閱讀紀錄 ----------
  let pending = false;
  function record() {
    const series = comic.series ? comic.series.parent + '/*' : comic.path;
    data.history = data.history.filter(h => h.video || !(h.root === comic.root && (h.series === series || h.path === comic.path)));
    data.history.unshift({
      root: comic.root, series, path: comic.path, page, pages: comic.urls.length, thumb: comic.thumb,
      name: comic.series ? comic.series.name : comic.name, chapter: comic.series ? comic.name : '', at: Date.now(),
    });
    data.history.length = Math.min(data.history.length, historyLimit);
    pending = true;
    save('history', 400);
  }
  function flush() { if (pending) { pending = false; save('history'); } }

