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

