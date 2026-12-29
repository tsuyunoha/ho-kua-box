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

