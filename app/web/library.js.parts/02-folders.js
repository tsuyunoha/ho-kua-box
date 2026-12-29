  // ---------- 資料夾的封面和內容 ----------
  // 封面用指定的那一個；沒有指定，或它已經不在這個資料夾裡，就用第一部影片，再來是第一個有封面的
  const coverOf = path => data.folderCovers.find(c => c.root === current?.root && c.path === path);
  function applyCovers() {
    const chosen = new Map(data.folderCovers.filter(c => c.root === current?.root).map(c => [c.path, c.name]));
    (function visit(node) {
      const holds = new Set();
      for (const child of node.k) {
        if (child.k) visit(child); else child.holds = child.c ? 'c' : 'v';
        for (const kind of child.holds) holds.add(kind);
      }
      node.holds = [...holds].sort().join('');
      const name = chosen.get(node.p);
      const from = (name && node.k.find(c => c.t && c.p === node.p + '/' + name)) || node.k.find(c => c.m) || node.k.find(c => c.t);
      node.v = from?.v;
      node.t = from?.t;
    })(current?.tree || { k: [] });
  }
  // 目前的資料夾可不可以用這個當封面：'' 不行、'set' 可以、'reset' 已經是了
  function coverState(path) {
    if (view.type !== 'folder' || !view.path || !find(path)?.t) return '';
    return view.path + '/' + coverOf(view.path)?.name === path ? 'reset' : 'set';
  }
  function setCover(path) {
    const reset = coverState(path) === 'reset', folder = view.path;
    data.folderCovers = data.folderCovers.filter(c => c !== coverOf(folder));
    if (!reset) data.folderCovers.push({ root: current.root, path: folder, name: path.split('/').pop() });
    save('folderCovers');
    syncThumbs();
    render();
    toast(tr(reset ? '「{0}」恢復成預設的封面' : '已設為「{0}」的封面', folder.split('/').pop()));
  }

  const seen = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) {
      seen.unobserve(e.target);
      covers.load($('img', e.target));
      if (e.target.item?.m) askResolution(e.target.item);
    }
  }, { root: $('#scroll'), rootMargin: '400px' });

