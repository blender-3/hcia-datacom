// webapp/build.mjs —— 零依赖静态站生成器
// 用法：node build.mjs
// 读 content/*.md → 生成 site/index.html + site/entries/*.html
// 注意：site/assets/style.css 是静态资产，不由本脚本生成（直接改它即可）
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const CONTENT_DIR = join(ROOT, 'content');
const SITE_DIR = join(ROOT, 'site');
const ENTRIES_DIR = join(SITE_DIR, 'entries');

/* ---------- 工具 ---------- */
function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inline(s) {
  s = s.replace(/`([^`]+)`/g, (_, c) => '<code>' + esc(c) + '</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  return s;
}

/* ---------- 迷你 Markdown 渲染 ---------- */
function renderMd(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let para = [];
  let listType = null;
  const listItems = [];

  const flushPara = () => {
    if (para.length) {
      out.push('<p>' + para.map(l => inline(esc(l))).join('<br>') + '</p>');
      para = [];
    }
  };
  const flushList = () => {
    if (!listType) return;
    const tag = listType === 'ul' ? 'ul' : 'ol';
    out.push(`<${tag}>` + listItems.map(it => '<li>' + inline(esc(it)) + '</li>').join('') + `</${tag}>`);
    listType = null; listItems.length = 0;
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();

    // 代码块（html 块原样输出，其余按代码展示）
    if (t.startsWith('```')) {
      flushPara(); flushList();
      const info = t.slice(3).trim();
      const buf = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) { buf.push(lines[i]); i++; }
      i++;
      if (info === 'html') out.push(buf.join('\n'));
      else out.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>');
      continue;
    }

    // 表格
    if (t.startsWith('|')) {
      flushPara(); flushList();
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) { rows.push(lines[i].trim()); i++; }
      const cells = r => r.split('|').slice(1, -1).map(c => c.trim());
      const header = cells(rows[0]);
      const body = rows.slice(2).map(cells);
      out.push('<table><thead><tr>' + header.map(h => '<th>' + inline(esc(h)) + '</th>').join('') +
        '</tr></thead><tbody>' + body.map(r => '<tr>' + r.map(c => '<td>' + inline(esc(c)) + '</td>').join('') + '</tr>').join('') +
        '</tbody></table>');
      continue;
    }

    // 标题
    const h = t.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      flushPara(); flushList();
      const lvl = Math.min(h[1].length, 4);
      out.push(`<h${lvl}>` + inline(esc(h[2])) + `</h${lvl}>`);
      i++; continue;
    }

    // 分割线
    if (/^-{3,}$/.test(t)) { flushPara(); flushList(); out.push('<hr>'); i++; continue; }

    // 引用
    if (t.startsWith('>')) {
      flushPara(); flushList();
      const q = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        q.push(lines[i].trim().replace(/^>\s?/, '')); i++;
      }
      out.push('<blockquote>' + q.map(x => inline(esc(x))).join('<br>') + '</blockquote>');
      continue;
    }

    // 列表
    if (/^[-*]\s+/.test(t)) {
      flushPara();
      if (listType !== 'ul') { flushList(); listType = 'ul'; }
      listItems.push(t.replace(/^[-*]\s+/, '')); i++; continue;
    }
    const m = t.match(/^\d+\.\s+(.*)$/);
    if (m) {
      flushPara();
      if (listType !== 'ol') { flushList(); listType = 'ol'; }
      listItems.push(m[1]); i++; continue;
    }

    // 空行
    if (!t) { flushPara(); flushList(); i++; continue; }

    // 普通段落行
    flushList();
    para.push(line);
    i++;
  }
  flushPara(); flushList();
  return out.join('\n');
}

/* ---------- front matter ---------- */
function parseFrontMatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!m) throw new Error('缺少 front matter（--- 包围的元数据）');
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const mm = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (mm) meta[mm[1]] = mm[2].trim();
  }
  return { meta, body: raw.slice(m[0].length) };
}

/* ---------- 页面模板 ---------- */
function chipHtml(meta) {
  const pairs = [
    ['模块', meta.module], ['类型', meta.type],
    ['优先级', meta.priority], ['考纲', meta.exam_ref],
    ...(meta.animation && meta.animation !== '-' ? [['动画', meta.animation]] : []),
  ];
  return pairs.filter(([, v]) => v)
    .map(([k, v]) => `<span class="chip"><b>${esc(k)}</b> ${esc(v)}</span>`).join('');
}

