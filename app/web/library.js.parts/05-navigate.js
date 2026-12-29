  // ---------- 畫面 ----------
  const viewKey = v => [v.type, current?.root, v.path, v.query].join('|');

  function go(next, focus, keep) {
    opening++;
    if (!keep) forward = [];
    organize.stop();
    positions.set(viewKey(view), $('#scroll').scrollTop);
    view = next;
    if (next.type !== 'search') { query = ''; filter.clear(); $('#search').value = ''; closePanel(); }
    render();
    $('#scroll').scrollTop = positions.get(viewKey(view)) || 0;
    focusCard(focus);
  }

  // ---------- 上一層、下一層 ----------
  // 返回時記下離開的那一層，Alt+→ 可以再進去。自己走到別的地方就清掉
  let forward = [];
  const thisView = () => ({ view: { ...view }, query, filter: [...filter] });
  async function goForward() {
    const next = forward.pop();
    if (!next || !current) return;
    if (next.video || next.comic) {
      const id = ++opening;
      if (next.video) {
        const node = findVideo(next, current.tree);
        if (node) player.open(node, current, { at: next.at }); else toast(tr('找不到這部影片，可能已經移動或刪除'));
        return;
      }
      try {
        const comic = await prepareComic(current, next.path, next.page, { offset: next.offset });
        if (id === opening) reader.open({ ...comic, series: chapters(next.path) });
      } catch (e) { toast(e.message); }
      return;
    }
    if (next.view.type === 'folder' && !find(next.view.path)) return;
    go(next.view, null, true);
    if (next.view.type !== 'search') return;
    query = $('#search').value = next.query;
    next.filter.forEach(name => filter.add(name));
    render();
    focusCard();
  }

  // ---------- 分頁：記下現在的畫面，之後再回來 ----------
  let drawing = 0; // 語言或卡片大小改了，留著的卡片就不能再用
  const snapshot = () => ({
    root: current?.root, view: { ...view }, query, filter: [...filter], scroll: $('#scroll').scrollTop, nav: active()?.nav, cards, drawing, forward: [...forward],
  });
  // 切換分頁分成兩步：先在背後把要用的東西讀好（prepare），再一次換掉畫面（restore），中間才不會閃過別的畫面
  async function prepare(saved, showing) {
    const lib = saved.root ? await load(saved.root) : current;
    if (saved.root && !lib) return null;
    if (showing?.comic) {
      try { return { comic: await prepareComic(lib, showing.path, showing.page, showing) }; }
      catch (e) { toast(e.message); }
    }
    if (!showing?.video) return {};
    if (!lib.tree && !lib.missing) return { later: showing }; // 還在第一次掃描，先換過去等
    const node = findVideo(showing, lib.tree);
    return node ? { video: await player.prepare(node, lib, showing) } : { lost: true };
  }
  function restore(saved, { comic, video, later, lost }) {
    opening++;
    organize.stop();
    closePanel();
    adopt();
    // 封面已經載入的卡片直接拿回來用
    if (saved.cards && saved.drawing === drawing) cards = new Map([...saved.cards].filter(([, node]) => { const img = $('.cover img', node); return !img || covers.ready(img); }));
    view = { ...saved.view };
    forward = [...saved.forward || []];
    query = $('#search').value = saved.query;
    filter.clear();
    saved.filter.forEach(name => filter.add(name));
    render();
    focusCard(saved.nav);
    $('#scroll').scrollTop = saved.scroll;
    if (comic) reader.open({ ...comic, series: chapters(comic.path) });
    if (video) player.open(video.node, video.from, video.options);
    if (later) openVideo(later, later);
    if (lost) toast(tr('找不到這部影片，可能已經移動或刪除'));
  }
  function label() {
    if (view.type !== 'folder') return $('#place').textContent;
    return '📁 ' + (view.path ? view.path.split('/').pop() : current ? rootName(current.root) : tr('媒體庫'));
  }

  function up() {
    if (view.type === 'folder' && !view.path) return;
    forward.push(thisView());
    if (view.type !== 'folder') return go({ type: 'folder', path: view.from || '' }, null, true);
    const i = view.path.lastIndexOf('/');
    go({ type: 'folder', path: i < 0 ? '' : view.path.slice(0, i) }, 'f:' + current.id + '/' + view.path, true);
  }

