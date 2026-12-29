  // ---------- 影片的畫質和檔案大小 ----------
  // 畫質要打開檔案才知道，所以看到卡片時才問，問過就記住
  const asking = new Map(); // 影片代號 → 相對路徑
  function askResolution({ t, p }) {
    if (codeOf(t) in data.resolutions || isAudio(p)) return;
    if (!asking.size) setTimeout(tellResolutions, 60);
    asking.set(codeOf(t), p);
  }
  async function tellResolutions() {
    const items = [...asking].map(([key, path]) => ({ key, path }));
    asking.clear();
    await findResolutions(current?.root, items);
  }
  async function findResolutions(root, items) {
    const found = root ? await host.call('resolutions', { root, items }).catch(() => ({})) : {};
    if (!Object.keys(found).length) return;
    Object.assign(data.resolutions, found);
    if (!saveTimers.resolutions) save('resolutions', 1500); // 背景會一直有新的，不要每次都重新計時
    for (const badge of document.querySelectorAll('.badge.resolution')) badge.textContent = data.resolutions[badge.dataset.code] || '';
  }
  function sizeText(bytes) {
    const mb = bytes / 1048576, gb = mb / 1024;
    return gb >= 1 ? gb.toFixed(gb < 10 ? 2 : 1) + ' GB' : (mb < 10 ? Math.max(mb, 0.1).toFixed(1) : Math.min(Math.round(mb), 1023)) + ' MB';
  }

  // ---------- 卡片 ----------
  function card({ key, name, sub, badge, folder, cover, size, open, corner, item, tagged, place = tagged }) {
    const id = JSON.stringify([key, name, sub, badge, folder, cover?.key, size]);
    let node = cards.get(id);
    if (!node) {
      const box = el('div', { className: folder ? 'cover folder' : 'cover' });
      if (place.video) box.append(el('i'));
      if (cover?.key) box.append(covers.image(cover));
      if (folder) box.append(el('div', { className: 'strip' }, el('i'), el('b', { textContent: folder.count ?? '' })));
      else {
        const label = el('span', { className: 'badge', textContent: badge || '', hidden: !badge });
        label.dataset.key = cover?.key || '';
        box.append(label);
      }
      if (isAudio(place.path || '')) box.classList.add('sound');
      if (place.video) box.classList.add('film');
      if (size) {
        const resolution = el('span', { className: 'badge resolution', textContent: data.resolutions[codeOf(cover.key)] || '' });
        resolution.dataset.code = codeOf(cover.key);
        box.append(el('div', { className: 'details' }, resolution, el('span', { className: 'badge size', textContent: sizeText(size) })));
      }
      // 只有封面可以點；文字在按鈕外面，才能用滑鼠反白
      node = el('div', { className: folder ? 'card of-folder' : 'card' }, el('button', { className: 'open', title: name }, box),
        el('div', { className: 'name', textContent: name, title: name }));
      if (item && organize.canPick(item)) editable(node, name);
      node.firstChild.setAttribute('aria-label', name);
      if (sub) node.append(el('div', { className: 'sub', textContent: sub, title: sub }));
      if (cover?.key) seen.observe(node);
    }
    node.nav = key;
    node.item = item; // 可以選取的項目；觀看紀錄沒有
    node.holds = place.comic ? 'c' : place.video ? 'v' : place.holds;
    node.firstChild.onclick = e => { if (!item || !organize.click(node, e)) open(); };
    node.onpointerdown = e => { if (item && e.button === 0 && e.target.closest('.open')) { early?.(0); organize.press(node, e); } };
    tabs.onMiddle(node, () => tabs.open({ ...place, name }));
    node.oncontextmenu = e => cardMenu(e, place, true);
    const early = item?.m && (wait => { if (!document.body.classList.contains('selecting')) player.expect(item, current, wait); });
    node.firstChild.onpointerenter = early ? () => early(120) : null;
    node.firstChild.onfocus = early ? () => { if (document.body.classList.contains('keyboard')) early(200); } : null;
    node.firstChild.onpointerleave = node.firstChild.onblur = early ? () => player.forget(item.p) : null;
    organize.paint(node);
    node.tagged = tagged;
    node.querySelector('.mark')?.remove();
    node.querySelector('.tags')?.remove();
    node.append(tags.row(tagged));
    if (corner) node.append(corner);
    nextCards.set(id, node);
    return node;
  }
  let nextCards = new Map();

