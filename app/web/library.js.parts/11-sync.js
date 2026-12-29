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
