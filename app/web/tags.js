'use strict';
// 標籤：一部漫畫、一部影片或一個資料夾可以有很多個。沒有任何項目使用的標籤會自動消失
const tags = (() => {
  const keyOf = i => [i.root, i.path, !!i.comic].join('|');
  let index = null; // 標籤很多時，畫面更新才不會變慢
  const entry = item => (index ||= new Map(data.tags.map(t => [keyOf(t), t]))).get(keyOf(item));
  const of = item => entry(item)?.tags || [];
  // 內建的標籤，看內容自動加上，不能改名或刪除。只在搜尋時出現，不存進 data.tags
  const kinds = { c: '漫畫', v: '影片' }, builtIn = Object.values(kinds);
  const isKind = name => builtIn.includes(name);
  // holds 是裡面有什麼：漫畫 c、影片 v，資料夾可能兩種都有
  const kindsOf = item => [...(item.comic ? 'c' : item.video ? 'v' : item.holds || '')].map(k => kinds[k]);
  const has = (item, name) => of(item).includes(name) || kindsOf(item).includes(name);
  const names = () => [...new Set(data.tags.flatMap(t => t.tags))].filter(n => !isKind(n)).sort((a, b) => a.localeCompare(b, lang.current, { numeric: true }));

  // 直接改過 data.tags 之後要呼叫
  function changed() {
    data.tags = data.tags.filter(t => t.tags.length);
    index = null;
    save('tags');
  }

  // 其他視窗改了標籤
  function reload() { index = null; }

  function toggle(item, name, on = !of(item).includes(name)) {
    let e = entry(item);
    if (!e) data.tags.push(e = { root: item.root, path: item.path, comic: !!item.comic, video: !!item.video, holds: item.holds, name: item.name, thumb: item.thumb, tags: [] });
    e.tags = e.tags.filter(t => t !== name);
    if (on) e.tags.push(name);
    changed();
    library.render();
  }

  // 選取多個時，一起加入或移除
  function setAll(items, name, on) {
    for (const item of items) {
      let e = entry(item);
      if (!e) {
        if (!on) continue;
        data.tags.push(e = { root: item.root, path: item.path, comic: !!item.comic, video: !!item.video, holds: item.holds, name: item.name, thumb: item.thumb, tags: [] });
        index.set(keyOf(item), e);
      }
      e.tags = e.tags.filter(t => t !== name);
      if (on) e.tags.push(name);
    }
    changed();
    library.render();
    toast(on ? tr('{0} 個項目已加入標籤「{1}」', items.length, name) : tr('已從選取的項目移除標籤「{0}」', name));
  }

  // 卡片下方的那一排
  function row(item) {
    const add = el('button', { className: 'add', textContent: '+', title: tr('新增標籤'), onclick: () => openMenu(add, [item]) });
    const line = el('div', { className: 'tags' }, ...of(item).map(name => el('span', { className: 'tag' },
      el('button', { className: 'go', textContent: name, title: tr('顯示有「{0}」標籤的項目', name), onclick: () => library.showTag(name) }),
      el('button', { textContent: '×', title: tr('移除標籤「{0}」', name), onclick: () => toggle(item, name, false) }))), add);
    if (of(item).length > 1) {
      const key = keyOf(item);
      const more = el('button', { className: 'more', textContent: '…', hidden: true, onclick: () => {
        if (!unfolded.delete(key)) unfolded.add(key);
        fold(line);
      } });
      add.before(more);
      line.item = key;
      sizes.observe(line);
    }
    return line;
  }

  // 標籤最多顯示兩行，按 … 展開或收回
  const unfolded = new Set();
  const sizes = new ResizeObserver(entries => requestAnimationFrame(() => {
    for (const { target, contentRect } of entries) {
      if (!target.isConnected || !contentRect.width || target.foldedAt === contentRect.width) continue;
      target.foldedAt = contentRect.width;
      fold(target);
    }
  }));
  function fold(line) {
    const chips = [...line.querySelectorAll('.tag')], more = $('.more', line), add = $('.add', line), open = unfolded.has(line.item);
    line.classList.add('unfolded'); // 量的時候要看得到全部
    for (const c of chips) { c.hidden = false; c.style.maxWidth = ''; }
    more.hidden = true;
    const fits = () => add.offsetTop - chips[0].offsetTop < chips[0].offsetHeight * 1.7;
    if (fits()) return;
    more.hidden = false;
    more.title = open ? tr('收起標籤') : tr('顯示全部標籤');
    more.setAttribute('aria-expanded', open);
    if (open) return;
    for (let i = chips.length - 1; i > 0 && !fits(); i--) {
      chips[i].style.maxWidth = 'calc(100% - 4.4rem)'; // 縮短一點就放得下時，先縮短，不要整個藏起來
      if (fits()) break;
      chips[i].hidden = true;
    }
    line.classList.remove('unfolded');
  }

  // ---------- 新增標籤的選單 ----------
  const menu = $('#tag-menu'), input = $('#tag-name');
  // mode：one 是一張卡片的 +；add、remove 是選取多個時的按鈕
  let items = [], mode = 'one';
  function openMenu(button, targets, kind = 'one') {
    items = targets;
    mode = kind;
    input.value = '';
    $('h3', menu).textContent = mode === 'one' ? items[0].name : mode === 'add' ? tr('把 {0} 個項目加入標籤', items.length) : tr('從 {0} 個項目移除標籤', items.length);
    $('#tag-new').hidden = mode === 'remove';
    list();
    if (!menu.matches(':popover-open')) menu.showPopover();
    settings.place(menu, button);
    if (mode !== 'remove') input.focus(); else chips()[0]?.focus();
  }
  // 方向鍵在標籤之間移動，Enter 和點擊一樣
  const chips = () => [...$('#tag-list').querySelectorAll('.go')];
  menu.addEventListener('keydown', e => {
    if (!/^Arrow/.test(e.key) || e.isComposing || e.ctrlKey || e.altKey || editing !== null) return;
    const all = chips(), at = all.indexOf(document.activeElement), typing = document.activeElement === input;
    if (typing && input.value && e.key !== 'ArrowDown') return; // 在文字裡移動游標
    e.preventDefault();
    document.body.classList.add('keyboard');
    if (!all.length) return;
    const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
    let next;
    if (at < 0) next = step > 0 ? all[0] : null;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') next = all[at + step];
    else {
      // 上下：移到隔壁那一排最靠近的標籤
      const box = b => b.getBoundingClientRect(), from = box(all[at]), middle = from.left + from.width / 2;
      const rest = all.filter(b => (box(b).top - from.top) * step > 4);
      const row = rest.length && box(step > 0 ? rest[0] : rest.at(-1)).top;
      const away = b => Math.abs(box(b).left + box(b).width / 2 - middle);
      next = rest.filter(b => Math.abs(box(b).top - row) < 4).sort((a, b) => away(a) - away(b))[0];
      if (!next && step < 0 && mode !== 'remove') next = input;
    }
    next?.focus();
    next?.scrollIntoView({ block: 'nearest' });
  });
  const same = (a, b) => a.normalize('NFKC').toLowerCase() === b.normalize('NFKC').toLowerCase();
  function list() {
    const text = input.value.trim(), all = names(), many = mode !== 'one';
    const count = new Map(); // 這些項目裡有幾個用了這個標籤
    for (const item of items) for (const name of of(item)) count.set(name, (count.get(name) || 0) + 1);
    const shown = mode === 'remove' ? all.filter(n => count.has(n)) : all.filter(n => n.normalize('NFKC').toLowerCase().includes(text.normalize('NFKC').toLowerCase()));
    editing = null;
    $('#tag-list').replaceChildren(...shown.map(name => {
      const has = count.get(name) || 0, on = mode !== 'remove' && has === items.length;
      const button = el('button', { className: 'go', textContent: (on ? '✓ ' : '') + name, title: name, onclick: e => {
        const at = chips().indexOf(button);
        if (many) { if (!on) setAll(items, name, mode === 'add'); } else toggle(items[0], name);
        list();
        // 用鍵盤選的就留在原本的位置，可以繼續選下一個
        if (!e.detail) (chips().find(b => b.title === name) || chips()[Math.min(at, chips().length - 1)])?.focus();
        else if (mode !== 'remove') input.focus();
      } });
      button.setAttribute('aria-pressed', on);
      if (many && has && !on) button.append(el('small', { textContent: ` ${has}/${items.length}` }));
      if (mode === 'remove') return el('span', { className: 'tag pick only' }, button);
      return editable(name, on, button, { hint: $('#tag-hint'), redraw: list, back: () => { if (menu.matches(':popover-open')) input.focus(); }, reopen });
    }));
    $('#tag-create').disabled = !text;
    $('#tag-hint').textContent = mode === 'remove' ? (shown.length ? tr('點一下就會從選取的項目移除。') : tr('選取的項目都沒有標籤。'))
      : !all.length ? tr('輸入名稱，按 Enter 就會加上。')
        : many ? tr('點一下就會全部加上，長按可以改名，按 × 刪除標籤。') : tr('點一下加上或取消，長按可以改名，按 × 刪除。');
  }

  // ---------- 改名、刪除（所有項目一起改） ----------
  // place 說明標籤列在哪裡：hint 說明文字、redraw 重畫清單、back 改完後游標回到哪裡、reopen 詢問視窗關閉後再打開
  let editing = null;
  function editable(name, on, button, place) {
    const chip = el('span', { className: 'tag pick' + (on ? ' picked' : '') }, button,
      el('button', { textContent: '×', title: tr('刪除標籤「{0}」', name), onclick: () => remove(name, place) }));
    button.onpointerdown = e => { if (e.button === 0) longPress(e, () => edit(chip, name, place)); };
    return chip;
  }
  function edit(chip, name, place) {
    const box = el('input', { className: 'tag-edit', value: name, maxLength: 30, spellcheck: false, autocomplete: 'off' });
    box.setAttribute('aria-label', tr('標籤名稱'));
    editing = name;
    const finish = saving => {
      if (editing !== name || !box.isConnected) return;
      const text = saving && clean(box.value);
      editing = null;
      place.redraw();
      if (text && text !== name) rename(name, text, place); else place.back();
    };
    box.onkeydown = e => {
      if (e.isComposing || !['Enter', 'Escape'].includes(e.key)) return;
      e.preventDefault(); // 按 Esc 只取消改名，不關閉選單
      e.stopPropagation();
      finish(e.key === 'Enter');
    };
    box.onblur = () => { if (document.hasFocus()) finish(true); }; // 點別的地方也會儲存
    chip.replaceWith(box);
    place.hint.textContent = tr('按 Enter 儲存，按 Esc 取消。');
    box.focus();
    box.select();
  }

  async function rename(from, text, place) {
    const to = names().find(n => n !== from && same(n, text)) || text;
    const wasOpen = place.hint.checkVisibility();
    if (reserved(text)) return place.reopen(wasOpen);
    if (names().includes(to) && !await organize.ask(tr('要合併到「{0}」嗎？', to), tr('已經有「{0}」這個標籤。合併後，有「{1}」的項目都會改成「{0}」，之後無法自動分開。', to, from), tr('合併'))) return place.reopen(wasOpen);
    replace(from, to);
    library.renameFilter(from, to);
    library.render();
    place.reopen(wasOpen);
  }

  async function remove(name, place) {
    const count = data.tags.filter(t => t.tags.includes(name)).length;
    if (await organize.ask(tr('確定要刪除標籤「{0}」嗎？', name), tr('有 {0} 個項目正在使用，刪除後都會拿掉這個標籤，無法復原。\n漫畫和影片檔案不會受影響。', count), tr('刪除標籤'))) {
      replace(name);
      library.render();
      toast(tr('已刪除標籤「{0}」', name));
    }
    place.reopen(true);
  }

  function replace(from, to) {
    for (const t of data.tags) if (t.tags.includes(from)) t.tags = [...new Set(t.tags.flatMap(n => (n !== from ? n : to || [])))];
    changed();
  }

  function reserved(text) {
    const kind = builtIn.find(k => same(k, text) || same(tr(k), text));
    if (kind) toast(tr('「{0}」是內建的標籤，會自動加上', tr(kind)));
    return !!kind;
  }

  // 詢問視窗會關掉選單，回答後再打開
  function reopen(wanted) {
    const button = wanted && (mode === 'add' ? $('#tag-add') : library.cardOf(items[0])?.querySelector('.add'));
    if (button) openMenu(button, items, mode);
  }

  const clean = text => text.trim().replace(/\s+/g, ' ');
  function create() {
    const text = clean(input.value);
    if (!text || reserved(text)) return;
    const name = names().find(n => same(n, text)) || text; // 已經有的就用原本的寫法
    if (mode === 'add') setAll(items, name, true); else toggle(items[0], name, true);
    input.value = '';
    list();
    input.focus();
  }
  input.oninput = list;
  input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); create(); } };
  $('#tag-create').onclick = create;
  menu.addEventListener('toggle', e => { if (e.newState === 'closed' && document.activeElement === document.body) library.focusTagged(items[0]); });

  return { get editing() { return editing; }, editable, same, of, has, kinds, kindsOf, isKind, names, row, openMenu, changed, reload, keyOf };
})();
