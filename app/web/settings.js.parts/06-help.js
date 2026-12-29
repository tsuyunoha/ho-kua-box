  // ---------- 快捷鍵說明 ----------
  function tables() {
    return keys.map(([group, rows]) => el('table', { className: 'keys' },
      el('tr', {}, el('th', { colSpan: 2, textContent: tr(group) })),
      ...rows.map(([names, text]) => el('tr', {},
        el('td', {}, ...names.flatMap(n => [el('kbd', { textContent: tr(n) }), ' '])), el('td', { textContent: tr(text) })))));
  }
  const tip = $('#help-tip'), dialog = $('#help-dialog'), button = $('#help');
  $('div', dialog).append(el('div', { className: 'groups' }));
  const hideTip = () => { tip.hidden = true; };
  const showTip = () => { tip.hidden = false; place(tip, button); };
  button.onmouseenter = showTip;
  button.onmouseleave = button.onblur = hideTip;
  button.onfocus = () => { if (document.body.classList.contains('keyboard')) showTip(); }; // 用方向鍵選到時，和滑鼠指著一樣
  function help() { hideTip(); dialog.showModal(); }
  button.onclick = help;
  $('#help-close').onclick = () => dialog.close();
  dialog.onmousedown = e => { if (e.target === dialog) dialog.close(); }; // 點說明框以外的地方

  return { apply, reload, upgrade, setOwn, help, menuKey, place };
})();
