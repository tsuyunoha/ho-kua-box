  // ---------- 工具列 ----------
  function showTools(ms = 500) {
    box.classList.remove('clean', 'idle');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (inTop || panel.matches(':popover-open') || tools.matches(':hover') || tools.contains(document.activeElement)) return showTools();
      hideTools();
      if (mode() === 'single') box.classList.add('idle');
    }, ms);
  }
  function hideTools(force) {
    if (!force && (inTop || tools.matches(':hover') || panel.matches(':popover-open'))) return;
    clearTimeout(hideTimer);
    byKey = false;
    box.classList.add('clean');
  }
  box.addEventListener('mousemove', e => {
    if (!e.movementX && !e.movementY) return; // 畫面變動時瀏覽器自己送的，滑鼠沒有真的動
    box.classList.remove('idle');
    const inShelf = $('#shelf').contains(e.target);
    moveTo(!inShelf && e.clientY < tools.offsetHeight); // 和上方列一樣高，收起來時也是
    // 直式的右邊緣是捲軸，要用 Tab 或上方的按鈕打開
    shelf.hover(e.clientX, mode() === 'single' && !e.buttons && e.clientX > innerWidth - 24 && e.clientY > 110 && e.clientY < innerHeight - 110);
  });
  document.documentElement.addEventListener('mouseleave', () => { if (comic) moveTo(false); });
  function moveTo(top) {
    const left = inTop && !top;
    inTop = top;
    if (top || (left && !box.classList.contains('clean'))) showTools();
  }

  const change = (key, value) => { settings()[key] = value; save('settings', 200); };
  const toggleMode = () => { change('mode', mode() === 'vertical' ? 'single' : 'vertical'); layout(); };

  $('#r-back').onclick = close;
  $('#r-prev').onclick = () => chapter(-1);
  $('#r-next').onclick = () => chapter(1);
  $('#r-single').onchange = toggleMode;
  $('#r-wheel').onchange = e => change('wheel', e.target.checked);
  $('#r-resume').onchange = e => change('resume', e.target.checked);
  $('#r-position').oninput = e => { change('position', Number(e.target.value)); showSettings(); fit(); };
  $('#r-full').onclick = () => { fullscreen.set(!fullscreen.on, 'viewer'); pages.focus(); hideTools(); };
  $('#r-page').onchange = e => {
    const index = Number(e.target.value);
    if (mode() === 'vertical') jump(index); else show(index);
    pages.focus();
  };
  function resize() {
    showSettings();
    if (mode() === 'vertical') recenter(); else fit();
  }
  $('#r-width').oninput = e => { change(fillKey(), ''); change(widthKey(), Number(e.target.value)); resize(); };
  $('#r-fill-width').onclick = () => { change(fillKey(), 'width'); resize(); };
  $('#r-fill-height').onclick = () => { change(fillKey(), 'height'); resize(); };
  $('#r-center').onclick = () => { change('position', 0); resize(); };
  panel.addEventListener('beforetoggle', e => { if (e.newState === 'open' && comic) showSettings(); });
  addEventListener('resize', () => {
    if (comic) resize();
  });

  // ---------- 用鍵盤選上方列的按鈕 ----------
  const choicesIn = () => [...tools.querySelectorAll('.side button, .side select')].filter(b => !b.disabled && b.checkVisibility());
  function toolKey(e) {
    const list = choicesIn(), at = document.activeElement, inTabs = $('#tabs').contains(at);
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { stepFocus(inTabs ? tabs.buttons : list, at, e.key === 'ArrowLeft' ? -1 : 1); return true; }
    if (e.key === 'ArrowUp') { if (!inTabs) focusKey(tabs.buttons.find(b => b.ariaSelected === 'true')); return true; }
    if (e.key === 'ArrowDown' && inTabs) { focusKey(list[0]); return true; }
    if (e.key === 'ArrowDown' || e.key === 'Escape') { pages.focus(); hideTools(true); return true; }
    if (e.key === 'Enter' && at.matches('select')) { at.showPicker(); return true; }
    return e.key !== 'Enter' && e.key !== ' ' ? null : false; // Enter 和空白鍵由按鈕自己處理
  }
  // 直式的 ↑ ↓：一次移動畫面的三成。連續按時從目的地繼續加，不會越按越慢
  let goal = null, glidedAt = 0;
  // 剛按下就收到的，是前一次捲動的結束，不能清掉新的目的地
  pages.addEventListener('scrollend', () => { if (performance.now() - glidedAt > 100) goal = null; });
  function glide(step) {
    anchored = false;
    const most = pages.scrollHeight - pages.clientHeight;
    goal = Math.max(0, Math.min(most, (goal ?? pages.scrollTop) + step * pages.clientHeight * 0.3));
    glidedAt = performance.now();
    if (Math.abs(goal - pages.scrollTop) < 1) goal = null; else pages.scrollTo({ top: goal, behavior: 'smooth' });
  }

  function key(e) {
    if (e.ctrlKey && !e.altKey && ['ArrowLeft', 'ArrowRight'].includes(e.key)) { if (!e.repeat) chapter(e.key === 'ArrowLeft' ? -1 : 1); return true; }
    if (e.key === 'Tab') { if (!e.repeat) { shelf.toggle(); hideTools(true); } return true; }
    if (shelf.shown && !tools.contains(document.activeElement)) {
      const done = shelf.key(e);
      if (done !== null) return done;
    }
    if (prompt.hidden && tools.contains(document.activeElement) && !e.ctrlKey && !e.altKey) {
      const done = toolKey(e);
      if (done !== null) return done;
    }
    if (prompt.hidden && byKey && !box.classList.contains('clean') && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      const button = e.key === 'ArrowLeft' ? $('#r-prev') : $('#r-next');
      focusKey(button.disabled ? $('#r-page') : button);
      return true;
    }
    if (!prompt.hidden) {
      if (e.key === 'Enter') { (prompt.querySelector('button:focus') || $('.main', prompt)).click(); return true; }
      if (e.key === 'Escape') { prompt.hidden = true; return true; }
    }
    if (e.key === 'Escape') { if (fullscreen.from === 'viewer') fullscreen.set(false); else close(); return true; }
    if (e.target.matches?.('input, select')) return false;
    if (e.key === 'Enter' && !e.target.matches?.('button')) { if (!e.repeat) fullscreen.set(!fullscreen.on, 'viewer'); return true; }
    if (e.key === 'm' || e.key === 'M') { toggleMode(); return true; }
    if (e.key === 'ArrowRight') { turn(1); return true; }
    if (e.key === 'ArrowLeft') { turn(-1); return true; }
    if (mode() === 'vertical') {
      // 捲到最底還繼續按 ↓，就詢問下一話
      if (e.key === 'ArrowDown' && !e.repeat && prompt.hidden && pages.scrollTop + pages.clientHeight >= pages.scrollHeight - 2) { finish(1); return true; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { glide(e.key === 'ArrowDown' ? 1 : -1); return true; }
      if (e.key === 'Home' || e.key === 'End') goal = null;
      if ([' ', 'PageDown', 'PageUp', 'Home', 'End'].includes(e.key)) anchored = false;
      return false;
    }
    if (e.key === 'ArrowUp') {
      if (e.repeat) return true;
      if (box.classList.contains('clean')) { showTools(1200); byKey = true; }
      else { pages.focus(); hideTools(true); }
      return true;
    }
    if (e.target.matches?.('button')) return false;
    if (e.key === ' ' || e.key === 'PageDown') { turn(1); return true; }
    if (e.key === 'PageUp') { turn(-1); return true; }
    if (e.key === 'Home') { show(0); return true; }
    if (e.key === 'End') { show(comic.urls.length - 1); return true; }
    return false;
  }

  return { prepare, open, close, leave, key, refresh, resize: () => { if (comic) resize(); }, get place() { return place(); }, get label() { return comic && (comic.series ? comic.series.name + ' ' : '') + comic.name; }, get active() { return !!comic; } };
})();
