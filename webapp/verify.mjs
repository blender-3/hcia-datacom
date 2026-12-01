// webapp/verify.mjs —— 词条内容验收脚本（零依赖）
// 用法：node verify.mjs
// 检查：覆盖 95 条清单、front matter 字段、中英标记、中文七节是否齐全、id 唯一
import { readFileSync, readdirSync } from 'node:fs';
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
if (problems.length) {
  console.log(`\n格式问题 ${problems.length} 项:`);
  for (const p of problems) console.log('  - ' + p);
  process.exitCode = 1;
} else {
  console.log('✔ 格式检查全部通过');
}
