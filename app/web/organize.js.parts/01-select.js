'use strict';
// 選取多個項目，移動或刪除
const organize = (() => {
  const grid = $('#grid'), bar = $('#actions');
  let on = false, busy = false;
  let picked = new Set();  // 相對路徑
  let last = null;         // Shift 連續選取的起點
  let range = null;        // Shift＋方向鍵的選取：從哪一張開始、到哪一張、之前已經選的
  let doomed = [];         // 正在詢問要不要刪除的路徑，用深紅色標示
  let moved = [];          // 剛移動過去的路徑，避免顯示成「新增了漫畫」

  const cards = () => [...grid.children].filter(c => c.item && canPick(c.item));
  // 資料夾裡同時有圖片和子資料夾時，那些圖片會列成一張卡片，但它不是獨立的資料夾
  const canPick = item => !!item.p && !(item.c && library.find(item.p)?.k);

  function start(card) {
    if (busy) return;
    on = true;
    if (card) toggle(card);
    refresh();
  }
  // 長按封面開始選取
  let pressed = false;
  function press(card, e) {
    pressed = false;
    if (!on && !busy) longPress(e, () => { pressed = true; start(card); });
  }

  function stop() { on = false; picked.clear(); last = range = null; refresh(); }

  function pickable(card) {
    if (canPick(card.item)) return true;
    toast(tr('這些圖片和子資料夾放在一起，請到上一層移動整個資料夾'));
    return false;
  }
  function toggle(card) {
    range = null;
    if (!pickable(card)) return;
    const path = card.item.p;
    if (picked.has(path)) picked.delete(path); else picked.add(path);
    last = path;
  }

  // 回傳 true 表示這次點擊是選取，不要打開
  function click(card, e) {
    if (pressed) { pressed = false; return true; } // 長按放開時的那一下不算點擊
    if (busy) return true;
    if (!on && !e.ctrlKey && !e.shiftKey) return false;
    on = true;
    range = null;
    const list = cards(), from = list.findIndex(c => c.item.p === last), to = list.indexOf(card);
    if (e.shiftKey && from >= 0 && to >= 0) {
      for (const c of list.slice(Math.min(from, to), Math.max(from, to) + 1)) picked.add(c.item.p);
    } else toggle(card);
    refresh();
    return true;
  }

  // 空白鍵：選取或取消目前這張。
  function pick(card) {
    if (busy || !card.item) return;
    if (!on) return start(card);
    toggle(card);
    refresh();
  }

  // Shift＋方向鍵：選取從起點到 to 的每一張，往回走就縮小。之前選的會留著
  function extend(from, to) {
    if (busy || !from.item || !to.item) return;
    const all = [...grid.children];
    let start = range ? all.findIndex(c => c.item?.p === range.from) : -1;
    if (start < 0 || range.to !== from.item.p) {
      range = { from: from.item.p, before: new Set(picked) };
      start = all.indexOf(from);
    }
    const end = all.indexOf(to), between = all.slice(Math.min(start, end), Math.max(start, end) + 1).filter(c => c.item && canPick(c.item));
    range.to = to.item.p;
    last = range.from;
    picked = new Set([...range.before, ...between.map(c => c.item.p)]);
    on = true;
    refresh();
  }

  function paint(card) {
    const path = card.item && canPick(card.item) ? card.item.p : null;
    card.classList.toggle('picked', path !== null && picked.has(path));
    card.classList.toggle('doomed', path !== null && doomed.some(p => inside(path, p)));
  }

  function refresh() {
    if (on) {
      const shown = new Set(cards().map(c => c.item.p));
      picked = new Set([...picked].filter(p => shown.has(p)));
      if (!picked.size && !busy) { on = false; last = range = null; } // 一個都沒選就結束選取
    }
    document.body.classList.toggle('selecting', on);
    [...grid.children].forEach(paint);
    bar.hidden = !on;
    $('#search-box').hidden = on; // 選取時，按鈕顯示在搜尋欄的位置
    $('#selected-count').textContent = busy ? tr('處理中，請稍候…') : tr('已選 {0} 個', picked.size);
    $('#move').disabled = $('#delete').disabled = $('#tag-add').disabled = $('#tag-remove').disabled = busy || !picked.size;
    $('#select-done').disabled = busy;
    // 只選一個時，可以把它設為目前這個資料夾的封面
    const cover = on && picked.size === 1 ? library.coverState([...picked][0]) : '';
    $('#set-cover').hidden = !cover;
    $('#set-cover').disabled = busy;
    $('#set-cover').textContent = cover === 'reset' ? tr('恢復預設封面') : tr('設為資料夾封面');
  }

  function all() {
    range = null;
    const list = cards();
    const every = list.every(c => picked.has(c.item.p));
    picked = new Set(every ? [] : list.map(c => c.item.p));
    refresh();
  }

  const fileOf = path => path.split('/').pop(); // 影片包含副檔名
  const parentOf = path => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
  const inside = (path, folder) => path === folder || path.startsWith(folder + '/');
  // 搜尋時可能同時選到資料夾和它裡面的東西，只處理外層
  const chosen = () => [...picked].filter(p => ![...picked].some(q => q !== p && inside(p, q)));
  const describe = paths => (paths.length === 1 ? tr('「{0}」', nameOf(paths[0])) : tr(' {0} 個項目', paths.length));

