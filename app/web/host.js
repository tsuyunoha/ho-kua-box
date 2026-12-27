'use strict';
// 和 Windows 程式溝通
const host = (() => {
  const waiting = new Map();
  const listeners = {};
  let last = 0;
  window.chrome.webview.addEventListener('message', ({ data }) => {
    if (data.event) { listeners[data.event]?.(data); return; }
    const w = waiting.get(data.id);
    waiting.delete(data.id);
    if (!w) return;
    if (data.error) w.reject(new Error(trError(data.error))); else w.resolve(data.result);
  });
  return {
    call: (method, args = {}) => new Promise((resolve, reject) => {
      const id = ++last;
      waiting.set(id, { resolve, reject });
      window.chrome.webview.postMessage({ id, method, args });
    }),
    on: (event, fn) => { listeners[event] = fn; },
  };
})();

const $ = (selector, root = document) => root.querySelector(selector);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// 用方向鍵移到按鈕上，並顯示外框
function focusKey(node) {
  if (!node) return;
  document.body.classList.add('keyboard');
  node.focus({ focusVisible: true });
}
const stepFocus = (list, from, by) => focusKey(list[list.indexOf(from) + by]);

// 在 pointerdown 時呼叫：按住不動約半秒就執行 action
let pressTimer;
function longPress({ clientX: x, clientY: y }, action) {
  const moved = m => { if (Math.hypot(m.clientX - x, m.clientY - y) > 8) end(); };
  const end = () => {
    clearTimeout(pressTimer);
    removeEventListener('pointerup', end);
    removeEventListener('pointercancel', end);
    removeEventListener('pointermove', moved);
  };
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
  addEventListener('pointermove', moved);
  clearTimeout(pressTimer);
  pressTimer = setTimeout(() => { end(); action(); }, 450);
}

// 正在使用的閱讀或播放畫面；在書庫時是 null
const viewer = () => (reader.active ? reader : player.active ? player : null);

// 全螢幕，三個畫面共用。from 是 viewer 時（看漫畫時打開的），回到書庫就會離開；是 library 時（在書庫或看影片時打開的），回到書庫也維持全螢幕
const fullscreen = {
  on: false, from: '',
  set(on, from) {
    if (on === this.on) return;
    library.hold();
    // 視窗大小改變時，按鈕和清單直接到新的位置，不要另外滑動
    document.body.classList.add('switching');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => document.body.classList.remove('switching'), 400);
    Object.assign(this, { on, from: on ? from : '' });
    this.paint();
    host.call('fullscreen', { on }).catch(e => toast(e.message));
  },
  paint() {
    if (!this.on) document.body.classList.remove('window-bar');
    for (const button of document.querySelectorAll('.full-screen')) {
      button.classList.toggle('on', this.on);
      const playing = button.id === 'v-full'; // 播放時也可以按 Enter
      button.title = button.ariaLabel = this.on ? (playing ? tr('離開全螢幕 (Enter 或 F11)') : tr('離開全螢幕 (F11)'))
        : playing ? tr('全螢幕 (Enter 或 F11)') : tr('全螢幕 (F11)');
    }
  },
};

let toastTimer;
function toast(text, label, action) {
  const button = $('#toast button');
  $('#toast span').textContent = text;
  button.hidden = !label;
  button.textContent = label || '';
  button.onclick = () => { $('#toast').hidden = true; action(); };
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, label ? 10000 : 3500);
}

// 可有可無的通知：不蓋掉還在畫面上的「復原」按鈕
function notice(text) { if ($('#toast').hidden || $('#toast button').hidden) toast(text); }

function clock(seconds) {
  const s = Math.floor(seconds || 0), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  const two = n => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

// 音樂和影片用同一種卡片和播放畫面
const isAudio = path => /\.(mp3|m4a|flac|wav|ogg|opus|aac)$/i.test(path);
const isVideo = path => isAudio(path) || /\.(mp4|m4v|mkv|webm|avi|mov|wmv|flv)$/i.test(path);
// 影片的名稱不含副檔名
const nameOf = path => { const file = path.split('/').pop(); return isVideo(file) ? file.replace(/\.[^.]+$/, '') : file; };

// 封面代號是「媒體庫代號/內容代號」，內容代號不會因為移動而改變
const codeOf = thumb => thumb?.split('/').pop();

// 使用者的設定、標籤、觀看紀錄、影片長度、指定的資料夾封面（資料夾 path 用裡面的 name 當封面）。改完呼叫 save(名稱)
const data = { settings: {}, tags: [], history: [], durations: {}, resolutions: {}, folderCovers: [] };
const historyLimit = 500;
let version = '';
const saveTimers = {};
function save(name, delay = 0) {
  clearTimeout(saveTimers[name]);
  saveTimers[name] = setTimeout(() => {
    saveTimers[name] = 0;
    host.call('save', { name, data: data[name] }).catch(e => toast(tr('無法儲存：') + e.message));
  }, delay);
}

// 同一個項目只留一筆，標籤合在一起
function mergeTags(list) {
  const all = new Map();
  for (const t of list) {
    const key = tags.keyOf(t), names = Array.isArray(t.tags) ? t.tags.filter(n => typeof n === 'string' && n.trim()) : [];
    if (all.has(key)) all.get(key).tags = [...new Set([...all.get(key).tags, ...names])];
    else all.set(key, { ...t, tags: [...new Set(names)] });
  }
  return [...all.values()];
}
// 同一個資料夾只留第一筆
function mergeCovers(list) {
  const seen = new Set();
  return list.filter(c => typeof c.name === 'string' && !seen.has(c.root + '|' + c.path) && seen.add(c.root + '|' + c.path));
}
// 同一部漫畫（系列）或影片只留最後看的那一筆
function mergeHistory(list) {
  const seen = new Set();
  return [...list].sort((a, b) => (b.at || 0) - (a.at || 0)).filter(h => {
    const key = [h.root, h.video ? h.path : h.series, !!h.video].join('|');
    return !seen.has(key) && seen.add(key);
  }).slice(0, historyLimit);
}
