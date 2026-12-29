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

