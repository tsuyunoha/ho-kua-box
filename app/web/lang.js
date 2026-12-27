'use strict';
// 多國語言。程式裡直接寫繁體中文，其他語言在 lang/ 裡用中文對照；找不到就顯示中文
const lang = (() => {
  const list = [{ id: 'zh-Hant', name: '繁體中文' }, { id: 'ja', name: '日本語' }, { id: 'ko', name: '한국어' }, { id: 'en', name: 'English' }];
  const words = {};
  let current = 'zh-Hant';

  // 記住 index.html 裡原本的中文
  const han = /[\u3400-\u9fff]/, fixed = [];
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.currentNode; node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.data.trim();
      if (han.test(text)) fixed.push(t => { node.data = t(text); });
    } else for (const { name, value } of node.attributes) if (han.test(value)) fixed.push(t => node.setAttribute(name, t(value)));
  }

  // 選過的語言；從舊版更新的維持中文；第一次用就看 Windows 的語言
  function choose(settings) {
    if (list.some(l => l.id === settings.language)) return settings.language;
    if (Object.keys(settings).length) return 'zh-Hant';
    const system = navigator.language.slice(0, 2);
    return system === 'zh' ? 'zh-Hant' : list.some(l => l.id === system) ? system : 'en';
  }

  function set(id) {
    current = id;
    document.documentElement.lang = id;
    for (const update of fixed) update(tr);
    api.onchange?.();
  }

  // {0}、{1} 會換成後面的值。翻譯是 [單數, 複數] 時看第一個值
  function tr(text, ...values) {
    let found = words[current]?.[text] ?? text;
    if (Array.isArray(found)) found = found[values[0] === 1 ? 0 : 1];
    return found.replace(/\{(\d)\}/g, (_, i) => values[i]);
  }
  // 程式回報的錯誤，括號裡可能有 Windows 給的說明
  function trError(text) {
    const m = /^(.+?)（(.*)）$/s.exec(text);
    return m ? `${tr(m[1])} (${m[2]})` : tr(text);
  }

  const api = { list, words, choose, set, tr, trError, get current() { return current; } };
  return api;
})();
const { tr, trError } = lang;
