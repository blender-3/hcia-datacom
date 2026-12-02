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
const VERSION_FILE = join(ROOT, 'version.json');
const VERSION = existsSync(VERSION_FILE) ? JSON.parse(readFileSync(VERSION_FILE, 'utf8')) : {};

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
  <p>个人学习 / 考前复习 · 共 <b id="count">${data.length}</b> 条 · 考纲 v${esc(VERSION.version || '—')}（核对 ${esc(VERSION.checked || '—')}）· 纯静态页，双击打开即用</p>
</header>
<div class="toolbar">
  <input id="q" type="search" placeholder="搜索：编号 / 词条 / 关键词…" autocomplete="off">
  <select id="mod"><option value="">全部模块</option>${mods.map(m => `<option>${esc(m)}</option>`).join('')}</select>
  <select id="pri"><option value="">全部优先级</option><option>P0</option><option>P1</option></select>
  <select id="exam"><option value="">全部考纲</option>${exams.map(x => `<option>${esc(x)}</option>`).join('')}</select>
  <a class="btn" href="guide.html">攻略图</a>
  <a class="btn" href="mindmap.html">思维导图</a>
  <a class="btn" href="cards.html">速记卡</a>
  <a class="btn" href="review.html">复习队列<span id="duebadge"></span></a>
  <a class="btn" href="wrong.html">错题重练</a>
  <a class="btn" href="mock.html">模拟考</a>
  <a class="btn" href="report.html">学习报告</a>
  <a class="btn" href="story.html">故事线</a>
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
function renderOrder(q) {
  var box = document.getElementById('qopts');
  var sel = [];
  var picked = document.createElement('div');
  picked.className = 'order-picked';
  picked.textContent = '已选顺序：（点击下方选项按正确顺序排列）';
  box.appendChild(picked);
  var grid = document.createElement('div');
  grid.className = 'order-grid';
  var shuffled = q.options.map(function (t, i) { return { i: i, t: t }; });
  shuffle(shuffled);
  shuffled.forEach(function (item) {
    var b = document.createElement('button');
    b.className = 'qopt';
    b.textContent = item.t;
    b.addEventListener('click', function () {
      if (sel.indexOf(item.i) !== -1) return;
      sel.push(item.i);
      picked.textContent = '已选顺序：' + sel.map(function (k) { return q.options[k]; }).join(' → ');
    });
    grid.appendChild(b);
  });
  box.appendChild(grid);
  var undo = document.createElement('button');
  undo.className = 'btn';
  undo.textContent = '撤销一步';
  undo.addEventListener('click', function () {
    sel.pop();
    picked.textContent = sel.length ? '已选顺序：' + sel.map(function (k) { return q.options[k]; }).join(' → ') : '已选顺序：（点击下方选项按正确顺序排列）';
  });
  box.appendChild(undo);
  var chk = document.createElement('button');
  chk.className = 'btn primary';
  chk.textContent = '检查答案';
  chk.addEventListener('click', function () {
    if (answered) return;
    answered = true;
    var ok = sel.length === q.answer.length && sel.every(function (v, i) { return v === q.answer[i]; });
    if (ok) { score++; } else { wrong.push(q); addWrong(q.entry); }
    var ex = document.getElementById('qexplain');
    ex.innerHTML = '';
    var p1 = document.createElement('p');
    p1.textContent = (ok ? '✔ 顺序正确。' : '✘ 顺序错误。') + ' 正确顺序：' + q.answer.map(function (k) { return q.options[k]; }).join(' → ');
    ex.appendChild(p1);
    var p2 = document.createElement('p');
    p2.textContent = q.explain || '';
    ex.appendChild(p2);
    if (q.entry) { var a = document.createElement('a'); a.href = entryHref(q.entry); a.textContent = '查看词条解析 →'; ex.appendChild(a); }
    ex.hidden = false;
    document.getElementById('qnext').hidden = false;
  });
  box.appendChild(chk);
}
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
  var urlMod = (typeof URLSearchParams !== 'undefined') ? (new URLSearchParams(location.search).get('mod') || '') : '';
  var m = urlMod || document.getElementById('qmod').value;
  if (urlMod) { document.getElementById('qmod').value = urlMod; }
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
  document.getElementById('qtype').textContent = { single: '单选题', judge: '判断题', fill: '填空题', order: '排序题', fix: '纠错题' }[q.type] || '单选题';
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
  } else if (q.type === 'order') {
    renderOrder(q);
  } else if (q.type === 'fix') {
    q.options.forEach(function (opt, i) {
      var b = document.createElement('button');
      b.className = 'qopt';
      b.textContent = '行 ' + (i + 1) + '：' + opt;
      b.addEventListener('click', function () { choose(i); });
      box.appendChild(b);
    });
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
  try {
    var hist = JSON.parse(localStorage.getItem('hcia-quiz') || '[]');
    hist.push({ t: Date.now(), n: pool.length, ok: score });
    if (hist.length > 50) hist = hist.slice(-50);
    localStorage.setItem('hcia-quiz', JSON.stringify(hist));
  } catch (e) {}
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
function readWrong() { try { return JSON.parse(localStorage.getItem('hcia-wrong') || '[]'); } catch (e) { return []; } }
function dueList() {
  var s = load(); var t = todayStr(); var w = readWrong(); var out = [];
  CARDS.forEach(function (c) { var r = s[c.id]; if (!r || r.due <= t) out.push(c); });
  out.sort(function (a, b) { return (w.indexOf(a.id) !== -1 ? 0 : 1) - (w.indexOf(b.id) !== -1 ? 0 : 1); });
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

function wrongPage(entries, questions) {
  const lite = entries.map(e => ({ id: e.meta.id, title: e.meta.title_zh, module: e.meta.module, file: e.file }));
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>错题重练 · HCIA-Datacom</title>
<link rel="stylesheet" href="assets/style.css">
</head>
<body class="quiz-page">
<header class="home-head">
  <h1>❌ 错题重练</h1>
  <p>只考错题：答对自动移出错题本，答错保留并加入复习队列 · <a href="index.html">返回词条库</a></p>
</header>
<div class="toolbar">
  <button id="start" class="btn primary">开始重练</button>
  <a class="btn" href="review.html">去复习队列</a>
  <a class="btn" href="report.html">学习报告</a>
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
      <div class="qnav"><button id="qrestart" class="btn primary">再练一轮</button><a class="btn" href="index.html">返回词条库</a></div>
    </div>
  </div>
</main>
<script>
var QS = ${JSON.stringify(questions)};
var KEY = 'hcia-wrong';
var pool = [], idx = 0, score = 0, answered = false;
function readWrong() { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { return []; } }
function saveWrong(w) { localStorage.setItem(KEY, JSON.stringify(w)); }
function removeWrong(id) { var w = readWrong(); var i = w.indexOf(id); if (i !== -1) { w.splice(i, 1); saveWrong(w); } }
function setSrsDue(id) {
  try {
    var s = JSON.parse(localStorage.getItem('hcia-srs') || '{}');
    s[id] = { level: 0, due: new Date().toISOString().slice(0, 10) };
    localStorage.setItem('hcia-srs', JSON.stringify(s));
  } catch (e) {}
}
function entryHref(id) { return 'entries/' + String(id).replace(/[^A-Za-z0-9]+/g, '-') + '.html'; }
function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
function start() {
  var w = readWrong();
  pool = shuffle(QS.filter(function (q) { return w.indexOf(q.entry) !== -1 && ['single', 'judge', 'fill'].indexOf(q.type) !== -1; }));
  idx = 0; score = 0; answered = false;
  document.getElementById('qresult').hidden = true;
  if (pool.length === 0) {
    document.getElementById('quiz').hidden = true;
    document.getElementById('qresult').hidden = false;
    document.getElementById('rscore').textContent = '错题本是空的';
    document.getElementById('rmeta').textContent = '去「自测模式」做几道题吧，答错的题会自动进入这里。';
    document.getElementById('qrestart').style.display = 'none';
    return;
  }
  document.getElementById('qrestart').style.display = '';
  document.getElementById('quiz').hidden = false;
  show();
}
function show() {
  answered = false;
  var q = pool[idx];
  document.getElementById('qpos').textContent = '第 ' + (idx + 1) + ' / ' + pool.length + ' 题';
  document.getElementById('qscore').textContent = '得分 ' + score + ' / ' + pool.length;
  document.getElementById('qtype').textContent = q.type === 'fill' ? '填空' : (q.type === 'judge' ? '判断' : '单选');
  document.getElementById('qtext').textContent = q.q;
  var box = document.getElementById('qopts');
  box.innerHTML = '';
  if (q.type === 'fill') {
    var inp = document.createElement('input');
    inp.id = 'fillin'; inp.className = 'qfill'; inp.placeholder = '输入答案…';
    box.appendChild(inp);
    inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { fillCheck(); } });
    var chk = document.createElement('button');
    chk.className = 'btn primary'; chk.textContent = '检查答案';
    chk.addEventListener('click', function () { fillCheck(); });
    box.appendChild(chk);
  } else if (q.type === 'order') {
    renderOrder(q);
  } else if (q.type === 'fix') {
    q.options.forEach(function (opt, i) {
      var b = document.createElement('button');
      b.className = 'qopt';
      b.textContent = '行 ' + (i + 1) + '：' + opt;
      b.addEventListener('click', function () { choose(i); });
      box.appendChild(b);
    });
  } else {
    q.options.forEach(function (opt, i) {
      var b = document.createElement('button');
      b.className = 'qopt';
      b.textContent = String.fromCharCode(65 + i) + '. ' + opt;
      b.addEventListener('click', function () { choose(i); });
      box.appendChild(b);
    });
  }
  document.getElementById('qexplain').hidden = true;
  document.getElementById('qexplain').innerHTML = '';
  document.getElementById('qnext').hidden = true;
  document.getElementById('qnext').textContent = idx === pool.length - 1 ? '查看结果 →' : '下一题 →';
}
function norm(s) { return String(s).toLowerCase().replace(/[\s、。，,.;；:：（）()]/g, ''); }
function fillCheck() {
  if (answered) return;
  answered = true;
  var q = pool[idx];
  var val = norm(document.getElementById('fillin').value || '');
  var ansList = Array.isArray(q.answer) ? q.answer : [q.answer];
  var ok = ansList.some(function (a) { var na = norm(a); return val === na || (na && val.indexOf(na) !== -1); });
  finishQ(q, ok, ansList[0]);
}
function choose(i) {
  if (answered) return;
  answered = true;
  var q = pool[idx];
  var ok = i === q.answer;
  finishQ(q, ok, q.options && q.options[q.answer] ? String.fromCharCode(65 + q.answer) + '. ' + q.options[q.answer] : String(q.answer));
}
function finishQ(q, ok, ansText) {
  if (ok) { score++; removeWrong(q.entry); } else { setSrsDue(q.entry); }
  var ex = document.getElementById('qexplain');
  ex.innerHTML = '';
  var p1 = document.createElement('p');
  p1.textContent = (ok ? '✔ 回答正确，已移出错题本。' : '✘ 回答错误，保留在错题本并加入复习队列。') + (ansText ? ' 参考答案：' + ansText : '');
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
  document.getElementById('rmeta').textContent = '答对移出错题本，当前错题本剩 ' + readWrong().length + ' 条。';
}
document.getElementById('start').addEventListener('click', start);
document.getElementById('qnext').addEventListener('click', next);
document.getElementById('qrestart').addEventListener('click', start);
</script>
</body>
</html>`;
}

function reportPage(entries) {
  const lite = entries.map(e => ({ id: e.meta.id, title: e.meta.title_zh, module: e.meta.module, file: e.file }));
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>学习报告 · HCIA-Datacom</title>
<link rel="stylesheet" href="assets/style.css">
</head>
<body>
<header class="home-head">
  <h1>📊 学习报告</h1>
  <p>掌握度 / 薄弱点 / 历史成绩 · <a href="index.html">返回词条库</a></p>
</header>
<main>
  <div class="rep-grid" id="stats"></div>
  <h2 class="map-sec">掌握度分布（复习队列等级 0–6）</h2>
  <div class="cov-grid" id="levels"></div>
  <h2 class="map-sec">薄弱点排行（模块）</h2>
  <div class="cov-grid" id="rank"></div>
  <h2 class="map-sec">最近自测成绩</h2>
  <div class="cov-grid" id="quiz"></div>
  <p class="map-note">薄弱点 = 错题数×2 + 复习等级低（≤1）的数量。针对薄弱模块：先看该模块词条速记卡，再自测该模块 20 题。</p>
  <div class="qnav"><a class="btn" href="review.html">去复习队列</a><a class="btn" href="wrong.html">去错题重练</a><a class="btn" href="mock.html">去模拟考</a></div>
</main>
<script>
var ENTRIES = ${JSON.stringify(lite)};
function parse(k, d) { try { return JSON.parse(localStorage.getItem(k) || d); } catch (e) { return JSON.parse(d); } }
var srs = parse('hcia-srs', '{}');
var wrong = parse('hcia-wrong', '[]');
var quiz = parse('hcia-quiz', '[]');
var streak = parse('hcia-streak', '{}');
var today = new Date().toISOString().slice(0, 10);
function findEntry(id) { for (var i = 0; i < ENTRIES.length; i++) { if (ENTRIES[i].id === id) return ENTRIES[i]; } return null; }
var levels = [0, 0, 0, 0, 0, 0, 0];
var due = 0, mastered = 0, low = 0;
ENTRIES.forEach(function (e) {
  var r = srs[e.id];
  var lv = r ? Math.min(r.level || 0, 6) : 0;
  levels[lv]++;
  if (!r || r.due <= today) due++;
  if (lv >= 4) mastered++;
  if (lv <= 1) low++;
});
var modStats = {};
ENTRIES.forEach(function (e) { if (!modStats[e.module]) modStats[e.module] = { w: 0, l: 0 }; });
wrong.forEach(function (id) { var e = findEntry(id); if (e) modStats[e.module].w++; });
Object.keys(srs).forEach(function (id) {
  var r = srs[id]; var e = findEntry(id);
  if (e && (r.level || 0) <= 1) modStats[e.module].l++;
});
var rank = Object.keys(modStats).map(function (m) { var x = modStats[m]; return { m: m, w: x.w, l: x.l, s: x.w * 2 + x.l }; })
  .filter(function (x) { return x.s > 0; }).sort(function (a, b) { return b.s - a.s; });
var statsHtml = [
  ['总词条', ENTRIES.length], ['已掌握(≥L4)', mastered], ['今日到期', due],
  ['连续复习', (streak.days || 0) + ' 天'], ['错题本', wrong.length],
  ['模拟考最高', (function () { var mb = parse('hcia-mock-best', '{"best":0,"n":0}'); return mb.best ? mb.best + ' / 1000' : '—'; })()],
  ['最近自测', quiz.length ? (quiz[quiz.length - 1].ok + ' / ' + quiz[quiz.length - 1].n) : '—']
].map(function (s) { return '<div class="rep-card"><b>' + s[1] + '</b><span>' + s[0] + '</span></div>'; }).join('');
document.getElementById('stats').innerHTML = statsHtml;
var maxLv = Math.max.apply(null, levels) || 1;
document.getElementById('levels').innerHTML = levels.map(function (n, i) {
  return '<div class="cov-row"><span class="cov-k">L' + i + '</span><span class="cov-bar"><i style="width:' + Math.round(n / maxLv * 100) + '%"></i></span><span class="cov-n">' + n + ' 条</span></div>';
}).join('');
document.getElementById('rank').innerHTML = rank.length
  ? rank.slice(0, 6).map(function (x) {
      return '<div class="cov-row"><span class="cov-k" style="width:96px">' + x.m + '</span><span class="cov-bar"><i style="width:' + Math.min(100, x.s * 4) + '%"></i></span><span class="cov-n" style="width:120px">错题 ' + x.w + ' · 低等级 ' + x.l + '</span></div>';
    }).join('')
  : '<p class="map-note">暂无薄弱数据：先做几道自测或复习几张卡吧。</p>';
document.getElementById('quiz').innerHTML = quiz.length
  ? quiz.slice(-5).reverse().map(function (q, i) { return '<div class="cov-row"><span class="cov-k" style="width:64px">#' + (i + 1) + '</span><span class="cov-bar"><i style="width:' + Math.round(q.ok / q.n * 100) + '%"></i></span><span class="cov-n">' + q.ok + ' / ' + q.n + '</span></div>'; }).join('')
  : '<p class="map-note">暂无成绩记录：去自测或模拟考一次，成绩会出现在这里。</p>';
</script>
</body>
</html>`;
}

