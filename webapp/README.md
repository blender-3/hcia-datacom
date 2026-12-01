# webapp —— HCIA-Datacom 复习词条库（零依赖静态站）

个人自用：学着用、考前复习用、考完当参考工具用。
**无需安装任何东西，双击 `site/index.html` 即可打开使用**（本地 `file://` 可用，不需要服务器）。

## 目录结构

```
webapp/
├── build.mjs              # 生成器：读 content/*.md → 生成 site/
├── content/               # 词条源文件（一个词条一个 .md）
│   ├── 1.11-tcp-handshake.md
│   └── 2.04-trunk.md
├── site/                  # 生成后的静态站（双击 index.html 使用）
│   ├── index.html         # 首页：搜索 + 模块/优先级筛选
│   ├── entries/*.html     # 词条页：中英切换 + 正文
│   ├── assets/style.css   # 共享样式（静态资产，直接改即可）
│   └── data.json          # 词条元数据（供扩展程序用）
└── README.md
```

## 日常使用流程

1. **查看/复习**：双击 `site/index.html`，用搜索框找词条（支持编号、中文、英文、类型、模块），点词条进入详情，右上角切换「中文 / English」。
2. **新增/修改词条**：在 `content/` 下新建或编辑 `.md` 文件，然后运行：

   ```bash
   node build.mjs
   ```

   生成器会重建 `site/index.html` 与该词条页。
3. **部署到线上（可选）**：把 `webapp/site/` 整个推到 GitHub，开启 GitHub Pages（或 Cloudflare Pages），即可手机/平板随时打开。

## 词条文件格式

```markdown
---
id: 3.09                     # 编号（模块.序号）
title_zh: OSPF 邻居状态机
title_en: OSPF Neighbor State Machine
module: 路由                  # 模块名（与 09 清单一致）
type: B 机制                  # A 概念 / B 机制 / C 配置 / D 排障 / E 设计 / F 案例 / G 推理
priority: P0                 # P0 必做 / P1 有余力
animation: A1                # A1 微动画 / — 无动画
exam_ref: 3.5                # 考纲节号（近似）
---

<!-- zh -->
（中文正文：## 一句话定义、## 原理与逻辑、## 配置/操作要点、
 ## 实战场景、## 逻辑推理链、## 技术难点剖析、## 考点关联）

<!-- en -->
（English body 同结构；可略简）
```

**约定**：
- 正文用 `<!-- zh -->` 和 `<!-- en -->` 分隔中英两部分；
- 动画用 ` ```html ` 代码块直接内嵌 SVG/HTML（如 TCP 握手示例），生成时原样输出，不会被转义；
- 其余 Markdown 子集：标题、列表、表格、加粗/斜体/行内代码、代码块、引用、链接。

## 前端能力（已内置）

| 能力 | 说明 |
|------|------|
| 搜索 | 编号 / 中文 / 英文 / 类型 / 模块 全文过滤（纯前端，file:// 可用） |
| 筛选 | 模块下拉、优先级 P0/P1、按考纲节号筛选 |
| 双语切换 | 词条页「中文/English」按钮 |
| 动画 | SVG + CSS 微动效（无视频、无 JS 依赖） |
| 闪卡模式 | 卡片式自测：看标题回忆要点，点「显示答案」核对 summary |
| 自测模式 | 150 道单选题/判断题（`questions*.json` 驱动，目前 3 个题库文件）：随机顺序、即时判定、解析+词条跳转、答错自动进错题本 |
| 错题本 | 词条页一键「标记错题」，首页「只看错题 / 清空错题」（localStorage 本地保存） |
| 离线 | 全部内联，断网可用 |

## 后续扩展建议

- **词条多起来后（>200）**：可迁移到 Astro/VitePress + Pagefind 获得更成熟的搜索与路由，但是否迁移以"复习体验"为准，不要为技术而技术；
- **复习功能**：下一步可加"闪卡模式、错题本（localStorage）、按考纲筛选、冲刺清单"——优先于任何炫技功能；
- **动画预算**：按 `09` 清单优先给标 `A1` 的机制类条目做动画（当前 19 条带演示），其余用静态图解——动画不是越多越好，够看懂即可。

## 部署到 GitHub Pages（手机随时复习）

**方式 A：Actions 自动部署（推荐，一次配置）**

1. 把整个 `G:\hcia`（含 `.github/workflows/deploy.yml`）推到一个 GitHub 仓库；
2. 仓库 **Settings → Pages → Source** 选择 **GitHub Actions**；
3. 之后每次 `git push`，Actions 会自动执行 `node build.mjs` 并把 `webapp/site/` 发布到 `https://<用户名>.github.io/<仓库名>/`；
4. 手机浏览器打开该地址即可复习（错题本数据存在手机浏览器本地）。

**方式 B：手动发布（不想要 Actions）**

```bash
# 在仓库根目录（G:\hcia）：
git add webapp/site
git commit -m "publish site"
git subtree push --prefix webapp/site origin gh-pages
# 然后 Settings → Pages → Source 选 "Deploy from a branch" → gh-pages / root
```

> 注意：`webapp/site/` 是生成物，改了 `content/*.md` 要重新 `node build.mjs` 再提交，否则发布的是旧版。
