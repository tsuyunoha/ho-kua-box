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

