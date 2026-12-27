'use strict';
// 設定、媒體庫選單、快捷鍵說明
const settings = (() => {
  // 名稱用 fonts/names.svg 畫出來，不用為了選單載入每個字型檔
  const fonts = [['noto-sans-tc', '思源黑體'], ['noto-serif-tc', '思源宋體'], ['chocolate-classical-sans', '朱古力黑體'],
    ['cactus-classical-serif', '仙人掌明體'], ['chiron-goround-tc', '昭源環方'], ['huninn', '粉圓體'], ['lxgw-wenkai-tc', '霞鶩文楷'], ['iansui', '芫荽'], ['system', '系統字型']];
  const defaultFont = 'noto-sans-tc', gap = 16;
  // 漫畫和影片的卡片形狀不同，大小和每行數量分開設定
  const shapes = [
    // 滑桿是 40% 到 160%，100% 在正中間
    { id: '', css: '', card: 'card', columns: 'columns', size: 250 },
    { id: 'video-', css: 'video-', card: 'videoCard', columns: 'videoColumns', size: 300 },
  ];
  const keys = [
    // 大家都知道的按鍵寫在一起，細節不用列
    ['基本', [
      [['↑', '↓', '←', '→'], '選擇、翻頁、快轉、音量'], [['Enter'], '打開；觀看時切換全螢幕'], [['空白鍵'], '選取；影片：播放、暫停'],
      [['Delete'], '刪除'], [['Esc'], '返回'],
      [['Alt', '←', '→'], '上一層、下一層'],
    ]],
    ['觀看時', [
      [['Ctrl', '←', '→'], '上一話、下一話（影片是上一部、下一部）'], [['M'], '漫畫：切換直式和單頁；影片：靜音'], [['C'], '用這個畫面當封面'],
      [['Tab'], '打開清單，換其他漫畫或影片'], [['`', '1～9'], '跳到影片的 0%～90%'],
    ]],
    ['書庫', [
      [['Shift', '↑', '↓', '←', '→'], '一次選取多個'], [['M'], '移動到…'],
      [['Ctrl', 'F'], '搜尋'], [['F2'], '重新命名'], [['F11'], '全螢幕'], [['Ctrl', '1～9'], '切換分頁'],
    ]],
    ['滑鼠', [
      [['長按封面'], '開始選取'], [['右鍵點封面'], '在檔案總管中顯示、新增資料夾'], [['滾輪鍵點封面'], '在新分頁打開'],
      [['往外拖分頁'], '變成獨立的視窗'], [['長按標籤'], '改名（在 + 的選單裡）'],
    ]],
  ];

  // ---------- 主題 ----------
  // 顏色寫在 style.css 的 [data-theme]，按鈕直接用那個主題的顏色顯示
  const themes = [['night', '松影'], ['sea', '深海'], ['paper', '米紙'], ['celadon', '青瓷']];
  $('#themes').append(...themes.map(([id]) => {
    const button = el('button', { onclick: () => change({ theme: id }) }, el('i'), el('span'));
    button.dataset.theme = id;
    return button;
  }));

  // ---------- 匯入的字體 ----------
  const own = new Map(); // 檔名 → FontFace
  const familyOf = file => 'own-' + encodeURIComponent(file);
  function addOwn(file) {
    const face = new FontFace(familyOf(file), `url("${covers.base}font/${encodeURIComponent(file)}")`);
    document.fonts.add(face); // 用到時才會載入
    own.set(file, face);
    return face;
  }
  // 程式裡現在有哪些匯入的字體
  function setOwn(files) {
    for (const file of [...own.keys()]) if (!files.includes(file)) dropOwn(file);
    for (const file of files) if (!own.has(file)) addOwn(file);
    if (shownColor) apply();
  }
  function dropOwn(file) { document.fonts.delete(own.get(file)); own.delete(file); }
  function showOwn() {
    $('#own-fonts').replaceChildren(...[...own.keys()].map(file => {
      const name = file.replace(/\.[^.]+$/, ''), id = 'own:' + file;
      const pick = el('button', { textContent: name, title: name, onclick: () => change({ font: id }) });
      pick.style.fontFamily = `"${familyOf(file)}"`;
      const box = el('div', {}, pick, el('button', { textContent: '×', title: tr('移除字體「{0}」', name), onclick: () => removeOwn(file, name) }));
      box.dataset.font = id;
      return box;
    }));
  }
  async function removeOwn(file, name) {
    if (!await organize.ask(tr('要移除字體「{0}」嗎？', name), tr('只會移除匯入到這個程式裡的那一份，原本的檔案不受影響。'), tr('移除'))) return;
    try { await host.call('removeFont', { file }); } catch (e) { return toast(e.message); }
    dropOwn(file);
    if (data.settings.font === 'own:' + file) change({ font: defaultFont }); else apply();
  }
  $('#import-font').onclick = async () => {
    try {
      const file = await host.call('importFont', { title: tr('匯入字體') });
      if (!file) return;
      try { await addOwn(file).load(); } catch {
        dropOwn(file);
        await host.call('removeFont', { file });
        throw new Error(tr('這個檔案不是可以使用的字體'));
      }
      change({ font: 'own:' + file });
      toast(tr('已匯入字體'));
    } catch (e) { toast(tr('無法匯入：') + e.message); }
  };

  // ---------- 語言 ----------
  $('#languages').append(...lang.list.map(({ id, name }) => {
    const button = el('button', { lang: id, onclick: () => {
      change({ language: id });
      lang.set(id);
      library.redraw();
    } }, el('img', { src: `flags/${id}.svg`, alt: '' }), name);
    button.dataset.lang = id;
    return button;
  }));
  // 固定的文字由 lang.js 更換，這裡更換由程式產生的
  lang.onchange = () => {
    themes.forEach(([, name], i) => { $('#themes').children[i].lastChild.textContent = tr(name); });
    $('#version').textContent = tr('版本 {0}', version);
    $('#fonts').lastChild.textContent = $('#fonts').lastChild.title = tr('系統字型');
    tip.replaceChildren(...tables());
    $('.groups', dialog).replaceChildren(...tables());
    player.relabel();
    apply();
  };

  // ---------- 備份 ----------
  $('#export').onclick = async () => {
    try {
      for (const name of ['settings', 'tags', 'history', 'durations', 'resolutions', 'folderCovers']) await host.call('save', { name, data: data[name] });
      if (await host.call('exportBackup', { title: tr('匯出備份') })) toast(tr('備份已存好'));
    } catch (e) { toast(tr('無法匯出：') + e.message); }
  };
  $('#import').onclick = async () => {
    try {
      const saved = await host.call('importBackup', { title: tr('匯入備份') });
      if (saved) await merge(saved);
    } catch (e) { toast(tr('無法匯入：') + e.message); }
  };
  $('#open-data').onclick = () => host.call('openUserData').catch(e => toast(e.message));

  // ---------- 更新 ----------
  $('#update').onclick = async () => {
    const button = $('#update');
    button.disabled = true;
    try {
      const found = await host.call('checkUpdate');
      if (!found) return toast(tr('已經是最新版'));
      if (!await organize.ask(tr('有新版 {0}', found), tr('現在是 {0}。更新後會自動重新打開，標籤、紀錄和設定都會保留。', version), tr('更新'))) return;
      toast(tr('正在下載新版… {0}%', 0));
      await host.call('installUpdate');
    } catch (e) { toast(tr('無法更新：') + e.message); } finally { button.disabled = false; }
  };
  host.on('update', ({ value }) => toast(tr('正在下載新版… {0}%', Math.floor(value * 100))));

  // 匯入是合併：現在的標籤和紀錄都會留著
  async function merge(saved) {
    const list = x => (Array.isArray(x) ? x.filter(r => r && typeof r.root === 'string' && typeof r.path === 'string') : []);
    const before = data.tags.length;
    data.tags = mergeTags([...data.tags, ...list(saved.tags)]);
    data.history = mergeHistory([...data.history, ...list(saved.history).filter(h => (h.video ? h.duration > 0 : typeof h.series === 'string' && h.pages > 0))]);
    data.folderCovers = mergeCovers([...data.folderCovers, ...list(saved.folderCovers)]);
    const theirs = saved.settings && typeof saved.settings === 'object' ? saved.settings : {}, mine = data.settings;
    const fresh = !mine.roots?.length; // 剛安裝：連外觀設定一起帶過來
    if (fresh) Object.assign(mine, theirs);
    upgrade(mine);
    mine.roots = [...new Set([...mine.roots || [], ...Array.isArray(theirs.roots) ? theirs.roots.filter(r => typeof r === 'string') : []])];
    for (const name of ['settings', 'history', 'folderCovers']) save(name);
    tags.changed();
    lang.set(lang.choose(mine));
    if (fresh && mine.lastRoot) await library.openLibrary(mine.lastRoot);
    library.redraw();
    toast(tr('匯入完成，現在有 {0} 個項目有標籤（增加 {1} 個）', data.tags.length, data.tags.length - before));
  }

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

  // ---------- 按鈕下方的選單 ----------
  function attach(button, panel, opened) {
    // 選單開著時按同一個按鈕，瀏覽器會先自動關閉它，這裡記下來才不會又打開
    let wasOpen = false;
    button.onpointerdown = () => { wasOpen = panel.matches(':popover-open'); };
    button.onclick = () => {
      if (wasOpen) { wasOpen = false; panel.hidePopover?.(); return; }
      panel.showPopover();
      place(panel, button);
      opened?.();
    };
    panel.addEventListener('toggle', e => {
      button.classList.toggle('on', e.newState === 'open');
      if (e.newState === 'closed' && (document.activeElement === document.body || panel.contains(document.activeElement))) button.focus();
    });
  }
  function place(panel, button) {
    const b = button.getBoundingClientRect();
    // 播放畫面的按鈕在最下面，選單往上長
    panel.style.top = (b.top > innerHeight / 2 ? b.top - panel.offsetHeight - 6 : b.bottom + 6) + 'px';
    // 右半邊的選單靠右對齊，字體變大時才會往左長，不會超出畫面
    const right = b.left > innerWidth / 2;
    panel.style.right = right ? Math.max(8, innerWidth - b.right) + 'px' : 'auto';
    panel.style.left = right ? 'auto' : Math.max(8, Math.min(b.left, innerWidth - panel.offsetWidth - 8)) + 'px';
    if (right && b.right - panel.offsetWidth < 8) Object.assign(panel.style, { left: '8px', right: 'auto' });
  }
  attach($('#settings-button'), $('#settings'));
  attach($('#r-settings-button'), $('#r-settings'));
  attach($('#shelf-settings-button'), $('#shelf-settings'));
  attach($('#v-speed'), $('#speeds'), () => $('#speeds .picked').focus());
  attach($('#place-menu'), $('#menu'), () => $('#menu button').focus());
  $('#place').onclick = () => { if (library.root) library.go({ type: 'folder', path: '' }); };

  function menuKey(e) {
    const open = $(':popover-open');
    if (['settings', 'r-settings', 'shelf-settings'].includes(open?.id)) return stepIn(open, e);
    if (!['menu', 'speeds', 'item-menu'].includes(open?.id) || !['ArrowDown', 'ArrowUp'].includes(e.key)) return false;
    const list = [...open.querySelectorAll('.root > button:first-child, .link')];
    const at = list.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1);
    list[(at + list.length) % list.length].focus();
    return true;
  }

  // 設定裡用方向鍵移到那個方向最近的項目；在拉桿上，左右是調整
  // 拉桿要先按 Enter 或空白鍵才會動；調整時再按一次是確定，Esc 是恢復成原本的樣子
  let tuning = null; // { node, before }
  function endTuning() {
    tuning?.node.classList.remove('tuning');
    tuning = null;
  }
  addEventListener('focusout', endTuning);
  addEventListener('pointerdown', endTuning, true);
  function tune(node, e) {
    if (e.key === 'Enter' || e.key === ' ') {
      if (e.repeat) return true;
      if (tuning) { endTuning(); return true; }
      tuning = { node, before: { ...data.settings } };
      node.classList.add('tuning');
      return true;
    }
    if (tuning && e.key === 'Escape') {
      const { before } = tuning;
      endTuning();
      for (const name of Object.keys(data.settings)) if (!(name in before)) delete data.settings[name];
      Object.assign(data.settings, before);
      save('settings', 200);
      apply();
      if (reader.active) reader.resize(); else library.redraw();
      return true;
    }
    if (tuning) return /^(Arrow|Page|Home|End)/.test(e.key) ? false : null;
    return /^(Page|Home|End)/.test(e.key) || null;
  }
  function stepIn(panel, e) {
    if (document.activeElement.type === 'range' && !e.ctrlKey && !e.altKey) {
      const done = tune(document.activeElement, e);
      if (done !== null) return done;
    }
    // Enter 和空白鍵都等於滑鼠左鍵
    if ((e.key === 'Enter' || e.key === ' ') && !e.ctrlKey && !e.altKey && panel.contains(document.activeElement) && document.activeElement.matches('button, input')) {
      if (!e.repeat) document.activeElement.click();
      return true;
    }
    const way = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
    if (!way || e.ctrlKey || e.altKey) return false;
    document.body.classList.add('keyboard');
    const at = document.activeElement, all = [...panel.querySelectorAll('button, input')].filter(n => !n.disabled && n.checkVisibility());
    if (!all.includes(at)) { focusKey(all[0]); return true; }
    const from = at.getBoundingClientRect(), apart = (a1, a2, b1, b2) => Math.max(b1 - a2, a1 - b2, 0);
    let best, least = Infinity;
    for (const node of all) {
      if (node === at) continue;
      const to = node.getBoundingClientRect();
      const ahead = way[1] ? (way[1] > 0 ? to.top - from.bottom : from.top - to.bottom) : way[0] > 0 ? to.left - from.right : from.left - to.right;
      if (ahead < -4) continue;
      const aside = way[1] ? apart(from.left, from.right, to.left, to.right) : apart(from.top, from.bottom, to.top, to.bottom);
      const score = Math.max(ahead, 0) + aside * 4 + Math.abs(way[1] ? to.left - from.left : to.top - from.top) / 100;
      if (score < least) { least = score; best = node; }
    }
    if (way[1]) best = $('input[type=range]', best?.closest('.line, .slide') || document.createElement('i')) || best; // 上下走到有拉桿的那一行，先選拉桿
    focusKey(best);
    return true;
  }

  // ---------- 快捷鍵說明 ----------
  function tables() {
    return keys.map(([group, rows]) => el('table', { className: 'keys' },
      el('tr', {}, el('th', { colSpan: 2, textContent: tr(group) })),
      ...rows.map(([names, text]) => el('tr', {},
        el('td', {}, ...names.flatMap(n => [el('kbd', { textContent: tr(n) }), ' '])), el('td', { textContent: tr(text) })))));
  }
  const tip = $('#help-tip'), dialog = $('#help-dialog'), button = $('#help');
  $('div', dialog).append(el('div', { className: 'groups' }));
  const hideTip = () => { tip.hidden = true; };
  const showTip = () => { tip.hidden = false; place(tip, button); };
  button.onmouseenter = showTip;
  button.onmouseleave = button.onblur = hideTip;
  button.onfocus = () => { if (document.body.classList.contains('keyboard')) showTip(); }; // 用方向鍵選到時，和滑鼠指著一樣
  function help() { hideTip(); dialog.showModal(); }
  button.onclick = help;
  $('#help-close').onclick = () => dialog.close();
  dialog.onmousedown = e => { if (e.target === dialog) dialog.close(); }; // 點說明框以外的地方

  return { apply, reload, upgrade, setOwn, help, menuKey, place };
})();
