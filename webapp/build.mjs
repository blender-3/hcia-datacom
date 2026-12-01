// webapp/build.mjs —— 零依赖静态站生成器
// 用法：node build.mjs
// 读 content/*.md → 生成 site/index.html + site/entries/*.html
// 注意：site/assets/style.css 是静态资产，不由本脚本生成（直接改它即可）
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const CONTENT_DIR = join(ROOT, 'content');
const SITE_DIR = join(ROOT, 'site');
const ENTRIES_DIR = join(SITE_DIR, 'entries');
const STATIC_DIR = join(ROOT, 'static');

const META_FILE = join(ROOT, 'meta.json');
const META = existsSync(META_FILE) ? JSON.parse(readFileSync(META_FILE, 'utf8')) : {};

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
  const qc = META[meta.id] || {};
  const cardHtml = (qc.analogy || qc.mnemonic || qc.trap) ? `
  <section class="quick-card">
    <div class="qc-h">⚡ 速记卡</div>
    <ul class="qc-list">
      ${qc.analogy ? `<li><b>一句话类比</b>：${esc(qc.analogy)}</li>` : ''}
      ${qc.mnemonic ? `<li><b>记忆口诀</b>：${esc(qc.mnemonic)}</li>` : ''}
      ${qc.trap ? `<li><b>易混对比</b>：${esc(qc.trap)}</li>` : ''}
    </ul>
  </section>` : '';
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
  ${cardHtml}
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
<script src="../assets/stepper.js"></script>
</body>
</html>`;
}

function indexPage(entries) {
  const data = entries.map(e => {
    const qc = META[e.meta.id] || {};
    return {
      id: e.meta.id, zh: e.meta.title_zh, en: e.meta.title_en || '',
      summary: e.meta.summary || '', exam_ref: e.meta.exam_ref || '',
      module: e.meta.module, type: e.meta.type, priority: e.meta.priority,
      animation: e.meta.animation && e.meta.animation !== '-' ? e.meta.animation : '',
      analogy: qc.analogy || '', mnemonic: qc.mnemonic || '', trap: qc.trap || '',
      file: e.file,
    };
  });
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
  <a class="btn" href="guide.html">攻略图</a>
  <a class="btn" href="cards.html">速记卡</a>
  <a class="btn" href="review.html">复习队列<span id="duebadge"></span></a>
  <a class="btn" href="map.html">知识地图</a>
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

// 今日到期徽标（复习队列）
(function () {
  try {
    var s = JSON.parse(localStorage.getItem('hcia-srs') || '{}');
    var t = new Date().toISOString().slice(0, 10);
    var n = 0;
    ENTRIES.forEach(function (e) { var r = s[e.id]; if (!r || r.due <= t) n++; });
    var el = document.getElementById('duebadge');
    if (el && n > 0) el.textContent = ' · ' + n;
  } catch (e) {}
})();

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
  var lines = [];
  if (e.analogy) lines.push('类比：' + e.analogy);
  if (e.mnemonic) lines.push('口诀：' + e.mnemonic);
  if (e.trap) lines.push('易混：' + e.trap);
  if (!lines.length) lines.push(e.summary || '（暂无内容，点开词条查看）');
  lines.forEach(function (t) { var p = document.createElement('p'); p.textContent = t; back.appendChild(p); });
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
  try {
    var s = JSON.parse(localStorage.getItem('hcia-srs') || '{}');
    s[entry] = { level: 0, due: new Date().toISOString().slice(0, 10) };
    localStorage.setItem('hcia-srs', JSON.stringify(s));
  } catch (e) {}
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
  if (q.type === 'fill') {
    var inp = document.createElement('input');
    inp.id = 'fillin';
    inp.className = 'qfill';
    inp.placeholder = '输入答案（中文/英文均可）…';
    box.appendChild(inp);
    inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { fillCheck(); } });
    var chk = document.createElement('button');
    chk.className = 'btn primary';
    chk.textContent = '检查答案';
    chk.addEventListener('click', function () { fillCheck(); });
    box.appendChild(chk);
  } else {
    q.options.forEach(function (opt, i) {
      var b = document.createElement('button');
      b.className = 'qopt';
      b.textContent = String.fromCharCode(65 + i) + '. ' + opt;
      b.addEventListener('click', function () { choose(i); });
      box.appendChild(b);
    });
  }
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
function norm(s) { return String(s).toLowerCase().replace(/[\s、。，,.;；:：（）()]/g, ''); }
function fillCheck() {
  if (answered) return;
  answered = true;
  var q = pool[idx];
  var val = norm(document.getElementById('fillin').value || '');
  var ansList = Array.isArray(q.answer) ? q.answer : [q.answer];
  var ok = ansList.some(function (a) {
    var na = norm(a);
    return val === na || (na && val.indexOf(na) !== -1);
  });
  if (ok) { score++; } else { wrong.push(q); addWrong(q.entry); }
  var inp = document.getElementById('fillin');
  if (inp) { inp.disabled = true; }
  var ex = document.getElementById('qexplain');
  ex.innerHTML = '';
  var p1 = document.createElement('p');
  p1.textContent = (ok ? '✔ 回答正确。' : '✘ 回答错误。') + ' 参考答案：' + ansList[0];
  ex.appendChild(p1);
  var p2 = document.createElement('p');
  p2.textContent = q.explain || '';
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

function cardsPage(entries) {
  const rows = entries.filter(e => META[e.meta.id]).map(e => {
    const qc = META[e.meta.id];
    return {
      id: e.meta.id, title: e.meta.title_zh, module: e.meta.module, file: e.file,
      analogy: qc.analogy || '', mnemonic: qc.mnemonic || '', trap: qc.trap || '',
    };
  });
  const mods = [...new Set(rows.map(r => r.module))];
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>速记卡 · HCIA-Datacom</title>
<link rel="stylesheet" href="assets/style.css">
</head>
<body>
<header class="home-head">
  <h1>⚡ 速记卡</h1>
  <p>每张卡：一句话类比 + 记忆口诀 + 易混对比 · 共 <b id="count">${rows.length}</b> 张 · <a href="review.html">去复习队列 →</a></p>
</header>
<div class="toolbar">
  <input id="q" type="search" placeholder="搜索：编号 / 词条 / 关键词…" autocomplete="off">
  <select id="mod"><option value="">全部模块</option>${mods.map(m => `<option>${esc(m)}</option>`).join('')}</select>
  <a class="btn" href="index.html">← 返回词条库</a>
</div>
<main>
  <div id="grid" class="cards-grid"></div>
  <p id="empty" hidden>没有匹配的卡。</p>
</main>
<script>
var CARDS = ${JSON.stringify(rows)};
function esc2(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function render() {
  var q = document.getElementById('q').value.trim().toLowerCase();
  var mod = document.getElementById('mod').value;
  var grid = document.getElementById('grid');
  grid.innerHTML = '';
  var n = 0;
  CARDS.forEach(function (c) {
    if (mod && c.module !== mod) return;
    var hay = (c.id + ' ' + c.title + ' ' + c.analogy + ' ' + c.mnemonic + ' ' + c.trap).toLowerCase();
    if (q && hay.indexOf(q) === -1) return;
    n++;
    var d = document.createElement('div');
    d.className = 'g-card';
    var h = document.createElement('div');
    h.className = 'g-card-h';
    var a = document.createElement('a');
    a.href = 'entries/' + c.file;
    a.textContent = c.id + ' · ' + c.title;
    h.appendChild(a);
    d.appendChild(h);
    var m = document.createElement('div');
    m.className = 'g-card-m';
    m.textContent = c.module;
    d.appendChild(m);
    [['类比', c.analogy], ['口诀', c.mnemonic], ['易混', c.trap]].forEach(function (p) {
      if (!p[1]) return;
      var el = document.createElement('p');
      el.className = 'g-card-t';
      el.innerHTML = '<b>' + p[0] + '</b>：' + esc2(p[1]);
      d.appendChild(el);
    });
    grid.appendChild(d);
  });
  document.getElementById('count').textContent = n;
  document.getElementById('empty').hidden = n !== 0;
}
['q', 'mod'].forEach(function (id) {
  var el = document.getElementById(id);
  el.addEventListener('input', render);
  el.addEventListener('change', render);
});
render();
</script>
</body>
</html>`;
}

