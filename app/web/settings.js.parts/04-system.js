  // ---------- 開機與捷徑 ----------
  // 開機自動開啟記在 Windows 裡，打開設定時問目前的狀態
  $('#settings').addEventListener('toggle', async e => {
    if (e.newState !== 'open') return;
    $('#set-tray').checked = !!data.settings.minimizeToTray;
    $('#set-start-fullscreen').checked = !!data.settings.startFullscreen;
    try { $('#set-autostart').checked = await host.call('autoStart'); } catch (error) { toast(error.message); }
  });
  $('#set-tray').onchange = e => change({ minimizeToTray: e.target.checked });
  $('#set-start-fullscreen').onchange = e => change({ startFullscreen: e.target.checked }); // 下次開啟時生效，在 main.js
  $('#set-autostart').onchange = async e => {
    const box = e.target;
    try { await host.call('setAutoStart', { on: box.checked }); }
    catch (error) { box.checked = !box.checked; toast(tr('無法設定：') + error.message); }
  };
  async function addShortcut(desktop, done) {
    try { await host.call('addShortcut', { desktop }); toast(done); }
    catch (error) { toast(tr('無法設定：') + error.message); }
  }
  $('#add-start').onclick = () => addShortcut(false, tr('已加到開始功能表，要固定到開始畫面請在那裡按右鍵'));
  $('#add-desktop').onclick = () => addShortcut(true, tr('已新增桌面捷徑'));