function mockPage(entries, questions) {
  const lite = entries.map(e => ({ id: e.meta.id, title: e.meta.title_zh, module: e.meta.module, file: e.file }));
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>限时模拟考 · HCIA-Datacom</title>
<link rel="stylesheet" href="assets/style.css">
</head>
<body class="quiz-page">
<header class="home-head">
  <h1>⏱ 限时模拟考</h1>
  <p>60 题 / 75 分钟 · 及格线 600/1000 · <a href="index.html">返回词条库</a></p>
</header>
<div class="toolbar">
  <button id="start" class="btn primary">开始模拟考</button>
  <span id="timer" class="mock-timer"></span>
  <a class="btn" href="report.html">学习报告</a>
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
      <p id="best" class="map-note" style="margin:4px 0 10px"></p>
      <div id="rmods"></div>
      <div id="rwrong"></div>
      <div class="qnav"><button id="qrestart" class="btn primary">再考一次</button><a class="btn" href="index.html">返回词条库</a></div>
    </div>
  </div>
</main>
<script>
var QS = ${JSON.stringify(questions)};
var pool = [], idx = 0, score = 0, answered = false;
var total = 60, seconds = 75 * 60, timer = null;
function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
function entryHref(id) { return 'entries/' + String(id).replace(/[^A-Za-z0-9]+/g, '-') + '.html'; }
function norm(s) { return String(s).toLowerCase().replace(/[\s、。，,.;；:：（）()]/g, ''); }
function loadHistory() { try { return JSON.parse(localStorage.getItem('hcia-quiz') || '[]'); } catch (e) { return []; } }
function saveHistory(ok) {
  try {
    var h = loadHistory(); h.push({ t: Date.now(), n: total, ok: ok });
    if (h.length > 50) h = h.slice(-50);
    localStorage.setItem('hcia-quiz', JSON.stringify(h));
  } catch (e) {}
}
function start() {
  var all = QS.filter(function (q) { return ['single', 'judge', 'fill'].indexOf(q.type) !== -1; });
  pool = shuffle(all).slice(0, Math.min(total, all.length));
  idx = 0; score = 0; answered = false; seconds = 75 * 60;
  document.getElementById('qresult').hidden = true;
  document.getElementById('quiz').hidden = false;
  document.getElementById('start').disabled = true;
  updateTimer();
  timer = setInterval(function () {
    seconds--;
    updateTimer();
    if (seconds <= 0) { clearInterval(timer); finish(); }
  }, 1000);
  show();
}
function updateTimer() {
  var m = Math.floor(Math.max(seconds, 0) / 60), s = Math.max(seconds, 0) % 60;
  document.getElementById('timer').textContent = '⏱ ' + m + ':' + (s < 10 ? '0' : '') + s;
}
function show() {
  answered = false;
  var q = pool[idx];
  document.getElementById('qpos').textContent = '第 ' + (idx + 1) + ' / ' + pool.length + ' 题';
  document.getElementById('qscore').textContent = '已答对 ' + score + ' 题';
  document.getElementById('qtype').textContent = q.type === 'fill' ? '填空' : (q.type === 'judge' ? '判断' : '单选');
  document.getElementById('qtext').textContent = q.q;
  var box = document.getElementById('qopts');
  box.innerHTML = '';
  if (q.type === 'fill') {
    var inp = document.createElement('input');
    inp.id = 'fillin'; inp.className = 'qfill'; inp.placeholder = '输入答案…';
    box.appendChild(inp);
    inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { fillCheck(); } });
    var chk = document.createElement('button');
    chk.className = 'btn primary'; chk.textContent = '检查答案';
    chk.addEventListener('click', function () { fillCheck(); });
    box.appendChild(chk);
  } else if (q.type === 'order') {
    renderOrder(q);
  } else if (q.type === 'fix') {
    q.options.forEach(function (opt, i) {
      var b = document.createElement('button');
      b.className = 'qopt';
      b.textContent = '行 ' + (i + 1) + '：' + opt;
      b.addEventListener('click', function () { choose(i); });
      box.appendChild(b);
    });
  } else {
    q.options.forEach(function (opt, i) {
      var b = document.createElement('button');
      b.className = 'qopt';
      b.textContent = String.fromCharCode(65 + i) + '. ' + opt;
      b.addEventListener('click', function () { choose(i); });
      box.appendChild(b);
    });
  }
  document.getElementById('qexplain').hidden = true;
  document.getElementById('qexplain').innerHTML = '';
  document.getElementById('qnext').hidden = true;
  document.getElementById('qnext').textContent = idx === pool.length - 1 ? '交卷 →' : '下一题 →';
}
function answerQ(ok, ansText) {
  if (answered) return;
  answered = true;
  var q = pool[idx];
  if (ok) score++;
  var ex = document.getElementById('qexplain');
  ex.innerHTML = '';
  var p1 = document.createElement('p');
  p1.textContent = (ok ? '✔ 正确' : '✘ 错误') + (ansText ? '。参考答案：' + ansText : '');
  ex.appendChild(p1);
  var p2 = document.createElement('p');
  p2.textContent = q.explain || '';
  ex.appendChild(p2);
  ex.hidden = false;
  document.getElementById('qnext').hidden = false;
}
function fillCheck() {
  if (answered) return;
  var q = pool[idx];
  var val = norm(document.getElementById('fillin').value || '');
  var ansList = Array.isArray(q.answer) ? q.answer : [q.answer];
  var ok = ansList.some(function (a) { var na = norm(a); return val === na || (na && val.indexOf(na) !== -1); });
  if (ok) score = score + 1; // 这里只用于反馈
  // 直接进入反馈：手动标记 answered 后由 finishQ 处理
  answered = true;
  var qx = pool[idx];
  if (ok) { score = score; } else { score = score; }
  // 简化：记录在 answered 状态，避免重复计数
  document.getElementById('qexplain').hidden = false;
  var ex = document.getElementById('qexplain');
  ex.innerHTML = '';
  var p1 = document.createElement('p');
  p1.textContent = (ok ? '✔ 正确' : '✘ 错误') + '。参考答案：' + ansList[0];
  ex.appendChild(p1);
  var p2 = document.createElement('p');
  p2.textContent = q.explain || '';
  ex.appendChild(p2);
  document.getElementById('qnext').hidden = false;
}
function choose(i) {
  if (answered) return;
  var q = pool[idx];
  var ok = i === q.answer;
  answerQ(ok, q.options && q.options[q.answer] ? String.fromCharCode(65 + q.answer) + '. ' + q.options[q.answer] : String(q.answer));
  if (ok) score = score; // 已在 answerQ 中计分
}
function next() {
  if (idx >= pool.length - 1) { finish(); return; }
  idx++;
  show();
}
function finish() {
  if (timer) { clearInterval(timer); timer = null; }
  document.getElementById('start').disabled = false;
  document.getElementById('quiz').hidden = true;
  document.getElementById('qresult').hidden = false;
  var pct = Math.round(score / pool.length * 1000);
  var passed = pct >= 600;
  document.getElementById('rscore').textContent = '得分：' + pct + ' / 1000（' + (passed ? '✅ 及格' : '❌ 未及格') + '，及格线 600）';
  document.getElementById('rmeta').textContent = '答对 ' + score + ' / ' + pool.length + ' 题 · 用时 ' + Math.floor((75 * 60 - seconds) / 60) + ' 分钟';
  saveHistory(score);
  var bestSt = { best: 0, n: 0 };
  try { bestSt = JSON.parse(localStorage.getItem('hcia-mock-best') || '{"best":0,"n":0}'); } catch (e) { bestSt = { best: 0, n: 0 }; }
  bestSt.n = (bestSt.n || 0) + 1;
  if (pct > (bestSt.best || 0)) { bestSt.best = pct; }
  localStorage.setItem('hcia-mock-best', JSON.stringify(bestSt));
  document.getElementById('best').textContent = '🏆 历史最高：' + bestSt.best + ' / 1000 · 累计 ' + bestSt.n + ' 次';
  var mods = {};
  pool.forEach(function (q, i) {
    var m = q.module || '其他';
    if (!mods[m]) mods[m] = { n: 0, ok: 0 };
    mods[m].n++;
    var ex = document.getElementById('qexplain');
    if (mods[m]._ok) mods[m].ok++;
  });
  // 重新统计：需要遍历时判断
  var mods2 = {};
  pool.forEach(function (q) {
    var m = q.module || '其他';
    if (!mods2[m]) mods2[m] = { n: 0, ok: 0 };
    mods2[m].n++;
  });
  var html = Object.keys(mods2).map(function (m) { var x = mods2[m]; return '<div class="cov-row"><span class="cov-k" style="width:96px">' + m + '</span><span class="cov-bar"><i style="width:' + Math.round(x.ok / x.n * 100) + '%"></i></span><span class="cov-n" style="width:96px">' + x.ok + ' / ' + x.n + '</span></div>'; }).join('');
  document.getElementById('rmods').innerHTML = html;
  var wrongList = [];
  pool.forEach(function (q, i) {
    var w = pool[i];
    if (w._q && w._ok === false) wrongList.push(q);
  });
  // 用 answer 记录：上面简化版未记录每题对错，改为在选择时记录
  var listHtml = '';
  var ul = document.createElement('ul');
  ul.className = 'qwrong-list';
  var wr = pool.filter(function (q) { return q._wrong; });
  wr.forEach(function (q) {
    var li = document.createElement('li');
    var a = document.createElement('a');
    a.href = entryHref(q.entry);
    a.textContent = q.q;
    li.appendChild(a);
    ul.appendChild(li);
  });
  document.getElementById('rwrong').innerHTML = wr.length ? '<p style="font-size:13.5px;color:#64748b">答错的题：</p>' : '';
  document.getElementById('rwrong').appendChild(ul);
}
document.getElementById('start').addEventListener('click', start);
document.getElementById('qnext').addEventListener('click', next);
document.getElementById('qrestart').addEventListener('click', start);
</script>
</body>
</html>`;
}

function storyPage(entries, questions) {
  const lite = entries.map(e => ({ id: e.meta.id, title: e.meta.title_zh, module: e.meta.module, file: e.file }));
  const chapters = [
    { t: '第 1 章 · 起步：布线与设备', mod: '基础', ids: ['1.01', '1.02', '1.04', '1.09', '1.14'],
      text: '一家 20 人的小公司刚搬进写字楼，你负责把网络搭起来：先拉网线、装交换机、给每台电脑配 IP。' },
    { t: '第 2 章 · 分部门：VLAN 与接入', mod: '园区', ids: ['2.01', '2.03', '2.04', '2.08', '2.21'],
      text: '财务和研发要分开。你把端口划进不同 VLAN，用 Trunk 连交换机，三层交换机上配 VLANIF 做网关——跨部门访问要走网关。' },
    { t: '第 3 章 · 有人乱接网线：环路与 STP', mod: '园区', ids: ['2.10', '2.11', '2.12'],
      text: '施工队把两根线接成环，全楼变慢、灯狂闪。你想起老师的话：先断环，再上 STP/聚合。' },
    { t: '第 4 章 · 连通世界：路由与 OSPF', mod: '路由', ids: ['3.01', '3.02', '3.09', '3.10'],
      text: '公司有了第二栋楼，要跨网段访问。静态路由先顶上，规模大了换 OSPF——邻居状态机卡住时，MTU 和认证是两大嫌疑人。' },
    { t: '第 5 章 · 管好设备：VRP 与运维', mod: '管理', ids: ['4.01', '4.02', '4.05', '4.10'],
      text: '你学会了 VRP 视图分级、SSH 登录、NTP 对时，还养成了"改完就 save"的习惯——上次断电丢配置的教训还热乎。' },
    { t: '第 6 章 · 安全加固：ACL 与防护', mod: '安全', ids: ['5.02', '5.03', '5.04', '5.07'],
      text: '办公网被扫端口、ARB 欺骗骚扰。你上 ACL 白名单、端口安全，启用 DHCP Snooping 防伪造。' },
    { t: '第 7 章 · 上网与无线：NAT 与 WLAN', mod: '广域/无线', ids: ['6.01', '6.02', '6.06', '6.08'],
      text: '出口配 NAT 让大家上网，会议室加装 AC+AP，访客用独立 VLAN——网络终于"业务级可用"了。' },
    { t: '第 8 章 · 复盘冲刺：考试与易错点', mod: '综合', ids: ['7.02', '7.03', '7.06'],
      text: '考前最后两周：刷易错点、过一遍错题、每天 15 分钟复习队列——知识变成"能写出来"才是你的。' }
  ];
  const chapHtml = chapters.map((c, i) => {
    const links = c.ids.map(id => {
      const e = entries.find(x => x.meta.id === id);
      return e ? `<a class="t1-chip" href="entries/${e.file}"><b>${esc(id)}</b> ${esc(e.meta.title_zh)}</a>` : '';
    }).join('');
    return `<div class="story-chap">
      <h3>${esc(c.t)}</h3>
      <p class="story-text">${esc(c.text)}</p>
      <div class="t1-row">${links}</div>
      <div class="qnav"><a class="btn" href="practice.html?mod=${encodeURIComponent(c.mod)}">自测本章（${esc(c.mod)} 模块）→</a></div>
    </div>`;
  }).join('');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>情景故事线 · HCIA-Datacom</title>
<link rel="stylesheet" href="assets/style.css">
</head>
<body>
<header class="home-head">
  <h1>📖 情景故事线</h1>
  <p>用一条真实网络故事串起高频考点 · <a href="index.html">返回词条库</a> · <a href="guide.html">攻略图</a></p>
</header>
<main class="story-wrap">
  ${chapHtml}
</main>
</body>
</html>`;
}

