  // 1.5 以前的 120% 就是現在的 100%；沒選過字體的改用思源黑體
  function upgrade(s) {
    if (s.textSize) { s.zoom ||= Math.max(70, Math.round(s.textSize / 12) * 10); delete s.textSize; }
    s.font ||= defaultFont;
  }

  // 每行數量和卡片大小互不影響；視窗放不下那麼多部時，就放得下幾部排幾部
  let shownColor = '';
  // 影片卡片上要不要顯示的資料，預設都顯示
  const details = [['#set-resolution', 'showResolution', 'no-resolution'], ['#set-file-size', 'showFileSize', 'no-file-size']];
  const fitting = card => Math.max(1, Math.floor(($('#scroll').clientWidth - 40 + gap) / (card + gap)));
  function apply(quiet) {
    const s = data.settings, root = document.documentElement.style, zoom = s.zoom || 100;
    root.fontSize = zoom / 100 * 19.2 + 'px';
    // 選過的字體檔案不見時，先用預設的
    const font = s.font?.startsWith('own:') && !own.has(s.font.slice(4)) ? defaultFont : s.font || defaultFont;
    if (font === 'system') root.removeProperty('--font');
    else root.setProperty('--font', `"${font.startsWith('own:') ? familyOf(font.slice(4)) : font}"`);
    document.documentElement.dataset.theme = themes.some(([id]) => id === s.theme) ? s.theme : 'night';
    const color = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    if (color !== shownColor) { // 視窗標題列和下次啟動時的底色
      shownColor = s.background = color;
      if (!quiet) save('settings', 200); // 從其他視窗來的設定已經存過了
      host.call('background', { color }).catch(() => {});
    }
    showOwn();
    for (const b of $('#themes').children) b.classList.toggle('picked', b.dataset.theme === document.documentElement.dataset.theme);
    for (const b of $('#own-fonts').children) b.classList.toggle('picked', b.dataset.font === font);
    $('#set-size').value = zoom;
    $('#set-size-value').textContent = zoom + '%';
    for (const { id, css, size, ...names } of shapes) {
      const card = Math.min(s[names.card] || size, size * 1.6), columns = s[names.columns], most = fitting(card);
      root.setProperty(`--${css}card`, card + 'px');
      root.setProperty(`--${css}grid`, columns ? columns * (card + gap) - gap + 'px' : 'none');
      $(`#set-${id}columns`).max = most;
      $(`#set-${id}columns`).value = $(`#set-${id}columns-value`).textContent = Math.min(columns || most, most);
      $(`#${id}columns-auto`).classList.toggle('picked', !columns);
      $(`#set-${id}card`).value = card;
      $(`#set-${id}card-value`).textContent = Math.round(card / size * 100) + '%';
      $(`#${id}card-auto`).classList.toggle('picked', !s[names.card]);
    }
    for (const [id, name, hide] of details) {
      $(id).checked = s[name] !== false;
      document.body.classList.toggle(hide, s[name] === false);
    }
    document.body.classList.toggle('no-list-resolution', s.listResolution === false);
    $('#v-list-resolution').setAttribute('aria-pressed', s.listResolution !== false);
    shelf.apply();
    for (const b of $('#languages').children) b.classList.toggle('picked', b.dataset.lang === lang.current);
    for (const b of $('#fonts').children) b.classList.toggle('picked', b.dataset.font === font);
  }
  // 其他視窗改了設定
  let shownCards;
  const cardSizes = () => JSON.stringify(shapes.map(s => data.settings[s.card]));
  function reload() {
    const language = lang.choose(data.settings), before = lang.current;
    if (language !== before) lang.set(language);
    apply(true);
    if (language !== before || cardSizes() !== shownCards) library.redraw();
    shownCards = cardSizes();
  }
  function change(values) {
    Object.assign(data.settings, values);
    save('settings', 200);
    apply();
  }

  $('#fonts').append(...fonts.map(([id, name]) => {
    const button = el('button', { title: name, onclick: () => change({ font: id }) });
    button.dataset.font = id;
    if (id !== 'system') button.innerHTML = `<svg viewBox="0 0 ${name.length * 1000} 1000" aria-label="${name}"><use href="fonts/names.svg#${id}"/></svg>`;
    else button.textContent = name;
    return button;
  }));
  $('#set-size').oninput = e => change({ zoom: Number(e.target.value) });
  for (const { id, card, columns } of shapes) {
    $(`#set-${id}columns`).oninput = e => change({ [columns]: Number(e.target.value) });
    $(`#${id}columns-auto`).onclick = () => change({ [columns]: 0 });
    $(`#set-${id}card`).oninput = e => change({ [card]: Number(e.target.value) });
    $(`#set-${id}card`).onchange = () => library.redraw(); // 封面變大時換成清楚的原圖
    $(`#${id}card-auto`).onclick = () => { change({ [card]: 0 }); library.redraw(); };
  }
  for (const [id, name] of details) $(id).onchange = e => change({ [name]: e.target.checked });
  $('#v-list-resolution').onclick = () => change({ listResolution: data.settings.listResolution === false });
  $('#set-reset').onclick = () => { change({ zoom: 100, font: defaultFont, columns: 0, card: 0, videoColumns: 0, videoCard: 0, shelfWidth: 0, shelfColumns: 0, shelfCard: 0, showResolution: true, showFileSize: true, listResolution: true, theme: 'night' }); library.redraw(); };
  addEventListener('resize', () => { apply(); library.stay(); });

