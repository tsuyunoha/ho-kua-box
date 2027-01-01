'use strict';
// 啟動，以及整個視窗的快速鍵
const fromMenu = action => () => { $('#menu').hidePopover(); action(); };
$('#add-root').onclick = fromMenu(library.pick);
$('#go-history').onclick = () => library.go({ type: 'history' });
$('#back').onclick = library.up;
$('#full').onclick = () => fullscreen.set(!fullscreen.on, 'library');

let searchTimer;
$('#search').oninput = e => {
  clearTimeout(searchTimer);
  if (e.isComposing) return; // 注音、拼音還沒選字時先不搜尋
  searchTimer = setTimeout(() => library.search(e.target.value), 150);
};
$('#search').addEventListener('compositionend', e => library.search(e.target.value));

addEventListener('keydown', e => {
  if (e.isComposing) return;
  if ($('dialog[open]')) return;
  if ($(':popover-open')) {
    if (e.altKey && e.key === 'ArrowLeft') { $(':popover-open').hidePopover(); e.preventDefault(); return; }
    if (settings.menuKey(e)) e.preventDefault();
    return;
  }
  // Alt+← 和 Esc 一樣是返回上一層，Alt+→ 再進去
  if (e.altKey && !e.ctrlKey && !e.shiftKey && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
    e.preventDefault();
    if (e.repeat) return;
    if (e.key === 'ArrowRight') forward(); else handle({ key: 'Escape', target: e.target, preventDefault() {} });
    return;
  }
  handle(e);
});
const forward = () => { if (!viewer()) library.goForward(); };
function handle(e) {
  if (e.key === 'F1') { settings.help(); e.preventDefault(); return; }
  if (e.key === 'F11') { fullscreen.set(!fullscreen.on, reader.active ? 'viewer' : 'library'); e.preventDefault(); return; }
  if (tabs.key(e)) { e.preventDefault(); return; }
  if (viewer()) { if (viewer().key(e)) e.preventDefault(); return; }
  if (organize.key(e)) { e.preventDefault(); return; }
  if (e.ctrlKey && e.key === 'f') { $('#search').focus(); $('#search').select(); e.preventDefault(); return; }
  if (library.key(e)) { e.preventDefault(); return; }
  if (e.key === 'Escape') {
    if (!library.leaveSearch()) library.up();
    e.preventDefault();
  }
}
// 滑鼠側邊的「上一頁」「下一頁」鍵
addEventListener('mouseup', e => {
  if (![3, 4].includes(e.button) || $('dialog[open]')) return;
  e.preventDefault();
  if (e.button === 4) return forward();
  if (viewer()) viewer().close(); else library.up();
});
addEventListener('mousemove', e => { if (e.movementX || e.movementY) document.body.classList.remove('keyboard'); });

// 全螢幕時，滑鼠移到最上方會滑出標題列，離開 0.3 秒後收回
const windowBar = $('#window-bar');
let barTimer = null;
function showWindowBar(on) {
  if (on) {
    clearTimeout(barTimer);
    barTimer = null;
    document.body.classList.add('window-bar');
  } else barTimer ??= setTimeout(() => { barTimer = null; document.body.classList.remove('window-bar'); }, 300);
}
addEventListener('mousemove', e => {
  if (!fullscreen.on || $('dialog[open]')) return;
  const open = document.body.classList.contains('window-bar');
  if (e.clientY <= 1 || open && e.clientY < windowBar.offsetHeight) showWindowBar(true); else if (open) showWindowBar(false);
}, true);
document.documentElement.addEventListener('mouseleave', () => { if (document.body.classList.contains('window-bar')) showWindowBar(false); });
$('#window-minimize').onclick = () => host.call('minimizeWindow').catch(e => toast(e.message));
$('#window-restore').onclick = () => fullscreen.set(false);
$('#window-close').onclick = () => host.call('closeWindow').catch(e => toast(e.message));
addEventListener('dragstart', e => e.preventDefault());

covers.onchange = library.showStatus;
host.on('library', library.update);
host.on('progress', library.progress);
// 其他視窗改了資料
host.on('data', ({ name, data: value }) => {
  if (name === 'durations' || name === 'resolutions') { Object.assign(data[name], value); return; }
  if (saveTimers[name]) return; // 這裡也剛改過，等一下就會存檔並通知對方
  data[name] = value;
  if (name === 'tags') tags.reload();
  if (name === 'settings') settings.reload();
  if (name !== 'history' || library.inHistory) library.render();
});
host.on('cover', ({ key }) => covers.refresh(key));
host.on('fonts', ({ fonts }) => settings.setOwn(fonts));

(async () => {
  const saved = await host.call('init');
  version = saved.version;
  data.settings = saved.settings || {};
  const chosen = lang.choose(data.settings); // 要在 upgrade 之前，才分得出是不是第一次使用
  settings.upgrade(data.settings);
  settings.setOwn(saved.fonts);
  lang.set(chosen);
  data.tags = saved.tags || [];
  data.history = saved.history || [];
  data.durations = saved.durations || {};
  data.resolutions = saved.resolutions || {};
  data.folderCovers = saved.folderCovers || [];
  if (saved.imported) { // 第一次打開，剛從漫畫閱讀器和影片庫接過來
    data.tags = mergeTags(data.tags);
    data.history = mergeHistory(data.history);
    data.folderCovers = mergeCovers(data.folderCovers);
    for (const name of ['settings', 'history', 'folderCovers']) save(name);
    tags.changed();
  }
  settings.apply();
  if (saved.tab && await tabs.start(saved.tab)) return;
  if (data.settings.lastRoot) await library.openLibrary(data.settings.lastRoot);
  else library.render();
  if (data.settings.startFullscreen) fullscreen.set(true, 'library');
  if (saved.imported) toast(tr('已經把漫畫閱讀器和影片庫的標籤、紀錄和設定接過來了'));
})();
