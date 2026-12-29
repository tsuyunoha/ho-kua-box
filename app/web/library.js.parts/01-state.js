'use strict';
// 書庫畫面：封面、搜尋、用標籤篩選、觀看紀錄
// 節點欄位（由 Library.cs 產生）：n 名稱、p 路徑、c 是漫畫、g 頁數、m 是影片、v 封面取自哪個檔案、t 封面代號、k 子項目（有 k 的是資料夾）、e 裡面是空的
// holds 是這裡加上的：裡面有漫畫 c、影片 v，或兩種都有 cv
const library = (() => {
  let current = null;          // { root, id, tree, scanning, missing }
  let view = { type: 'folder', path: '' };
  const positions = new Map(); // 記住每個畫面捲到哪裡
  let cards = new Map();       // 重複使用沒變的卡片，更新時才不會閃
  let query = '';
  const filter = new Set();    // 篩選用的標籤，要全部都有才會顯示

  let missed = null;           // 還沒收到打開的回覆，就先收到的掃描結果
  let coming = null;           // 已經打開、還沒換到畫面上的媒體庫
  const rootName = root => root.split(/[\\/]/).filter(Boolean).pop() || root;
  const parentOf = path => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

  function find(path, tree = current?.tree) {
    if (!tree) return null;
    if (!path) return tree;
    let node = tree, at = '';
    for (const part of path.split('/')) {
      at = at ? at + '/' + part : part;
      node = node.k?.find(c => c.p === at && (c.k || c.p === path));
      if (!node) return null;
    }
    return node;
  }

  function walk(node, visit) {
    for (const child of node?.k || []) { visit(child); walk(child, visit); }
  }

  /** 資料夾裡最前面的幾部影片，順序和選封面時相同 */
  function firstVideos(node, limit = 6) {
    const list = node.k.filter(n => n.m).slice(0, limit);
    for (const folder of node.k) if (folder.k && list.length < limit) list.push(...firstVideos(folder, limit - list.length));
    return list;
  }

