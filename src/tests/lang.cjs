// 檢查每一種語言的翻譯是否齊全，也找出已經用不到的。用法：node lang.cjs
const fs = require('fs'), path = require('path');
const web = path.join(__dirname, '../../app/web'), core = path.join(__dirname, '../Core');
const read = (dir, ext) => fs.readdirSync(dir).filter(f => f.endsWith(ext)).map(f => fs.readFileSync(path.join(dir, f), 'utf8'));
const parts = fs.readdirSync(web).filter(f => f.endsWith('.js.parts')).map(f => read(path.join(web, f), '.js').join(''));
const js = read(web, '.js').concat(parts).join('\n'), html = fs.readFileSync(path.join(web, 'index.html'), 'utf8').replace(/<!--.*?-->/gs, ''), han = /[\u3400-\u9fff]/;
const used = new Set();
const unescape = s => new Function('return "' + s.replace(/\\'/g, "'").replace(/"/g, '\\"').replace(/\\\\"/g, '\\"') + '"')();
for (const line of js.split('\n')) for (const m of line.replace(/^\s*(\/\/|\/\*).*|\s\/\/ .*$/g, '').matchAll(/'((?:[^'\\]|\\.)*)'/g)) if (han.test(m[1])) used.add(unescape(m[1]));
for (const m of html.matchAll(/>([^<]+)<|"([^"]*)"/g)) { const t = (m[1] ?? m[2]).trim(); if (han.test(t)) used.add(t); }
for (const text of read(core, '.cs')) for (const m of text.matchAll(/(?:Exception\(|Fail\([^;]*?|error = |return |\?\? |, )\$?"((?:[^"\\]|\\.)*)"/g)) if (han.test(m[1])) used.add(unescape(m[1]).split('（')[0]);
const skip = new Set(['繁體中文', '日本語', '思源黑體', '思源宋體', '朱古力黑體', '仙人掌明體', '昭源環方', '粉圓體', '霞鶩文楷', '芫荽', '書籤', '逾時', '無法讀取影片']);
const lang = { words: {} };
for (const f of read(path.join(web, 'lang'), '.js')) new Function('lang', f)(lang);
let bad = false;
for (const [id, words] of Object.entries(lang.words)) {
  const missing = [...used].filter(t => !skip.has(t) && !(t in words)), extra = Object.keys(words).filter(t => han.test(t) && !used.has(t));
  if (missing.length || extra.length) { bad = true; console.log(id, JSON.stringify({ missing, extra }, null, 1)); }
}
if (!bad) console.log('翻譯齊全');
process.exitCode = bad ? 1 : 0;