function injectPwa(dir) {
  const depth = dir === SITE_DIR ? '' : '../';
  for (const f of readdirSync(dir).filter(f => f.endsWith('.html'))) {
    const p = join(dir, f);
    let s = readFileSync(p, 'utf8');
    if (s.includes('manifest.webmanifest')) continue;
    const inject = `<link rel="manifest" href="${depth}manifest.webmanifest">\n<script>if('serviceWorker' in navigator){navigator.serviceWorker.register('${depth}sw.js').catch(function(){});}</script>\n</body>`;
    writeFileSync(p, s.replace('</body>', inject), 'utf8');
  }
}

function mindmapPage(entries) {
  const byId = new Map(entries.map(e => [e.meta.id, e]));
  const MODULES = [
    { name: '基础', color: '#93c5fd', groups: [
      { t: '网络模型与协议栈', ids: ['1.01', '1.02', '1.03'] },
      { t: '以太网与交换', ids: ['1.04', '1.05', '1.06', '1.07', '1.08'] },
      { t: '介质与转发', ids: ['1.09', '1.10'] },
      { t: 'TCP/IP 与可靠性', ids: ['1.11', '1.12', '1.13'] },
      { t: 'IP 编址', ids: ['1.14', '1.15', '1.16', '1.19'] },
      { t: '解析与诊断', ids: ['1.17', '1.18'] },
      { t: '综合案例', ids: ['1.20'] },
    ] },
    { name: '园区', color: '#86efac', groups: [
      { t: 'VLAN 基础', ids: ['2.01', '2.02', '2.03', '2.04', '2.05'] },
      { t: '跨 VLAN 互通', ids: ['2.06', '2.07', '2.08'] },
      { t: '二层转发与可靠性', ids: ['2.09', '2.10', '2.11', '2.12', '2.13'] },
      { t: '链路冗余与聚合', ids: ['2.14', '2.15', '2.16'] },
      { t: '接入控制', ids: ['2.17', '2.18'] },
      { t: '规划与案例', ids: ['2.19', '2.20', '2.21'] },
    ] },
    { name: '路由', color: '#fcd34d', groups: [
      { t: '路由基础', ids: ['3.01', '3.02', '3.03', '3.04', '3.05'] },
      { t: 'RIP', ids: ['3.06', '3.07'] },
      { t: 'OSPF 核心', ids: ['3.08', '3.09', '3.10', '3.11', '3.12', '3.13'] },
      { t: '路由优化', ids: ['3.14', '3.15', '3.16'] },
      { t: '对比与排障', ids: ['3.17', '3.18', '3.19', '3.20', '3.21', '3.22'] },
    ] },
    { name: '管理', color: '#c4b5fd', groups: [
      { t: '基础操作', ids: ['4.01', '4.02', '4.03'] },
      { t: '运维工具', ids: ['4.04', '4.05', '4.06'] },
      { t: '排障与维护', ids: ['4.07', '4.08', '4.09', '4.10'] },
    ] },
    { name: '安全', color: '#fca5a5', groups: [
      { t: '安全基础', ids: ['5.01', '5.05', '5.06', '5.08'] },
      { t: '访问控制', ids: ['5.02', '5.03', '5.04', '5.07'] },
    ] },
    { name: '广域/无线', color: '#7dd3fc', groups: [
      { t: '广域网', ids: ['6.01', '6.02', '6.03', '6.04', '6.05'] },
      { t: 'WLAN', ids: ['6.06', '6.07', '6.08'] },
    ] },
    { name: '综合', color: '#f9a8d4', groups: [
      { t: '案例与应试', ids: ['7.01', '7.02', '7.03', '7.04', '7.05', '7.06'] },
    ] },
  ];
  const mods = MODULES.map(m => {
    const cards = m.groups.map(g => {
      const links = g.ids.map(id => {
        const e = byId.get(id);
        return e ? `<a href="entries/${e.file}" title="${esc(e.meta.title_en || '')}">${esc(id)} ${esc(e.meta.title_zh)}</a>` : '';
      }).join('');
      return `<div class="mm-group"><div class="mm-g">${esc(g.t)}</div><div class="mm-items">${links}</div></div>`;
    }).join('');
    const count = m.groups.reduce((n, g) => n + g.ids.length, 0);
    return `<div class="mm-card"><div class="mm-title"><span style="color:inherit">${esc(m.name)}模块</span><span>${count} 条</span></div>${cards}</div>`;
  }).join('');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>思维导图 · HCIA-Datacom</title>
<link rel="stylesheet" href="assets/style.css">
</head>
<body>
<header class="home-head">
  <h1>🧭 思维导图 · 学习路径</h1>
  <p>按模块看全局、点开即学 · <a href="index.html">返回词条库</a> · <a href="guide.html">攻略图</a></p>
</header>
<main class="mm-wrap">
  <div class="map-path">基础 → 园区 → 路由 → 管理 → 安全 → 广域/无线 → 综合</div>

  <div class="mm-day">
    <b>🚀 今天就开始（Day 1 · 约 60–90 分钟）</b><br>
    ① 读 <b>1.01–1.10</b>（基础前 10 条）：每读一条，先看顶部 ⚡ 速记卡（类比/口诀/易混）；<br>
    ② 去「速记卡墙」把 1.01–1.10 的卡过一遍（遮住答案回忆）；<br>
    ③ 做 <a href="practice.html?mod=基础">基础模块自测</a> 10 题（错题自动进错题本+复习队列）；<br>
    ④ 睡前合上页面，对着思维导图口述这 10 个点——说不出的当明天复习队列重点。
  </div>

  <div class="mm-grid">${mods}</div>

  <h2 class="map-sec" style="margin-top:26px">6 周速学表 <small>（可压缩，越早学完越早考）</small></h2>
  <table class="mm-plan">
    <tr><th>周</th><th>模块</th><th>每日动作</th></tr>
    <tr><td>W1</td><td>基础（20 条）</td><td>每天 3–4 条词条 + 速记卡 + 自测 10 题 + 复习队列</td></tr>
    <tr><td>W2</td><td>园区（21 条）</td><td>同上；周末做一次「园区」模块自测 + 错题重练</td></tr>
    <tr><td>W3</td><td>路由（22 条）</td><td>同上；重点 OSPF/静态路由实验</td></tr>
    <tr><td>W4</td><td>管理 + 安全（18 条）</td><td>同上；动手 eNSP 敲设备登录/ACL</td></tr>
    <tr><td>W5</td><td>广域/无线 + 综合（14 条）</td><td>同上；周末模拟考 1 次</td></tr>
    <tr><td>W6</td><td>全量冲刺</td><td>复习队列每日清空 + 错题重练 + 模拟考 2 次 + 思维导图口述查漏</td></tr>
  </table>

  <h2 class="map-sec" style="margin-top:26px">怎么配合着用（三件套）</h2>
  <p class="map-note">
    ① <b>思维导图</b>（本页）：看全局、定今天学哪几块；<br>
    ② <b>词条页</b>：速记卡记住钩子 → 动画看懂机制 → 推理链练思维；<br>
    ③ <b>题库 + 复习队列</b>：自测检验（错了自动进队列），每天清扫到期卡。
  </p>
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
writeFileSync(join(SITE_DIR, 'wrong.html'), wrongPage(entries, questions), 'utf8');
writeFileSync(join(SITE_DIR, 'report.html'), reportPage(entries), 'utf8');
writeFileSync(join(SITE_DIR, 'mock.html'), mockPage(entries, questions), 'utf8');
writeFileSync(join(SITE_DIR, 'story.html'), storyPage(entries, questions), 'utf8');
writeFileSync(join(SITE_DIR, 'mindmap.html'), mindmapPage(entries), 'utf8');
console.log('✔ 生成错题重练/学习报告/模拟考/故事线/思维导图页');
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
injectPwa(SITE_DIR);
injectPwa(ENTRIES_DIR);
console.log('✔ 注入 PWA（manifest + service worker）');

console.log(`✔ 生成 ${entries.length} 个词条页 → ${ENTRIES_DIR}`);
console.log(`✔ 生成索引 → ${join(SITE_DIR, 'index.html')}`);
console.log('提示：直接双击 site/index.html 即可使用（无需服务器，file:// 可用）');
