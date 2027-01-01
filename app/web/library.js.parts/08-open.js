  // ---------- 動作 ----------
  async function pick() {
    try {
      const root = await host.call('pickFolder', { title: tr('選擇放漫畫或影片的資料夾') });
      if (root) await openLibrary(root);
    } catch (e) { toast(tr('無法開啟資料夾：') + e.message); }
  }

  async function openLibrary(root, path = '') {
    if (!await load(root)) return false;
    adopt();
    go({ type: 'folder', path });
    return true;
  }
  async function load(root) {
    if (root === current?.root) return current;
    missed = null;
    try {
      const opened = await host.call('openLibrary', { root });
      // 很小的媒體庫可能在回覆之前就掃描完了，不能漏掉那個通知，不然會一直停在 0%
      return coming = missed?.root === opened.root ? missed : opened;
    }
    catch (e) { toast(tr('無法開啟資料夾：') + e.message); return null; }
  }
  const fresh = new Set(); // 這次才加進清單的媒體庫，掃描時才說「第一次」
  // 換成剛打開的媒體庫
  function adopt() {
    if (coming) {
      positions.set(viewKey(view), $('#scroll').scrollTop);
      current = coming;
      forward = [];
      coming = null;
      cards = new Map();
    }
    if (!current) return;
    const roots = data.settings.roots ||= [];
    if (!roots.includes(current.root)) { roots.push(current.root); fresh.add(current.root); }
    data.settings.lastRoot = current.root;
    save('settings');
  }

  async function removeRoot(root) {
    data.settings.roots = data.settings.roots.filter(r => r !== root);
    toast(tr('已從清單移除，檔案還在原本的位置'));
    await host.call('closeLibrary', { root });
    if (root === current?.root) {
      current = null;
      delete data.settings.lastRoot;
      save('settings');
      if (data.settings.roots.length) openLibrary(data.settings.roots[0]);
      else go({ type: 'folder', path: '' });
      return;
    }
    save('settings');
    render();
  }

  async function openPlace(place, page) {
    const from = view;
    if (!place.comic && !place.video) return openLibrary(place.root, place.path);
    if (place.root !== current?.root) {
      if (!await openLibrary(place.root)) return;
      go(from);
    }
    if (place.video) await openVideo(place); else openComic(place.path, page);
  }

  // 一話的上一話、下一話：同一層裡用數字命名的漫畫
  const numbered = /^(第|vol\.?|ch\.?|chapter|#)?\s*\d+(\.\d+)?\s*(話|话|章|回|卷|集|冊|册)?(\s|$|[-_.:：(（【\[])/i;
  function chapters(path) {
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    if (!path) return null;
    const list = (find(parent)?.k || []).filter(c => c.c && c.p !== parent && numbered.test(c.n));
    const index = list.findIndex(c => c.p === path);
    if (index < 0 || list.length < 2) return null;
    return { parent, name: parent ? parent.split('/').pop() : rootName(current.root), prev: list[index - 1]?.p, next: list[index + 1]?.p };
  }

  // 整個媒體庫裡的前一部和後一部漫畫，照書庫顯示的順序，不管是不是同一系列
  function neighbours(path) {
    const list = [];
    walk({ k: current.tree?.k }, n => { if (n.c) list.push(n); });
    const index = list.findIndex(n => n.p === path);
    return index < 0 ? {} : { prev: list[index - 1], next: list[index + 1] };
  }

  let opening = 0, waitingVideo = null; // 等圖片或掃描時又做了別的事，就不要再跳出來
  const play = node => { opening++; forward = []; player.open(node, current); };
  /** options 給分頁用：從哪裡接著播、是不是暫停中 */
  async function openVideo(place, options) {
    const id = ++opening;
    forward = [];
    waitingVideo = { ...place, video: true, id };
    await ready();
    if (id !== opening) return;
    waitingVideo = null;
    const node = findVideo(place, current.tree);
    if (node) player.open(node, current, options); else toast(tr('找不到這部影片，可能已經移動或刪除'));
  }
  function findVideo({ path, thumb }, tree) {
    let node = find(path, tree);
    if (!node?.m) { node = null; walk(tree, n => { if (n.m && codeOf(n.t) === codeOf(thumb)) node = n; }); } // 在別的地方改名或移動過
    return node;
  }
  // 第一次開啟的媒體庫要等掃描完才找得到影片
  let waitingTree = [];
  const ready = () => (current.tree || current.missing ? Promise.resolve() : new Promise(r => waitingTree.push(r)));
  /** 同一個資料夾裡的影片，依畫面上的順序 */
  const siblings = path => (find(parentOf(path))?.k || []).filter(n => n.m);

  async function openComic(path, page) {
    const id = ++opening;
    forward = [];
    try {
      const comic = await prepareComic(current, path, page);
      if (id === opening) reader.open({ ...comic, series: chapters(path) });
    } catch (e) { toast(e.message); }
  }
  async function prepareComic(lib, path, page, { offset, quiet } = {}) {
    const files = await host.call('pages', { root: lib.root, path });
    if (!files.length) throw new Error(tr('這個資料夾裡已經沒有圖片'));
    const thumb = findComic(path, lib.tree)?.t, stamp = codeOf(thumb) || Date.now().toString(36);
    return reader.prepare({
      root: lib.root, path, page, offset, quiet, thumb,
      name: path ? path.split('/').pop() : rootName(lib.root),
      urls: files.map(f => covers.imageUrl(lib.id, path ? path + '/' + f : f, stamp)),
    });
  }
  function findComic(path, tree) {
    const node = find(path, tree);
    return node?.c ? node : node?.k?.find(c => c.c && c.p === path);
  }

  // 背景掃描完成，或資料夾有變動
  function update(message) {
    if (message.root === coming?.root) { coming = message; return; }
    if (message.root !== current?.root) { missed = message; return; }
    const before = current.tree && new Set();
    if (before) walk(current.tree, n => { if (n.c) before.add(n.p); if (n.m) before.add(codeOf(n.t)); });
    current = message;
    waitingTree.splice(0).forEach(r => r());
    syncThumbs();
    if (before && message.tree) {
      const added = [];
      walk(message.tree, n => { if (n.c ? !before.has(n.p) && !organize.justMoved(n.p) : n.m && !before.has(codeOf(n.t))) added.push(n.n); });
      if (added.length) notice(added.length === 1 ? tr('新增了「{0}」', added[0]) : tr('新增了 {0} 部漫畫和影片', added.length));
    }
    const top = $('#scroll').scrollTop;
    render();
    $('#scroll').scrollTop = top;
    if (viewer()) viewer().refresh();
    else if (!message.scanning) relink();
  }

  function search(text) {
    forward = [];
    query = text.trim();
    organize.stop();
    const from = view.type === 'search' ? view.from : view.type === 'folder' ? view.path : '';
    if (query || filter.size) {
      if (view.type !== 'search') positions.set(viewKey(view), $('#scroll').scrollTop);
      view = { type: 'search', from };
      render();
      $('#scroll').scrollTop = 0;
    } else if (view.type === 'search') {
      view = { type: 'folder', path: from };
      render();
      $('#scroll').scrollTop = positions.get(viewKey(view)) || 0;
    }
  }

  // 點卡片上的標籤：只看這個標籤
  function showTag(name) {
    $('#search').value = '';
    filter.clear();
    filter.add(name);
    search('');
  }
  // 標籤改名後，正在使用的篩選跟著改
  function renameFilter(from, to) { if (filter.delete(from)) filter.add(to); }

