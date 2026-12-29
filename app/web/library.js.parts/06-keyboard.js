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

