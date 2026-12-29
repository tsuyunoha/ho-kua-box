  // ---------- 開啟、關閉 ----------
  function open(node, from, { at = 0, paused = false, quiet = false, ready } = {}) {
    const prepared = takeEarly(node, from);
    if (!at) ready ||= prepared; else if (prepared) release(prepared);
    const first = !now;
    if (now) record();
    if (chosen === now?.path) chosen = chosen && node.p; // 選擇框原本在這一部，就跟著走
    $('#toast').hidden = true;
    covers.pause(true);
    now = { root: from.root, id: from.id, path: node.p, thumb: node.t, name: node.n };
    box.hidden = false;
    $('#broken').hidden = true;
    keyframes = [];
    wanted = null;
    slow = false;
    askedAt = NaN;
    showSound();
    $('#v-title').textContent = node.n;
    replace(ready || load(covers.videoUrl(from.id, node.p), at));
    video.volume = data.settings.volume ?? 1;
    video.muted = !!data.settings.muted;
    video.playbackRate = video.defaultPlaybackRate = speed;
    if (paused) showPlay(); else start();
    showTime();
    showVolume();
    if (placed && placed !== folder()) keepPlace();
    refresh();
    const listOpen = !first && box.classList.contains('list');
    showList(listOpen); // 換影片時清單維持原狀
    if (listOpen && !panel.matches(':hover')) $('.now', panel)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    wake();
    hush = quiet && !paused;
    if (quiet) box.classList.add('idle');
    if (video.error) broken(); else if (video.readyState) opened();
    video.focus();
    tabs.refresh();
  }
  // 換影片時，上一部的播放會被中斷，這不是錯誤
  const start = () => video.play().catch(() => {});

  function close() {
    const closed = now, at = place();
    leave();
    library.returnFromVideo(closed, at);
  }
  // 收起播放畫面，全螢幕維持不變
  function leave() {
    if (!now) return;
    record();
    $('#toast').hidden = true;
    if (speeds.matches(':popover-open')) speeds.hidePopover();
    keepPlace();
    now = chosen = null;
    gone.clear();
    box.querySelectorAll('video').forEach(release);
    box.prepend(video = el('video', { id: 'video', tabIndex: -1 }));
    box.hidden = true;
    seen.disconnect();
    $('#list-items').replaceChildren();
    listed = '';
    clearTimeout(idleTimer);
    covers.pause(false);
  }

  function step(by) {
    const next = list()[index() + by];
    if (index() >= 0 && next) open(next, library.current);
  }

  // 清單，以及媒體庫有變動時的更新。內容沒變就不重做，捲動的位置才不會跑掉
  let listed = '';
  function refresh() {
    const known = new Set(library.siblings(now.path).map(n => n.p));
    for (const path of gone) if (!known.has(path)) gone.delete(path);
    const items = list(), at = index();
    $('#v-prev').disabled = at <= 0;
    $('#v-next').disabled = at < 0 || at >= items.length - 1;
    const text = JSON.stringify([now.root, items.map(n => [n.p, n.t])]);
    if (text !== listed) {
      listed = text;
      seen.disconnect();
      $('#list-items').replaceChildren(...items.map(n => {
        const img = covers.image({ key: n.t, path: n.p, root: now.root });
        const cover = el('div', { className: 'cover' }, img), badge = el('span', { className: 'badge resolution', textContent: data.resolutions[codeOf(n.t)] || '' });
        badge.dataset.code = codeOf(n.t);
        cover.append(badge);
        return el('button', { item: n, title: n.n, oncontextmenu: e => library.cardMenu(e, { root: now.root, path: n.p, video: true }), onclick: () => { chosen &&= n.p; if (n.p !== now.path) open(n, library.current); else mark(); } },
          cover, el('div', { className: 'name', textContent: n.n }));
      }));
    }
    [...$('#list-items').children].forEach((b, i) => b.classList.toggle('now', i === at));
    mark();
    if (box.classList.contains('list')) loadList();
  }

  // ---------- 觀看紀錄 ----------
  function record() {
    if (!video.duration || !Number.isFinite(video.duration) || video.startAt) return;
    savedAt = Date.now();
    const { root, path, thumb, name } = now;
    data.history = data.history.filter(h => !(h.video && (codeOf(h.thumb) === codeOf(thumb) || h.root === root && h.path === path)));
    data.history.unshift({ video: true, root, path, thumb, name, time: Math.floor(video.currentTime), duration: Math.round(video.duration), at: Date.now() });
    data.history.length = Math.min(data.history.length, historyLimit);
    save('history');
  }

