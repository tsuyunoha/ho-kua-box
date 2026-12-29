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

