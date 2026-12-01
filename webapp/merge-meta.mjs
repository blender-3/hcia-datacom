// webapp/merge-meta.mjs —— 合并各子代理产出的速记卡 JSON 到 meta.json
// 用法：node merge-meta.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const m = JSON.parse(readFileSync('meta.json', 'utf8'));
const parts = ['meta-a.json', 'meta-b.json', 'meta-c.json', 'meta-d.json'];
let added = 0;
for (const f of parts) {
  if (!existsSync(f)) { console.log('跳过（不存在）:', f); continue; }
  const d = JSON.parse(readFileSync(f, 'utf8'));
  for (const id of Object.keys(d)) {
    if (!m[id]) added++;
    m[id] = d[id];
  }
  console.log('合并', f, '=>', Object.keys(d).length, '条');
}
writeFileSync('meta.json', JSON.stringify(m, null, 2), 'utf8');
console.log('meta.json 共', Object.keys(m).length, '条速记卡');
