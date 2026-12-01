// webapp/verify.mjs —— 词条内容验收脚本（零依赖）
// 用法：node verify.mjs
// 检查：覆盖 95 条清单、front matter 字段、中英标记、中文七节是否齐全、id 唯一
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const CONTENT = join(ROOT, 'content');

// 95 条词条清单（模块, 数量）
const RANGES = [[1, 20], [2, 21], [3, 22], [4, 10], [5, 8], [6, 8], [7, 6]];
const EXPECTED = [];
for (const [m, n] of RANGES) {
  for (let i = 1; i <= n; i++) EXPECTED.push(`${m}.${String(i).padStart(2, '0')}`);
}

const files = readdirSync(CONTENT).filter(f => f.endsWith('.md'));
const problems = [];
const found = new Map();

for (const f of files) {
  const raw = readFileSync(join(CONTENT, f), 'utf8');
  const idm = raw.match(/^id:\s*(\S+)/m);
  const id = idm ? idm[1] : null;
  if (!id) { problems.push(`${f}: 缺少 front matter id`); continue; }
  if (!/^\d+\.\d+$/.test(id)) problems.push(`${id}: id 格式应为 模块.序号（如 3.01）`);
  if (found.has(id)) problems.push(`${id}: 重复出现（${found.get(id)} 与 ${f}）`);
  found.set(id, f);

  const need = ['title_zh', 'title_en', 'summary', 'module', 'type', 'priority', 'animation', 'exam_ref'];
  for (const k of need) {
    if (!new RegExp(`^${k}:`, 'm').test(raw)) problems.push(`${id}: front matter 缺 ${k}`);
  }
  if (!raw.includes('<!-- zh -->')) problems.push(`${id}: 缺 <!-- zh --> 标记`);
  if (!raw.includes('<!-- en -->')) problems.push(`${id}: 缺 <!-- en --> 标记`);

  const zhSections = ['## 一句话定义', '## 原理与逻辑', '## 配置 / 操作要点', '## 实战场景', '## 逻辑推理链', '## 技术难点剖析', '## 考点关联'];
  for (const h of zhSections) {
    if (!raw.includes(h)) problems.push(`${id}: 缺中文小节 ${h}`);
  }
  if (!raw.includes('## Definition')) problems.push(`${id}: 缺英文 Definition 小节`);
}

const missing = EXPECTED.filter(id => !found.has(id));
const extra = [...found.keys()].filter(id => !EXPECTED.includes(id));

console.log(`词条文件: ${files.length} 个；覆盖: ${found.size}/${EXPECTED.length}`);
if (missing.length) console.log(`缺失 ${missing.length} 条: ${missing.join(', ')}`);
if (extra.length) console.log(`清单外 ${extra.length} 条: ${extra.join(', ')}`);
// ---- 速记卡数据校验（meta.json）----
const META_FILE = join(ROOT, 'meta.json');
if (existsSync(META_FILE)) {
  const meta = JSON.parse(readFileSync(META_FILE, 'utf8'));
  const metaMissing = EXPECTED.filter(id => !meta[id] || !meta[id].analogy || !meta[id].mnemonic || !meta[id].trap);
  if (metaMissing.length) {
    problems.push(`meta.json 缺少完整速记卡: ${metaMissing.join(', ')}`);
  } else {
    console.log(`✔ 速记卡数据完整（${EXPECTED.filter(id => meta[id]).length}/${EXPECTED.length} 条）`);
  }
} else {
  problems.push('缺少 meta.json（速记卡数据）');
}

// ---- 题库校验（questions*.json）----
const qFiles = readdirSync(ROOT).filter(f => /^questions.*\.json$/.test(f));
const qIds = new Set();
for (const qf of qFiles) {
  const qs = JSON.parse(readFileSync(join(ROOT, qf), 'utf8'));
  for (const q of qs) {
    if (qIds.has(q.id)) problems.push(`题库重复 id: ${q.id}`);
    qIds.add(q.id);
    const knownTypes = ['single', 'judge', 'fill', 'order', 'fix'];
    if (!knownTypes.includes(q.type)) problems.push(`${q.id}: 未知题型 ${q.type}`);
    if (q.type === 'fill') {
      const ans = q.answer;
      if (!ans || (Array.isArray(ans) ? ans.length === 0 : !String(ans).trim())) problems.push(`${q.id}: 填空题缺少 answer`);
    } else if (q.type === 'order') {
      if (!Array.isArray(q.options) || q.options.length < 2) problems.push(`${q.id}: order options 不足`);
      if (!Array.isArray(q.answer) || q.answer.length !== q.options.length) problems.push(`${q.id}: order answer 长度不匹配`);
      if (new Set(q.answer).size !== q.answer.length) problems.push(`${q.id}: order answer 有重复`);
      if (q.answer.some(a => !Number.isInteger(a) || a < 0 || a >= q.options.length)) problems.push(`${q.id}: order answer 越界`);
    } else {
      if (!Array.isArray(q.options) || q.options.length < 2) problems.push(`${q.id}: 选择题 options 不足`);
      if (typeof q.answer !== 'number' || q.answer < 0 || q.answer >= q.options.length) problems.push(`${q.id}: answer 越界`);
    }
    if (q.entry && !EXPECTED.includes(q.entry)) problems.push(`${q.id}: 引用不存在的词条 ${q.entry}`);
  }
}
console.log(`✔ 题库校验：${qIds.size} 题（${qFiles.join(', ')}）`);

// ---- 考纲版本跟踪 ----
const VERSION_FILE = join(ROOT, 'version.json');
if (existsSync(VERSION_FILE)) {
  const v = JSON.parse(readFileSync(VERSION_FILE, 'utf8'));
  console.log(`✔ 考纲版本：v${v.version}（核对日期 ${v.checked}）`);
  const checked = new Date(v.checked);
  const ageDays = Math.floor((Date.now() - checked.getTime()) / 86400000);
  if (ageDays > 180) console.log(`⚠ 考纲核对已超过 ${ageDays} 天，建议对照官网复查（${v.source || ''}）`);
} else {
  problems.push('缺少 version.json（考纲版本跟踪）');
}

if (problems.length) {
  console.log(`\n格式问题 ${problems.length} 项:`);
  for (const p of problems) console.log('  - ' + p);
  process.exitCode = 1;
} else {
  console.log('✔ 格式检查全部通过');
}
