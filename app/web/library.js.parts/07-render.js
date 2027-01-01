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
      el('div', { className: 'detail', textContent: progressText() }), fresh.has(current.root) ? tr('第一次要讀過每個資料夾，之後打開就不用再等。') : '')] };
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

