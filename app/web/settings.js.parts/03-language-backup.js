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