function entryPage(meta, zhHtml, enHtml) {
  const title = meta.title_zh || meta.id || '词条';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · HCIA-Datacom 词条库</title>
<link rel="stylesheet" href="../assets/style.css">
</head>
<body class="entry-page">
<header class="topbar">
  <a class="back" href="../index.html">← 返回目录</a>
  <span class="doc-id">#${esc(meta.id || '')}</span>
  <button id="markwrong" class="wrongbtn" data-id="${esc(meta.id || '')}">标记错题</button>
</header>
<main>
  <h1 class="entry-title">${esc(title)}</h1>
  <p class="entry-en-title">${esc(meta.title_en || '')}</p>
  <div class="chips">${chipHtml(meta)}</div>
  <div class="langbar" role="tablist">
    <button class="on" data-lang="zh" role="tab">中文</button>
    <button data-lang="en" role="tab"${enHtml ? '' : ' disabled'}>English</button>
  </div>
  <article class="lang zh">${zhHtml}</article>
  <article class="lang en" hidden>${enHtml}</article>
</main>
<script>
(function () {
  var btns = Array.prototype.slice.call(document.querySelectorAll('.langbar button'));
  var arts = { zh: document.querySelector('article.zh'), en: document.querySelector('article.en') };
  btns.forEach(function (b) {
    b.addEventListener('click', function () {
      btns.forEach(function (x) { x.classList.toggle('on', x === b); });
      var l = b.dataset.lang;
      Object.keys(arts).forEach(function (k) { arts[k].hidden = (k !== l); });
    });
  });
})();
</script>
<script>
(function () {
  var btn = document.getElementById('markwrong');
  if (!btn) return;
  var id = btn.dataset.id;
  function get() { try { return JSON.parse(localStorage.getItem('hcia-wrong') || '[]'); } catch (e) { return []; } }
  function set(arr) { localStorage.setItem('hcia-wrong', JSON.stringify(arr)); }
  function sync() {
    var on = get().indexOf(id) !== -1;
    btn.classList.toggle('on', on);
    btn.textContent = on ? '已标记错题（点击取消）' : '标记错题';
  }
  btn.addEventListener('click', function () {
    var arr = get();
    var i = arr.indexOf(id);
    if (i === -1) { arr.push(id); } else { arr.splice(i, 1); }
    set(arr); sync();
  });
  sync();
})();
</script>
</body>
</html>`;
}

function indexPage(entries) {
  const data = entries.map(e => ({
    id: e.meta.id, zh: e.meta.title_zh, en: e.meta.title_en || '',
    summary: e.meta.summary || '', exam_ref: e.meta.exam_ref || '',
    module: e.meta.module, type: e.meta.type, priority: e.meta.priority,
    animation: e.meta.animation && e.meta.animation !== '-' ? e.meta.animation : '',
    file: e.file,
  }));
  const mods = [...new Set(data.map(d => d.module))];
  const exams = [...new Set(data.map(d => d.exam_ref).filter(Boolean))];
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>HCIA-Datacom 复习词条库</title>
<link rel="stylesheet" href="assets/style.css">
</head>
<body>
<header class="home-head">
  <h1>HCIA-Datacom 复习词条库</h1>
  <p>个人学习 / 考前复习 · 共 <b id="count">${data.length}</b> 条 · 纯静态页，双击打开即用</p>
</header>
<div class="toolbar">
  <input id="q" type="search" placeholder="搜索：编号 / 词条 / 关键词…" autocomplete="off">
  <select id="mod"><option value="">全部模块</option>${mods.map(m => `<option>${esc(m)}</option>`).join('')}</select>
  <select id="pri"><option value="">全部优先级</option><option>P0</option><option>P1</option></select>
  <select id="exam"><option value="">全部考纲</option>${exams.map(x => `<option>${esc(x)}</option>`).join('')}</select>
  <a class="btn" href="practice.html">自测模式</a>
  <button id="flashbtn" class="btn">闪卡模式</button>
  <button id="wrongbtn" class="btn">只看错题</button>
  <button id="clearbtn" class="btn">清空错题</button>
</div>
<main>
  <table class="list">
    <thead><tr><th>编号</th><th>词条</th><th>模块</th><th>类型</th><th>优先级</th><th>动画</th></tr></thead>
    <tbody id="rows"></tbody>
  </table>
  <p id="empty" hidden>没有匹配的词条。</p>
</main>
<div id="flashcard" class="flashcard" hidden>
  <div class="fc-card">
    <div class="fc-top"><span id="fc-pos"></span><button id="fc-exit" class="fc-x" aria-label="关闭">×</button></div>
    <div id="fc-front"></div>
    <div id="fc-back" hidden></div>
    <div class="fc-actions">
      <button id="fc-prev" class="btn">上一个</button>
      <button id="fc-flip" class="btn primary">显示答案</button>
      <button id="fc-next" class="btn">下一个</button>
    </div>
  </div>
</div>
<script>
var ENTRIES = ${JSON.stringify(data)};
var WRONG_ONLY = false;
var WRONG = [];
try { WRONG = JSON.parse(localStorage.getItem('hcia-wrong') || '[]'); } catch (e) { WRONG = []; }

function render() {
  var q = document.getElementById('q').value.trim().toLowerCase();
  var mod = document.getElementById('mod').value;
  var pri = document.getElementById('pri').value;
  var ex = document.getElementById('exam').value;
  var rows = document.getElementById('rows');
  rows.innerHTML = '';
  var n = 0;
  ENTRIES.forEach(function (e) {
    if (mod && e.module !== mod) return;
    if (pri && e.priority !== pri) return;
    if (ex && e.exam_ref !== ex) return;
    if (WRONG_ONLY && WRONG.indexOf(e.id) === -1) return;
    var hay = (e.id + ' ' + e.zh + ' ' + e.en + ' ' + e.type + ' ' + e.module).toLowerCase();
    if (q && hay.indexOf(q) === -1) return;
    n++;
    var tr = document.createElement('tr');
    [e.id, e.zh, e.module, e.type, e.priority, e.animation || '—'].forEach(function (v, i) {
      var td = document.createElement('td');
      if (i === 1) { var a = document.createElement('a'); a.href = 'entries/' + e.file; a.textContent = v; td.appendChild(a); }
      else { td.textContent = v; }
      tr.appendChild(td);
    });
    rows.appendChild(tr);
  });
  document.getElementById('count').textContent = n;
  document.getElementById('empty').hidden = n !== 0;
}

['q', 'mod', 'pri', 'exam'].forEach(function (id) {
  var el = document.getElementById(id);
  el.addEventListener('input', render);
  el.addEventListener('change', render);
});

// ---- 错题本 ----
function syncWrongBtn() {
  WRONG = (function () { try { return JSON.parse(localStorage.getItem('hcia-wrong') || '[]'); } catch (e) { return []; } })();
  var valid = WRONG.filter(function (id) {
    return ENTRIES.some(function (e) { return e.id === id; });
  });
  document.getElementById('wrongbtn').textContent = WRONG_ONLY ? '显示全部' : '只看错题（' + valid.length + '）';
}
document.getElementById('wrongbtn').addEventListener('click', function () {
  WRONG_ONLY = !WRONG_ONLY;
  syncWrongBtn();
  render();
});
document.getElementById('clearbtn').addEventListener('click', function () {
  if (!window.confirm('确定清空错题本？')) return;
  localStorage.setItem('hcia-wrong', '[]');
  WRONG = [];
  WRONG_ONLY = false;
  syncWrongBtn();
  render();
});

// ---- 闪卡模式 ----
var pool = [], ci = 0, flipped = false;
function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
function fcShow() {
  var e = pool[ci];
  var front = document.getElementById('fc-front');
  var back = document.getElementById('fc-back');
  front.textContent = '';
  var t = document.createElement('div'); t.className = 'fc-title'; t.textContent = e.zh; front.appendChild(t);
  var s = document.createElement('div'); s.className = 'fc-sub';
  s.textContent = e.id + ' · ' + e.module + ' · ' + e.type + ' · ' + e.priority; front.appendChild(s);
  back.innerHTML = '';
  var p = document.createElement('p'); p.textContent = e.summary || '（该词条暂未填写 summary，点开可看全文）'; back.appendChild(p);
  var a = document.createElement('a'); a.href = 'entries/' + e.file; a.textContent = '打开词条全文 →'; back.appendChild(a);
  back.hidden = true;
  flipped = false;
  document.getElementById('fc-flip').textContent = '显示答案';
  document.getElementById('fc-pos').textContent = '第 ' + (ci + 1) + ' / ' + pool.length + ' 张';
}
document.getElementById('flashbtn').addEventListener('click', function () {
  pool = shuffle(ENTRIES.slice());
  ci = 0;
  document.getElementById('flashcard').hidden = false;
  fcShow();
});
document.getElementById('fc-exit').addEventListener('click', function () { document.getElementById('flashcard').hidden = true; });
document.getElementById('fc-flip').addEventListener('click', function () {
  flipped = !flipped;
  document.getElementById('fc-back').hidden = !flipped;
  this.textContent = flipped ? '收起答案' : '显示答案';
});
document.getElementById('fc-next').addEventListener('click', function () { ci = (ci + 1) % pool.length; fcShow(); });
document.getElementById('fc-prev').addEventListener('click', function () { ci = (ci - 1 + pool.length) % pool.length; fcShow(); });

syncWrongBtn();
render();
</script>
</body>
</html>`;
}

