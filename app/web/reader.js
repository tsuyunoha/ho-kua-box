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

  // ---------- 開啟、關閉 ----------
  // 先決定從哪一頁開始，把那一頁讀好，打開時才不會閃過空白。圖片很慢時最多等 0.8 秒
  async function prepare(next) {
    const last = next.urls.length - 1, record = data.history.find(h => !h.video && h.root === next.root && h.path === next.path);
    const resumed = resuming() && next.page === undefined && record?.page > 0 && record.page < last;
    const start = resumed ? record.page : Math.max(0, Math.min(next.page ?? 0, last)), ready = {};
    const wanted = mode() === 'vertical' ? [start - 1, start, start + 1] : [start];
    const loading = wanted.filter(i => i >= 0 && i <= last).map(async i => {
      const img = image(i);
      img.src = next.urls[i];
      try { await img.decode(); } catch { return; }
      img.classList.add('ready');
      ready[i] = img;
    });
    await Promise.race([Promise.all(loading), new Promise(done => setTimeout(done, 800))]);
    return { ...next, page: start, resumed, ready: { ...ready } };
  }

  function open(next) {
    flush();
    if (panel.matches(':popover-open')) panel.hidePopover();
    comic = next;
    page = next.page;
    if (next.resumed) toast(tr('從上次的第 {0} 頁繼續', page + 1));

    offset = next.offset || 0;
    box.hidden = false;
    $('#r-page').replaceChildren(...comic.urls.map((_, i) => el('option', { value: i, textContent: `${i + 1} / ${comic.urls.length}` })));
    showSeries();
    layout();
    comic.ready = {};
    shelf.follow(comic);
    tabs.refresh();
    inTop = false;
    hideTools(true); // 打開時直接看到漫畫，上方列要用滑鼠或 ↑ 叫出來
  }

  function showSeries() {
    $('#r-title b').textContent = comic.series ? comic.series.name : comic.name;
    $('#r-title span').textContent = comic.series ? comic.name : '';
    comic.near = library.neighbours(comic.path);
    for (const [button, target] of [[$('#r-prev'), comic.near.prev], [$('#r-next'), comic.near.next]]) {
      button.disabled = !target;
      button.title = target?.n || '';
    }
  }

  // 看到一半時書庫有變動，例如放進了新的一話
  function refresh() {
    comic.series = library.chapters(comic.path);
    showSeries();
    shelf.follow(comic);
    if (mode() === 'vertical') $('.end', pages)?.replaceWith(endButtons());
    if (!prompt.hidden) finish(Number(prompt.dataset.step));
  }

  function close() {
    const closed = comic, at = place();
    leave();
    library.returnFrom(closed, at);
  }
  // 收起閱讀畫面。切換分頁時，全螢幕維持不變
  function leave(keepFullscreen) {
    if (!comic) return;
    if (fullscreen.from === 'viewer' && !keepFullscreen) fullscreen.set(false);
    if (panel.matches(':popover-open')) panel.hidePopover();
    flush();
    shelf.close();
    comic = null;
    images = [];
    pages.replaceChildren();
    box.hidden = true;
    prompt.hidden = true;
  }

  // ---------- 閱讀紀錄 ----------
  let pending = false;
  function record() {
    const series = comic.series ? comic.series.parent + '/*' : comic.path;
    data.history = data.history.filter(h => h.video || !(h.root === comic.root && (h.series === series || h.path === comic.path)));
    data.history.unshift({
      root: comic.root, series, path: comic.path, page, pages: comic.urls.length, thumb: comic.thumb,
      name: comic.series ? comic.series.name : comic.name, chapter: comic.series ? comic.name : '', at: Date.now(),
    });
    data.history.length = Math.min(data.history.length, historyLimit);
    pending = true;
    save('history', 400);
  }
  function flush() { if (pending) { pending = false; save('history'); } }

  // ---------- 排版 ----------
  function showSettings() {
    const vertical = mode() === 'vertical', p = position();
    box.style.setProperty('--width', (fill() === 'width' ? 100 : width()) + '%');
    box.classList.toggle('fill-height', vertical && fill() === 'height');
    $('#r-wheel').checked = wheelOn();
    $('#r-single').checked = !vertical;
    $('#r-resume').checked = resuming();
    $('#r-width').min = vertical ? 20 : 40;
    $('#r-width').max = 100;
    $('#r-width').value = shownWidth();
    $('#r-width-value').textContent = shownWidth() + '%';
    $('#r-fill-width').classList.toggle('picked', fill() === 'width');
    $('#r-fill-height').classList.toggle('picked', fill() === 'height');
    $('#r-center').classList.toggle('picked', !p);
    $('#r-position-box').hidden = vertical;
    $('#r-position').value = p;
    $('#r-position-value').textContent = p ? tr(p < 0 ? '往上 {0}%' : '往下 {0}%', Math.abs(p)) : '0%';
  }

  function layout() {
    const vertical = mode() === 'vertical';
    box.classList.toggle('vertical', vertical);
    box.classList.toggle('single', !vertical);
    if (vertical) box.classList.remove('idle');
    showSettings();
    prompt.hidden = true;
    images = [];
    lazy.disconnect();
    if (vertical) buildVertical(); else show(page);
    if (!panel.matches(':popover-open') && !shelf.focused) pages.focus({ preventScroll: true });
  }

  function image(index) {
    const img = el('img', { alt: tr('第 {0} 頁', index + 1), draggable: false });
    img.dataset.index = index;
    return img;
  }
  function broken(index) {
    return el('div', { className: 'broken', textContent: tr('第 {0} 頁無法顯示，圖片可能損壞或已經移動。', index + 1) });
  }

  // 直式
  const lazy = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      lazy.unobserve(e.target);
      if (comic && e.target.isConnected) load(e.target); // 通知晚到時，漫畫可能已經關掉或換了一部
    }
  }, { root: pages, rootMargin: '250% 0px' });

  function load(img) {
    const index = Number(img.dataset.index);
    img.onload = () => { img.classList.add('ready'); if (anchored) align(); };
    img.onerror = () => { const b = broken(index); img.replaceWith(b); images[index] = b; if (anchored) align(); };
    img.src = comic.urls[index];
  }

  // 上一話、返回目錄、下一話
  function choices() {
    const { prev, next } = comic.near;
    return [
      el('button', { textContent: tr('上一話'), title: prev?.n || '', disabled: !prev, onclick: () => chapter(-1) }),
      el('button', { textContent: tr('返回目錄'), onclick: close }),
      el('button', { textContent: tr('下一話'), title: next?.n || '', disabled: !next, onclick: () => chapter(1) }),
    ];
  }
  function endButtons() {
    return el('div', { className: 'end' }, ...choices());
  }

  function buildVertical() {
    images = comic.urls.map((_, i) => comic.ready[i] || image(i));
    pages.replaceChildren(...images, endButtons());
    jump(page, offset);
    images.forEach(img => { if (!img.src) lazy.observe(img); });
  }

  function align() { pages.scrollTop = images[page].offsetTop + offset * images[page].offsetHeight; }
  // 分頁用：看到哪裡
  function place() {
    if (!comic) return null;
    const img = mode() === 'vertical' && images[page];
    return { comic: true, path: comic.path, page, offset: img?.offsetHeight ? (pages.scrollTop - img.offsetTop) / img.offsetHeight : 0 };
  }
  // 畫面正中間是那一頁的哪裡。視窗大小或圖片寬度改變時，讓同一個地方留在中間
  let center = null;
  function recenter() {
    const img = images[page];
    if (center?.page === page && img.offsetHeight) offset = center.part - pages.clientHeight / 2 / img.offsetHeight;
    anchored = true;
    align();
  }
  function jump(index, part = 0) {
    center = null;
    offset = part;
    setPage(index);
    anchored = true;
    align();
  }

  pages.addEventListener('scroll', () => {
    if (!comic || mode() !== 'vertical' || anchored) return;
    // 二分搜尋畫面中央是哪一頁
    const middle = pages.scrollTop + pages.clientHeight / 2;
    let low = 0, high = images.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (images[mid].offsetTop <= middle) low = mid; else high = mid - 1;
    }
    if (low !== page) setPage(low);
  });
  // 要在上面那個後面，page 才是現在的
  pages.addEventListener('scroll', () => {
    const img = comic && mode() === 'vertical' && images[page];
    if (!img?.offsetHeight) return;
    center = pages.scrollTop < 2 ? null : { page, part: (pages.scrollTop + pages.clientHeight / 2 - img.offsetTop) / img.offsetHeight };
  });
  for (const type of ['wheel', 'pointerdown', 'touchstart']) pages.addEventListener(type, () => { anchored = false; }, { passive: true });

  function setPage(index) {
    page = index;
    $('#r-page').value = index;
    record();
  }

  // 單頁：前後幾頁先載入，翻頁時才不會閃黑
  function preload(index) {
    if (index < 0 || index >= comic.urls.length) return null;
    if (!images[index] && comic.ready[index]) images[index] = comic.ready[index];
    if (!images[index]) {
      const img = image(index);
      img.src = comic.urls[index];
      images[index] = img;
    }
    return images[index];
  }

  // 大張的圖片換上去時，瀏覽器要花時間解壓縮和縮小。所以先在背後做好剛好符合畫面大小的一張（sharp），翻頁時直接蓋在圖片上
  const pixels = img => {
    const w = pages.clientWidth, h = pages.clientHeight, ratio = img.naturalHeight / img.naturalWidth, whole = Math.min(w, h / ratio);
    const imageWidth = fill() === 'width' ? w : fill() === 'height' ? whole : w * width() / 100;
    return { w: Math.round(imageWidth * devicePixelRatio), h: Math.round(imageWidth * ratio * devicePixelRatio) };
  };
  const fits = (img, { w, h } = pixels(img)) => img.sharp?.width === w && img.sharp.height === h;
  async function sharpen(index) {
    const img = images[index], owner = comic;
    if (!img || /\.gif\?/i.test(img.src)) return; // 會動的圖要用原本的
    try {
      await img.decode();
      const stale = () => comic !== owner || mode() !== 'single' || images[index] !== img;
      if (stale()) return;
      const { w, h } = pixels(img), size = w + 'x' + h;
      if (w >= img.naturalWidth || img.making === size || fits(img, { w, h })) return; // 小圖本來就很快
      img.making = size;
      const bitmap = await createImageBitmap(await (await fetch(img.src)).blob(), { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
      if (stale() || img.making !== size) return bitmap.close();
      const canvas = el('canvas', { width: w, height: h });
      canvas.getContext('bitmaprenderer').transferFromImageBitmap(bitmap);
      img.sharp = canvas;
    } catch { /* 做不出來就用原本的圖片 */ } finally { img.making = ''; }
  }
  const around = [1, 2, -1, 3];
  let sharpTimer, swapTimer;
  function sharpenAround() {
    clearTimeout(sharpTimer);
    sharpTimer = setTimeout(async () => {
      const start = page;
      for (const by of around) { if (!comic || page !== start) return; await sharpen(start + by); }
    }, 30);
  }

  // 單頁的大小和位置。圖片比畫面高時，滾輪可以上下移動
  let shown = null, top = 0, room = 0;
  function fit(img = shown) {
    shown = img;
    if (!img?.naturalWidth) return;
    const w = pages.clientWidth, h = pages.clientHeight, ratio = img.naturalHeight / img.naturalWidth;
    const whole = Math.min(w, h / ratio), imageWidth = fill() === 'width' ? w : fill() === 'height' ? whole : w * width() / 100, imageHeight = imageWidth * ratio;
    room = Math.max(0, imageHeight - h);
    top = (h - imageHeight) / 2 + position() / 100 * h;
    if (room) top = Math.max(-room, Math.min(0, top));
    Object.assign(img.style, { width: imageWidth + 'px', height: imageHeight + 'px', left: (w - imageWidth) / 2 + 'px', top: top + 'px' });
    const cover = $('canvas', pages);
    if (cover && !fits(img)) { cover.remove(); img.style.visibility = ''; } // 視窗大小或寬度改了，先用原本的圖
    else if (cover) {
      // 對齊螢幕的像素才清楚
      const snap = x => Math.round(x * devicePixelRatio) / devicePixelRatio;
      Object.assign(cover.style, { width: cover.width / devicePixelRatio + 'px', height: cover.height / devicePixelRatio + 'px', left: snap((w - imageWidth) / 2) + 'px', top: snap(top) + 'px' });
    }
    if (panel.matches(':popover-open')) showSettings();
    sharpenAround();
  }
  function pan(delta) {
    top = Math.max(-room, Math.min(0, top - delta));
    shown.style.top = top + 'px';
    const cover = $('canvas', pages);
    if (cover) cover.style.top = top + 'px';
  }

  async function show(index) {
    const token = ++turnToken, owner = comic;
    setPage(index);
    prompt.hidden = true;
    const img = preload(index);
    let ok = true;
    const quick = img.naturalWidth && fits(img);
    if (!quick && !img.classList.contains('ready')) { // 已經讀好的就不要等，馬上換上去
      try { await img.decode(); img.classList.add('ready'); } catch { ok = img.complete && img.naturalWidth > 0; }
    }
    if (token !== turnToken || comic !== owner || mode() !== 'single') return;
    clearTimeout(swapTimer);
    img.style.visibility = quick ? 'hidden' : '';
    if (quick) pages.replaceChildren(img, img.sharp); else pages.replaceChildren(ok ? img : broken(index));
    // WebP 和 AVIF 可能是會動的，停下來看時換回原本的圖
    if (quick && /\.(webp|avif)\?/i.test(img.src)) swapTimer = setTimeout(async () => {
      try { await img.decode(); } catch { return; }
      if (img.parentNode && shown === img) { img.style.visibility = ''; requestAnimationFrame(() => requestAnimationFrame(() => { if (shown === img) img.sharp?.remove(); })); }
    }, 400);
    pages.scrollTop = room = 0;
    fit(ok ? img : null);
    for (const by of around) preload(index + by);
    images.forEach((_, i) => { if (Math.abs(i - index) > 4) delete images[i]; });
  }

  // ---------- 翻頁 ----------
  function turn(step) {
    if (!prompt.hidden) {
      if (Number(prompt.dataset.step) === step) return;
      prompt.hidden = true;
      return;
    }
    const target = page + step;
    if (target >= 0 && target < comic.urls.length) {
      if (mode() === 'vertical') jump(target); else show(target);
      return;
    }
    finish(step);
  }

  // 已經到頭或到尾：詢問要去哪裡。明顯的那個按鈕就是按 Enter 會做的事
  function finish(step) {
    const { prev, next } = comic.near;
    if (step < 0 && !prev) return;
    const buttons = choices(), main = buttons[step < 0 ? 0 : next ? 2 : 1];
    main.className = 'main';
    // 往回翻到同一系列的上一話，從最後一頁接著看
    if (step < 0 && prev.p === comic.series?.prev) main.onclick = () => chapter(-1, Infinity);
    prompt.replaceChildren(...buttons);
    prompt.dataset.step = step;
    prompt.hidden = false;
  }

  function chapter(step, at) {
    const target = step > 0 ? comic.near.next : comic.near.prev;
    if (target) library.openComic(target.p, at);
  }

  // 點旁邊關閉設定或提示框時，不要同時翻頁
  let closing = false;
  pages.addEventListener('pointerdown', () => {
    closing = !!$(':popover-open') || !prompt.hidden;
    prompt.hidden = true;
  });
  pages.addEventListener('click', e => {
    if (closing) { closing = false; return; }
    if (mode() === 'single' && !e.target.closest('button')) turn(1);
  });
  box.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (mode() === 'single' && !e.target.closest('#tools, #prompt, #shelf')) turn(-1);
  });

  let wheelSum = 0, wheelAt = 0, wheelPause = 0;
  pages.addEventListener('wheel', e => {
    if (mode() !== 'single') { if (e.deltaY) hideTools(); return; }
    e.preventDefault();
    const now = performance.now();
    // 圖片比畫面高時，先捲到邊緣才翻頁
    if (room && (e.deltaY > 0 ? top > -room + 2 : top < -2)) { pan(e.deltaY); wheelSum = 0; wheelPause = now + 250; return; }
    if (!wheelOn()) return;
    if (now < wheelPause) return;
    // 觸控板一次滑動會送出很多小訊號，累積夠了才翻一頁
    if (now - wheelAt > 250) wheelSum = 0;
    wheelAt = now;
    wheelSum += e.deltaY;
    if (Math.abs(wheelSum) < 50) return;
    turn(wheelSum > 0 ? 1 : -1);
    wheelSum = 0;
    wheelPause = now + 120;
  }, { passive: false });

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
