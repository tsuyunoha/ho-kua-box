'use strict';
// 漫畫的閱讀畫面：直式（往下捲）和單頁
const reader = (() => {
  const box = $('#reader'), pages = $('#pages'), tools = $('#tools'), prompt = $('#prompt');
  let comic = null;
  let page = 0;
  let images = [];      // 直式：每頁的 img；單頁：預先載入的 img
  let anchored = false; // 直式跳頁後，圖片陸續載入時要停在同一頁，直到使用者自己捲動
  let offset = 0;       // 直式：那一頁已經往下捲了多少（圖片高度的比例）
  let inTop = false;    // 滑鼠在畫面上方，上方列要一直顯示
  let byKey = false;    // 上方列是按 ↑ 叫出來的，這時 ← → 用來選按鈕
  let hideTimer, turnToken = 0;
  const panel = $('#r-settings');

  const settings = () => data.settings;
  const mode = () => settings().mode || 'vertical';
  const wheelOn = () => settings().wheel !== false;
  // 寬度是畫面寬度的百分比，直式和單頁分開記
  const widthKey = () => (mode() === 'vertical' ? 'width' : 'singleSize');
  const width = () => settings()[widthKey()] || 60;
  // 滿版會跟著視窗和每一頁的大小調整：'width' 左右滿版、'height' 上下滿版
  const fillKey = () => (mode() === 'vertical' ? 'fill' : 'singleFill');
  const fill = () => settings()[fillKey()] ?? (mode() === 'vertical' ? '' : 'height'); // 單頁一開始是看到整頁
  // 目前實際的寬度，給拉桿顯示
  function shownWidth() {
    const img = mode() === 'vertical' ? images[page] : shown;
    if (!fill() || !img?.naturalWidth) return width();
    const w = pages.clientWidth, whole = Math.min(w, pages.clientHeight * img.naturalWidth / img.naturalHeight);
    return Math.round((fill() === 'width' ? w : whole) / w * 100);
  }
  const resuming = () => !!settings().resume; // 從書庫打開時，要不要從上次看到的地方繼續
  const position = () => settings().position || 0; // 單頁往上或往下移動，畫面高度的百分比