function practicePage(questions) {
  const mods = [...new Set(questions.map(q => q.module))];
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>HCIA-Datacom 自测练习</title>
<link rel="stylesheet" href="assets/style.css">
</head>
<body class="quiz-page">
<header class="home-head">
  <h1>HCIA-Datacom 自测练习</h1>
  <p>共 <b id="qcount">${questions.length}</b> 题 · 答错会自动加入错题本（与词条页联动）</p>
</header>
<div class="toolbar">
  <button id="start" class="btn primary">开始自测</button>
  <select id="qmod"><option value="">全部模块</option>${mods.map(m => `<option>${esc(m)}</option>`).join('')}</select>
  <a class="btn" href="index.html">← 返回词条库</a>
</div>
<main>
  <div id="quiz" hidden>
    <div class="qmeta"><span id="qpos"></span><span id="qscore"></span></div>
    <div class="qcard">
      <p id="qtype" class="qtype"></p>
      <h2 id="qtext"></h2>
      <div id="qopts" class="qopts"></div>
      <div id="qexplain" class="qexplain" hidden></div>
    </div>
    <div class="qnav"><button id="qnext" class="btn primary" hidden>下一题</button></div>
  </div>
  <div id="qresult" hidden>
    <div class="qcard">
      <h2 id="rscore"></h2>
      <p id="rmeta"></p>
      <div id="rwrong"></div>
      <div class="qnav"><button id="qrestart" class="btn primary">再来一次</button><a class="btn" href="index.html">返回词条库</a></div>
    </div>
  </div>
</main>
<script>
var QS = ${JSON.stringify(questions)};
var pool = [], idx = 0, score = 0, wrong = [], answered = false;
function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
function readWrong() { try { return JSON.parse(localStorage.getItem('hcia-wrong') || '[]'); } catch (e) { return []; } }
function addWrong(entry) {
  if (!entry) return;
  var w = readWrong();
  if (w.indexOf(entry) === -1) { w.push(entry); localStorage.setItem('hcia-wrong', JSON.stringify(w)); }
}
function entryHref(id) { return 'entries/' + String(id).replace(/[^A-Za-z0-9]+/g, '-') + '.html'; }
function start() {
  var m = document.getElementById('qmod').value;
  pool = shuffle(QS.filter(function (q) { return !m || q.module === m; }));
  idx = 0; score = 0; wrong = []; answered = false;
  document.getElementById('quiz').hidden = false;
  document.getElementById('qresult').hidden = true;
  show();
}
function show() {
  answered = false;
  var q = pool[idx];
  document.getElementById('qpos').textContent = '第 ' + (idx + 1) + ' / ' + pool.length + ' 题';
  document.getElementById('qscore').textContent = '得分 ' + score + ' / ' + pool.length;
  document.getElementById('qtype').textContent = q.type === 'judge' ? '判断题' : '单选题';
  document.getElementById('qtext').textContent = q.q;
  var box = document.getElementById('qopts');
  box.innerHTML = '';
  q.options.forEach(function (opt, i) {
    var b = document.createElement('button');
    b.className = 'qopt';
    b.textContent = String.fromCharCode(65 + i) + '. ' + opt;
    b.addEventListener('click', function () { choose(i); });
    box.appendChild(b);
  });
  var ex = document.getElementById('qexplain');
  ex.hidden = true; ex.innerHTML = '';
  var nx = document.getElementById('qnext');
  nx.hidden = true;
  nx.textContent = idx === pool.length - 1 ? '查看结果 →' : '下一题 →';
}
function choose(i) {
  if (answered) return;
  answered = true;
  var q = pool[idx];
  var correct = q.answer;
  var ok = i === correct;
  if (ok) { score++; } else { wrong.push(q); addWrong(q.entry); }
  var buttons = document.querySelectorAll('#qopts .qopt');
  for (var bi = 0; bi < buttons.length; bi++) {
    if (bi === correct) buttons[bi].classList.add('correct');
    if (bi === i && !ok) buttons[bi].classList.add('wrong');
    buttons[bi].disabled = true;
  }
  var ex = document.getElementById('qexplain');
  ex.innerHTML = '';
  var p1 = document.createElement('p');
  p1.textContent = (ok ? '✔ 回答正确。' : '✘ 回答错误。') + ' 正确答案：' + String.fromCharCode(65 + correct) + '. ' + q.options[correct];
  ex.appendChild(p1);
  var p2 = document.createElement('p');
  p2.textContent = q.explain;
  ex.appendChild(p2);
  if (q.entry) {
    var a = document.createElement('a');
    a.href = entryHref(q.entry);
    a.textContent = '查看词条解析 →';
    ex.appendChild(a);
  }
  ex.hidden = false;
  document.getElementById('qnext').hidden = false;
}
function next() {
  if (idx >= pool.length - 1) { finish(); return; }
  idx++;
  show();
}
function finish() {
  document.getElementById('quiz').hidden = true;
  document.getElementById('qresult').hidden = false;
  document.getElementById('rscore').textContent = '本次得分：' + score + ' / ' + pool.length;
  document.getElementById('rmeta').textContent = wrong.length
    ? '共 ' + wrong.length + ' 题答错，已加入错题本（可到词条页查看，或首页「只看错题」）。'
    : '全部答对，太棒了！';
  var wbox = document.getElementById('rwrong');
  wbox.innerHTML = '';
  if (wrong.length) {
    var ul = document.createElement('ul');
    ul.className = 'qwrong-list';
    wrong.forEach(function (q) {
      var li = document.createElement('li');
      var a = document.createElement('a');
      a.href = entryHref(q.entry);
      a.textContent = q.q;
      li.appendChild(a);
      ul.appendChild(li);
    });
    wbox.appendChild(ul);
  }
}
document.getElementById('start').addEventListener('click', start);
document.getElementById('qnext').addEventListener('click', next);
document.getElementById('qrestart').addEventListener('click', start);
</script>
</body>
</html>`;
}

/* ---------- 主流程 ---------- */
mkdirSync(ENTRIES_DIR, { recursive: true });
const files = existsSync(CONTENT_DIR) ? readdirSync(CONTENT_DIR).filter(f => f.endsWith('.md')) : [];
const entries = [];

for (const f of files) {
  const raw = readFileSync(join(CONTENT_DIR, f), 'utf8');
  const { meta, body } = parseFrontMatter(raw);
  const parts = body.split(/<!--\s*en\s*-->/);
  const zhMd = (parts[0] || '').replace(/<!--\s*zh\s*-->/g, '');
  const enMd = parts[1] || '';
  const fileName = String(meta.id || f).replace(/[^A-Za-z0-9]+/g, '-') + '.html';
  const zhHtml = renderMd(zhMd);
  const enHtml = enMd.trim() ? renderMd(enMd) : '';
  writeFileSync(join(ENTRIES_DIR, fileName), entryPage(meta, zhHtml, enHtml), 'utf8');
  entries.push({ meta, file: fileName });
}

entries.sort((a, b) => {
  const ka = String(a.meta.id || '').split('.').map(Number);
  const kb = String(b.meta.id || '').split('.').map(Number);
  if (ka[0] !== kb[0]) return ka[0] - kb[0];
  return (ka[1] || 0) - (kb[1] || 0);
});

writeFileSync(join(SITE_DIR, 'index.html'), indexPage(entries), 'utf8');
writeFileSync(join(SITE_DIR, 'data.json'),
  JSON.stringify(entries.map(e => ({
    id: e.meta.id, title_zh: e.meta.title_zh, title_en: e.meta.title_en || '',
    module: e.meta.module, file: e.file,
  })), null, 2),
  'utf8');

const QUESTION_FILES = readdirSync(ROOT).filter(f => /^questions(-.*)?\.json$/.test(f)).sort();
const questions = [];
for (const qf of QUESTION_FILES) {
  questions.push(...JSON.parse(readFileSync(join(ROOT, qf), 'utf8')));
}
if (questions.length) {
  writeFileSync(join(SITE_DIR, 'practice.html'), practicePage(questions), 'utf8');
  console.log(`✔ 生成自测页 (${questions.length} 题) → ${join(SITE_DIR, 'practice.html')}`);
}

console.log(`✔ 生成 ${entries.length} 个词条页 → ${ENTRIES_DIR}`);
console.log(`✔ 生成索引 → ${join(SITE_DIR, 'index.html')}`);
console.log('提示：直接双击 site/index.html 即可使用（无需服务器，file:// 可用）');