function reviewPage(entries) {
  const cards = entries.filter(e => META[e.meta.id]).map(e => {
    const qc = META[e.meta.id];
    return {
      id: e.meta.id, title: e.meta.title_zh, module: e.meta.module, file: e.file,
      analogy: qc.analogy || '', mnemonic: qc.mnemonic || '', trap: qc.trap || '',
      entryHref: 'entries/' + e.file,
    };
  });
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>复习队列 · HCIA-Datacom</title>
<link rel="stylesheet" href="assets/style.css">
</head>
<body class="quiz-page">
<header class="home-head">
  <h1>🔁 复习队列</h1>
  <p>今日到期 <b id="due">0</b> 张 · 已复习 <b id="donen">0</b> 张 · 连续 <b id="streak">0</b> 天 · 间隔 1/3/7/15/30/60 天</p>
</header>
<main>
  <div id="review" hidden>
    <div class="qcard">
      <p class="qtype" id="r-mod"></p>
      <h2 id="r-title"></h2>
      <p class="r-hint">先在心里回忆：类比是什么？口诀是什么？易混点是什么？</p>
      <div id="r-answer" class="r-answer" hidden></div>
      <div class="fc-actions">
        <button id="r-show" class="btn primary">显示答案</button>
      </div>
      <div class="fc-actions" id="r-btns" hidden>
        <button id="r-good" class="btn primary">✅ 记住了（升级）</button>
        <button id="r-bad" class="warnbtn">❌ 没记住（降级）</button>
      </div>
      <div class="qnav"><a class="btn" id="r-link" href="index.html">打开词条 →</a></div>
    </div>
  </div>
  <div id="alldone" hidden>
    <div class="qcard">
      <h2>🎉 今日复习完成！</h2>
      <p>共复习 <b id="done2">0</b> 张。明天会有新的到期卡。</p>
      <p id="nextdue" class="map-note"></p>
      <div class="qnav"><a class="btn" href="index.html">返回词条库</a><a class="btn" href="practice.html">去自测</a></div>
    </div>
  </div>
</main>
<script>
var CARDS = ${JSON.stringify(cards)};
var KEY = 'hcia-srs';
var INTERVALS = [1, 3, 7, 15, 30, 60];
var queue = [];
var doneCount = 0;
var idx = 0;
var STREAK_KEY = 'hcia-streak';
function streakLoad() { try { return JSON.parse(localStorage.getItem(STREAK_KEY) || '{}'); } catch (e) { return {}; } }
function streakSave(s) { localStorage.setItem(STREAK_KEY, JSON.stringify(s)); }
function esc2(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function load() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } }
function save(s) { localStorage.setItem(KEY, JSON.stringify(s)); }
function todayStr() { var d = new Date(); return d.toISOString().slice(0, 10); }
function addDays(n) { var d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }
function dueList() {
  var s = load(); var t = todayStr(); var out = [];
  CARDS.forEach(function (c) { var r = s[c.id]; if (!r || r.due <= t) out.push(c); });
  return out;
}
function show() {
  if (idx >= queue.length) { finish(); return; }
  var c = queue[idx];
  document.getElementById('review').hidden = false;
  document.getElementById('alldone').hidden = true;
  document.getElementById('r-mod').textContent = c.module + ' · ' + c.id;
  document.getElementById('r-title').textContent = c.title;
  var ans = document.getElementById('r-answer');
  ans.innerHTML = '';
  [['类比', c.analogy], ['口诀', c.mnemonic], ['易混', c.trap]].forEach(function (p) {
    if (!p[1]) return;
    var el = document.createElement('p');
    el.innerHTML = '<b>' + p[0] + '</b>：' + esc2(p[1]);
    ans.appendChild(el);
  });
  ans.hidden = true;
  document.getElementById('r-show').hidden = false;
  document.getElementById('r-btns').hidden = true;
  document.getElementById('r-link').href = c.entryHref;
  document.getElementById('due').textContent = queue.length - idx;
  document.getElementById('donen').textContent = doneCount;
  document.getElementById('streak').textContent = streakLoad().days || 0;
}
function mark(ok) {
  var c = queue[idx];
  var s = load();
  var r = s[c.id] || { level: 0, due: todayStr() };
  if (ok) {
    r.level = Math.min((r.level || 0) + 1, INTERVALS.length);
    r.due = addDays(INTERVALS[Math.min(r.level - 1, INTERVALS.length - 1)]);
  } else {
    r.level = 0;
    r.due = todayStr();
  }
  s[c.id] = r;
  save(s);
  // 连续复习天数
  var st = streakLoad();
  var today = todayStr();
  if (st.last !== today) {
    var y = new Date(); y.setDate(y.getDate() - 1);
    var yStr = y.toISOString().slice(0, 10);
    st.days = (st.last === yStr ? (st.days || 0) + 1 : 1);
    st.last = today;
    streakSave(st);
  }
  doneCount++;
  idx++;
  show();
}
function finish() {
  document.getElementById('review').hidden = true;
  document.getElementById('alldone').hidden = false;
  document.getElementById('done2').textContent = doneCount;
  var s = load();
  var t = todayStr();
  var next = null;
  CARDS.forEach(function (c) {
    var r = s[c.id];
    if (r && r.due > t && (!next || r.due < next)) { next = r.due; }
  });
  var el = document.getElementById('nextdue');
  if (el) { el.textContent = next ? ('下次到期：' + next + '（当天再打开本页即可）') : '所有卡片都已完成，状态良好！'; }
}
document.getElementById('r-show').addEventListener('click', function () {
  document.getElementById('r-answer').hidden = false;
  this.hidden = true;
  document.getElementById('r-btns').hidden = false;
});
document.getElementById('r-good').addEventListener('click', function () { mark(true); });
document.getElementById('r-bad').addEventListener('click', function () { mark(false); });
queue = dueList();
if (queue.length === 0) { finish(); } else { show(); }
</script>
</body>
</html>`;
}

function mapPage(entries) {
  const MODULES = ['基础', '园区', '路由', '管理', '安全', '广域/无线', '综合'];
  const modData = MODULES.map(m => ({ m, items: entries.filter(e => e.meta.module === m) })).filter(x => x.items.length);
  const counts = {};
  entries.forEach(e => { const k = e.meta.exam_ref || '其他'; counts[k] = (counts[k] || 0) + 1; });
  const sorted = Object.keys(counts).sort((a, b) => (parseFloat(a) || 0) - (parseFloat(b) || 0));
  const max = Math.max(...Object.values(counts), 1);
  const bars = sorted.map(k => `<div class="cov-row"><span class="cov-k">${esc(k)}</span><span class="cov-bar"><i style="width:${Math.round(counts[k] / max * 100)}%"></i></span><span class="cov-n">${counts[k]} 条</span></div>`).join('');
  const modHtml = modData.map(x => `
    <div class="map-mod">
      <div class="map-mod-h">${esc(x.m)}<span>${x.items.length} 条</span></div>
      <div class="map-links">${x.items.map(e => `<a href="entries/${e.file}">${esc(e.meta.id)} ${esc(e.meta.title_zh)}</a>`).join('')}</div>
    </div>`).join('');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>知识地图 · HCIA-Datacom</title>
<link rel="stylesheet" href="assets/style.css">
</head>
<body>
<header class="home-head">
  <h1>🗺️ 知识地图</h1>
  <p>按模块看全局 · 按考纲节看覆盖密度 · 点击直达词条</p>
</header>
<main>
  <div class="map-path">基础 → 园区 → 路由 → 管理 → 安全 → 广域/无线 → 综合</div>
  <div class="map-grid">${modHtml}</div>
  <h2 class="map-sec">考纲覆盖热力（${sorted.length} 个考纲节 / ${entries.length} 条词条）</h2>
  <div class="cov-grid">${bars}</div>
  <p class="map-note">覆盖较少的考纲节 = 薄弱区，优先补词条 / 做题。返回 <a href="index.html">词条库</a> 可按模块筛选。</p>
</main>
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

const cardsWithMeta = entries.filter(e => META[e.meta.id]);
writeFileSync(join(SITE_DIR, 'cards.html'), cardsPage(entries), 'utf8');
writeFileSync(join(SITE_DIR, 'review.html'), reviewPage(entries), 'utf8');
writeFileSync(join(SITE_DIR, 'map.html'), mapPage(entries), 'utf8');
console.log(`✔ 生成速记卡/复习队列/知识地图页（${cardsWithMeta.length}/${entries.length} 条带卡）`);
if (cardsWithMeta.length) {
  const f = v => '"' + String(v || '').replace(/"/g, '""') + '"';
  const csv = ['id,module,title_zh,analogy,mnemonic,trap'].concat(entries.map(e => {
    const qc = META[e.meta.id] || {};
    return [f(e.meta.id), f(e.meta.module), f(e.meta.title_zh), f(qc.analogy), f(qc.mnemonic), f(qc.trap)].join(',');
  })).join('\n');
  writeFileSync(join(SITE_DIR, 'cards.csv'), csv, 'utf8');
  console.log('✔ 生成 cards.csv（可导入 Anki）');
}
if (existsSync(STATIC_DIR)) {
  cpSync(STATIC_DIR, SITE_DIR, { recursive: true });
  console.log('✔ 复制 static/ 静态资源');
}

console.log(`✔ 生成 ${entries.length} 个词条页 → ${ENTRIES_DIR}`);
console.log(`✔ 生成索引 → ${join(SITE_DIR, 'index.html')}`);
console.log('提示：直接双击 site/index.html 即可使用（无需服务器，file:// 可用）');
