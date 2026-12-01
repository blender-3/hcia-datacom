// webapp/check-links.mjs —— 扫描词条内 see_also 交叉引用是否有死链
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const CONTENT = join(ROOT, 'content');
const files = readdirSync(CONTENT).filter(f => f.endsWith('.md'));

const ids = new Set();
const refs = [];

for (const f of files) {
  const raw = readFileSync(join(CONTENT, f), 'utf8');
  const id = (raw.match(/^id:\s*(\S+)/m) || [])[1];
  ids.add(id);
  // 抓取每一行含 see_also → 的引用行（允许 see_also 带反引号包裹）
  const re = /see_also[^\n]*?→\s*([^\n]+)/g;
  let m;
  while ((m = re.exec(raw))) {
    const line = m[1];
    const found = line.match(/\b\d{1,2}\.\d{1,2}\b/g) || [];
    for (const to of found) refs.push({ from: id, to });
  }
}

const bad = refs.filter(r => !ids.has(r.to));
console.log(`引用总数: ${refs.length}；死链: ${bad.length}`);
if (bad.length) {
  const uniq = [...new Set(bad.map(b => `${b.from} -> ${b.to}`))];
  for (const u of uniq) console.log('  死链: ' + u);
  process.exitCode = 1;
} else {
  console.log('✔ 全部 see_also 引用均指向库内词条');
}
