  // ---------- 媒體庫換了位置（磁碟代號變了、換電腦），把標籤和紀錄接回來 ----------
  let relinking = false;
  async function relink() {
    const root = current?.root, skipped = data.settings.keepApart ||= [];
    if (relinking || !current?.tree || $('dialog[open]')) return;
    const records = [...data.tags, ...data.history], others = [...new Set(records.map(r => r.root))].filter(r => r !== root && !skipped.includes(r + '|' + root));
    if (!others.length) return;
    relinking = true;
    try {
      for (const old of await host.call('lostRoots', { roots: others })) {
        // 大部分的路徑在這裡都找得到，才算是同一個媒體庫
        const mine = records.filter(r => r.root === old), found = mine.filter(r => find(r.path)).length;
        if (found * 2 < mine.length || !found) continue;
        if (!await organize.ask(tr('要把標籤和觀看紀錄接過來嗎？'), tr('原本的媒體庫已經找不到了：\n{0}\n\n現在的媒體庫裡有一樣的內容（{1} 筆中有 {2} 筆相符）：\n{3}', old, mine.length, found, root), tr('接過來'))) {
          skipped.push(old + '|' + root);
          save('settings');
          continue;
        }
        if (current?.root !== root) return;
        for (const r of mine) r.root = root;
        data.tags = mergeTags(data.tags);
        data.history = mergeHistory(data.history);
        for (const c of data.folderCovers) if (c.root === old) c.root = root;
        data.folderCovers = mergeCovers(data.folderCovers);
        data.settings.roots = [...new Set(data.settings.roots.map(r => (r === old ? root : r)))]; // 留在清單裡原本的位置
        for (const name of ['settings', 'history', 'folderCovers']) save(name);
        tags.changed();
        syncThumbs();
        render();
        toast(tr('已接上標籤和觀看紀錄'));
      }
    } catch (e) { toast(e.message); } finally { relinking = false; }
  }

