  // ---------- 影片事件 ----------
  on('loadedmetadata', opened);
  function opened() {
    if (Number.isFinite(video.duration)) covers.remember(now.thumb, video.duration);
    showTime();
    const { root, path } = now;
    // 稍等一下，不要和剛開始播放的影片搶硬碟
    if (!isAudio(path)) setTimeout(() => { if (now?.path === path) host.call('keyframes', { root, path }).then(times => { if (now?.path === path) keyframes = times; }).catch(() => {}); }, 400);
    // 有聲音但沒有畫面：影像格式不支援
    if (!video.videoWidth && !isAudio(now.path)) broken();
  }
  on('seeked', () => {
    if (performance.now() - askedAt > 250) slow = true;
    askedAt = NaN;
    if (wanted !== null) seekTo(wanted);
  });
  on('timeupdate', () => {
    showTime();
    checkSound();
    if (Date.now() - savedAt > 5000) record();
  });
  on('error', () => broken());
  on('ended', () => {
    record();
    if (!$('#v-next').disabled) step(1); else wake();
  });
  for (const event of ['play', 'pause']) on(event, () => {
    showPlay();
    if (video.paused && !video.ended) record();
    if (!hush) wake();
    hush = false;
  });
  const label = (button, text) => { button.title = button.ariaLabel = text; };
  function showPlay() {
    box.classList.toggle('paused', video.paused);
    label($('#v-play'), video.paused ? tr('播放 (空白鍵)') : tr('暫停 (空白鍵)'));
  }
  function showVolume() {
    const level = video.muted ? 0 : video.volume, button = $('#v-mute');
    button.className = !level ? 'muted' : level < 0.5 ? 'low' : '';
    label(button, level ? tr('靜音 (M)') : tr('取消靜音 (M)'));
    $('#v-volume').value = level;
    $('#v-volume').style.setProperty('--at', level * 100 + '%');
  }
  on('volumechange', () => {
    showVolume();
    data.settings.volume = video.volume;
    data.settings.muted = video.muted;
    save('settings', 300);
  });
  // 常見於 MKV、AVI 的 AC3、DTS 音軌：畫面正常但沒有聲音
  let soundChecked = '', playedFrom = 0;
  on('playing', () => { playedFrom = video.currentTime; });
  function checkSound() {
    if (soundChecked === now.thumb || video.currentTime - playedFrom < 2 || video.webkitAudioDecodedByteCount === undefined) return;
    soundChecked = now.thumb;
    if (!video.webkitAudioDecodedByteCount) toast(tr('這部影片沒有聲音，或聲音格式無法在這裡播放'), tr('用電腦的播放器開啟'), openExternal);
  }
  function openExternal() {
    if (now) host.call('openExternal', { root: now.root, path: now.path }).then(close, e => toast(e.message));
  }
  // 音樂沒有畫面，改成顯示專輯封面；沒有封面就顯示音符
  function showSound() {
    const on = isAudio(now.path), img = $('#sound img');
    $('#sound').hidden = !on;
    $('#v-cover').hidden = on;
    img.hidden = true;
    img.onload = () => { img.hidden = false; };
    if (on) img.src = covers.coverUrl(now.thumb); else img.removeAttribute('src');
  }
  // 同樣是 MP4，裡面的影像格式可能不同
  const reasons = {
    hevc: '這部影片的影像格式是 HEVC（H.265）。要裝 Windows 的「HEVC 視訊延伸模組」才能在這裡播放。按下面的按鈕會打開 Microsoft Store，在那裡按「取得」或「安裝」，裝好後重新打開這個程式。',
    h264: '這部影片的影像格式是 10 位元的 H.264，這裡無法播放。',
  };
  function broken() {
    const { root, path } = now, reason = $('#v-reason');
    reason.textContent = tr('可能是影片的格式不支援，或檔案已經損壞。');
    $('#v-chrome').hidden = $('#v-hevc').hidden = true;
    host.call('videoFormat', { root, path }).then(kind => {
      if (now?.path !== path) return;
      if (reasons[kind]) reason.textContent = tr(reasons[kind]);
      $('#v-hevc').hidden = kind !== 'hevc';
      $('#v-chrome').hidden = kind !== 'hevc' || !/\.(mp4|m4v)$/i.test(path); // 其他檔案 Chrome 會變成下載
    }).catch(() => {});
    video.pause();
    $('#broken').hidden = false;
    wake();
  }
  function showTime() {
    const total = Number.isFinite(video.duration) ? video.duration : 0;
    seek.max = total;
    if (!seeking) seek.value = position();
    seek.style.setProperty('--at', (total ? seek.value / total * 100 : 0) + '%');
    $('#v-time').textContent = `${clock(seek.value)} / ${clock(total)}`;
  }

