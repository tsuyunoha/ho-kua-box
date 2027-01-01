  // ---------- 按鈕下方的選單 ----------
  function attach(button, panel, opened) {
    // 選單開著時按同一個按鈕，瀏覽器會先自動關閉它，這裡記下來才不會又打開
    let wasOpen = false;
    button.onpointerdown = () => { wasOpen = panel.matches(':popover-open'); };
    button.onclick = () => {
      if (wasOpen) { wasOpen = false; panel.hidePopover?.(); return; }
      panel.showPopover();
      place(panel, button);
      opened?.();
    };
    panel.addEventListener('toggle', e => {
      button.classList.toggle('on', e.newState === 'open');
      if (e.newState === 'closed' && (document.activeElement === document.body || panel.contains(document.activeElement))) button.focus();
    });
  }
  function place(panel, button) {
    const b = button.getBoundingClientRect();
    // 播放畫面的按鈕在最下面，選單往上長
    panel.style.top = (b.top > innerHeight / 2 ? b.top - panel.offsetHeight - 6 : b.bottom + 6) + 'px';
    // 右半邊的選單靠右對齊，字體變大時才會往左長，不會超出畫面
    const right = b.left > innerWidth / 2;
    panel.style.right = right ? Math.max(8, innerWidth - b.right) + 'px' : 'auto';
    panel.style.left = right ? 'auto' : Math.max(8, Math.min(b.left, innerWidth - panel.offsetWidth - 8)) + 'px';
    if (right && b.right - panel.offsetWidth < 8) Object.assign(panel.style, { left: '8px', right: 'auto' });
  }
  attach($('#settings-button'), $('#settings'));
  attach($('#r-settings-button'), $('#r-settings'));
  attach($('#shelf-settings-button'), $('#shelf-settings'));
  attach($('#v-speed'), $('#speeds'), () => $('#speeds .picked').focus());
  attach($('#place-menu'), $('#menu'), () => $('#menu button').focus());
  $('#place').onclick = () => { if (library.root) library.go({ type: 'folder', path: '' }); };

  // 設定框可以按住空白處拖移；下次打開時 place 會放回按鈕下方
  const settingsBox = $('#settings');
  settingsBox.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button, input, label')) return;
    if (e.target === settingsBox && (e.offsetX >= settingsBox.clientWidth || e.offsetY >= settingsBox.clientHeight)) return; // 捲軸
    e.preventDefault(); // 拖的時候不要選到文字
    const from = settingsBox.getBoundingClientRect(), dx = e.clientX - from.left, dy = e.clientY - from.top;
    const move = m => {
      settingsBox.style.left = Math.max(0, Math.min(m.clientX - dx, innerWidth - from.width)) + 'px';
      settingsBox.style.top = Math.max(0, Math.min(m.clientY - dy, innerHeight - from.height)) + 'px';
      settingsBox.style.right = 'auto';
    };
    settingsBox.setPointerCapture(e.pointerId);
    settingsBox.addEventListener('pointermove', move);
    settingsBox.addEventListener('lostpointercapture', () => settingsBox.removeEventListener('pointermove', move), { once: true });
  });

  function menuKey(e) {
    const open = $(':popover-open');
    if (['settings', 'r-settings', 'shelf-settings'].includes(open?.id)) return stepIn(open, e);
    if (!['menu', 'speeds', 'item-menu'].includes(open?.id) || !['ArrowDown', 'ArrowUp'].includes(e.key)) return false;
    const list = [...open.querySelectorAll('.root > button:first-child, .link')];
    const at = list.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1);
    list[(at + list.length) % list.length].focus();
    return true;
  }

  // 設定裡用方向鍵移到那個方向最近的項目；在拉桿上，左右是調整
  // 拉桿要先按 Enter 或空白鍵才會動；調整時再按一次是確定，Esc 是恢復成原本的樣子
  let tuning = null; // { node, before }
  function endTuning() {
    tuning?.node.classList.remove('tuning');
    tuning = null;
  }
  addEventListener('focusout', endTuning);
  addEventListener('pointerdown', endTuning, true);
  function tune(node, e) {
    if (e.key === 'Enter' || e.key === ' ') {
      if (e.repeat) return true;
      if (tuning) { endTuning(); return true; }
      tuning = { node, before: { ...data.settings } };
      node.classList.add('tuning');
      return true;
    }
    if (tuning && e.key === 'Escape') {
      const { before } = tuning;
      endTuning();
      for (const name of Object.keys(data.settings)) if (!(name in before)) delete data.settings[name];
      Object.assign(data.settings, before);
      save('settings', 200);
      apply();
      if (reader.active) reader.resize(); else library.redraw();
      return true;
    }
    if (tuning) return /^(Arrow|Page|Home|End)/.test(e.key) ? false : null;
    return /^(Page|Home|End)/.test(e.key) || null;
  }
  function stepIn(panel, e) {
    if (document.activeElement.type === 'range' && !e.ctrlKey && !e.altKey) {
      const done = tune(document.activeElement, e);
      if (done !== null) return done;
    }
    // Enter 和空白鍵都等於滑鼠左鍵
    if ((e.key === 'Enter' || e.key === ' ') && !e.ctrlKey && !e.altKey && panel.contains(document.activeElement) && document.activeElement.matches('button, input')) {
      if (!e.repeat) document.activeElement.click();
      return true;
    }
    const way = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
    if (!way || e.ctrlKey || e.altKey) return false;
    document.body.classList.add('keyboard');
    const at = document.activeElement, all = [...panel.querySelectorAll('button, input')].filter(n => !n.disabled && n.checkVisibility());
    if (!all.includes(at)) { focusKey(all[0]); return true; }
    const from = at.getBoundingClientRect(), apart = (a1, a2, b1, b2) => Math.max(b1 - a2, a1 - b2, 0);
    let best, least = Infinity;
    for (const node of all) {
      if (node === at) continue;
      const to = node.getBoundingClientRect();
      const ahead = way[1] ? (way[1] > 0 ? to.top - from.bottom : from.top - to.bottom) : way[0] > 0 ? to.left - from.right : from.left - to.right;
      if (ahead < -4) continue;
      const aside = way[1] ? apart(from.left, from.right, to.left, to.right) : apart(from.top, from.bottom, to.top, to.bottom);
      const score = Math.max(ahead, 0) + aside * 4 + Math.abs(way[1] ? to.left - from.left : to.top - from.top) / 100;
      if (score < least) { least = score; best = node; }
    }
    if (way[1]) best = $('input[type=range]', best?.closest('.line, .slide') || document.createElement('i')) || best; // 上下走到有拉桿的那一行，先選拉桿
    focusKey(best);
    return true;
  }

