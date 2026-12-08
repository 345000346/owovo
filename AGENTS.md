# AGENTS.md

本文件是仓库的**唯一协作说明**（无 `README.md`），供人与 AI / 自动化助手共用：构建、架构、内容模型、代码写法与验证。

## 构建与开发命令

```bash
npm ci                    # 首次 / CI：按 lock 安装，勿用 npm install 漂移依赖
npm run dev               # 本地 Hugo 开发服务器（含草稿；不生成/更新 Pagefind）
npm run build:site        # 仅 Hugo（--environment production --gc --minify --cleanDestinationDir）
npm run build:search      # 仅 Pagefind 索引（--site public）
npm run smoke             # 对 public/ 做构建后断言
npm run test:e2e          # 本地浏览器 E2E + Axe WCAG 2.2 AA 扫描（需先 build）
npm run build             # 生产全流程：site + search + smoke
npm run preview           # 先构建 site + search 再 pagefind --serve 预览
npm run hugo:env          # 打印本机 Hugo 环境
```

维护（不进默认 CI）：

```bash
node scripts/normalize-frontmatter.mjs   # 重排 content front matter；移除 slug/lastmod/categories，文章侧丢掉 toc: true；字段间注释挂到其后键随排序搬运；FM 未闭合或顶层键重复时跳过该文件并以 exit 1 报错
```

注意：

- `build:site` **必须**带 `--environment production`，以便 `layouts/robots.txt` 输出 `Allow: /` 与指向正式域名的 Sitemap（两项均由 smoke 断言）。
- 若本机正在跑 `hugo server`，勿与 `build` 共用被污染的 `public/`（server 会写入 livereload）；构建前先停 server。
- Windows / PowerShell：`build:search` 会向 stderr 打印 `Pagefind doesn't support stemming for the language zh-cn.`，可能令 npm/PS 管道伪报 `NativeCommandError` 或 exit 1；属已知噪音，最终以 `npm run smoke` 输出 `ok` 为准。
- **不使用 Prettier** 或其它自动格式化；缩进/换行遵守 `.editorconfig`，其余按「代码写法约定」手写。
- **无** `cf:setup` / Cloudflare 一键脚本；Cloudflare 控制台配置不在仓库维护。
- Node：`.node-version` 为**精确 pin**（CI / 本地按文件安装）；`package.json` `engines` 为最低线地板，本地由 `.npmrc` engine-strict 强制。
- Hugo：**extended**，版本见 `.hugo-version`（CI 动态读取；勿把具体版本号写进本文档）。

## 项目结构

```
config/_default/          # Hugo 配置
  hugo.yaml               # 站点、菜单、输出格式、related 推荐策略
  markup.yaml             # Goldmark、Chroma（lineNumbersInTable: false）、TOC
  params.yaml             # 作者、描述、明/暗主题色与强调色
layouts/                  # 站点模板（Hugo 0.146+ 新模板系统；已压平，无 themes/）
  baseof.html             # 全站壳（顶栏、主内容、回顶、页脚、搜索命令面板、图片灯箱）
  home.html               # 首页（导语 + 无卡片头条 + subgrid 目录式清单 + 三栏分页）
  home.rss.xml            # 首页 RSS（/rss.xml，含全文 <content:encoded> 与 /rss.xsl）
  single.html             # 通用单页（type: page）
  term.html               # 标签 term 列表
  taxonomy.html           # 标签索引（两列纸面细线清单）
  404.html                # 404 错误页
  _markup/                # render hooks（heading / blockquote / codeblock / image / link / table）
  _partials/              # 组件与工具 partials
  _shortcodes/            # 自定义 shortcodes（about-socials）
  post/                   # 文章 single（居中纸面单栏 + 宽屏右侧边注 TOC + 相关阅读）
  archives/               # 文章归档普通页（type: archives）
assets/
  css/                    # 原生现代 CSS 模块（00-layers.css ~ 06-pages.css，零 Sass）
  js/                     # Hugo js.Build（esbuild ESM）：site.js / search-dialog.js / article.js + lib/ + modules/
  icons/favicon.svg       # 模板化 SVG Favicon（自动同步 params.yaml 主题色）
  images/avatar.webp      # 供 Hugo Image Processing 生成兼容社交爬虫的 OG PNG 图
data/                     # Socials.toml（页脚、首页 Hero、关于页名片与 JSON-LD sameAs 共用）
content/                  # 内容（文章、关于、想法、普通归档页等）
static/                   # 原样发布；rss.xsl 美化 RSS；love.html 与 love/ 由作者单独维护，勿随主站改动
scripts/
  smoke-public.mjs        # 构建后 public/ 断言
  normalize-frontmatter.mjs  # 维护：FM 字段序、slug/lastmod/categories 清理与 toc 默认
e2e/
  e2e.mjs                 # 本地 Playwright E2E + @axe-core/playwright WCAG 2.2 AA 扫描
archetypes/default.md     # 新文章 front matter 模板
.github/workflows/        # GitHub Pages：build + smoke →（非 PR）deploy
LICENSE.md                # 主站代码 MIT；内容与第三方资产例外
```

## 架构要点

- **单站点 & 简体中文**：`layouts` / `assets` 在仓库根；无 i18n，UI 文案写在模板中。
- **视觉风格契约（原版素雅纸面细线风 × 重构后三态图标主题按钮）**：
  - 全站视觉完整延续原站素雅东方出版风：冷灰绿纸面底（`#edeee7` / 暗色墨绿 `#131612`）+ 阶梯墨色文字 + 印泥朱红主强调色（用于品牌小方印、链接悬停、导航当前项字下朱红细线与焦点），全色阶满足 WCAG 2.2 AA（≥ 4.5:1）。
  - 顶栏为不透明纸面与 1px 细线分隔（`47.25rem` 宽，与正文齐平），采用纯文字字下朱红细线导航，并在右侧接入重构后的三态图标主题切换按钮（浅色 / 深色 / 跟随系统）；页脚为 `47.25rem` 宽、1px 顶细线纯文字双栏布局。
  - 首页为导语 + 无卡片导语式头条 + `subgrid` 目录式清单 + 三栏纯文字分页；文章页保持 `47.25rem` 居中正文，宽屏（≥ `78rem`）右侧悬浮 1px 细线边注目录；归档与标签索引采用无胶囊细线清单。
- **0 字体负载（Zero WebFont Payload）**：
  - 不托管、不预加载、不下载任何 WebFont 文件（首屏字体传输 0 KB / 0 请求）。
  - 双角色系统字体栈：UI、导航、元信息与页脚使用高清系统无衬线栈（`--font-sans`）；大标题与文章正文优先高质量系统衬线栈（`--font-editorial`：`"Iowan Old Style", Georgia, "Songti SC", "Noto Serif CJK SC", "Source Han Serif SC"`），**刻意排除 Windows 点阵 `SimSun`**，Windows 默认环境平滑回退至 `Microsoft YaHei UI`；代码使用本地等宽栈。
  - 开启现代 CJK 排版属性：`text-autospace: normal`、`text-spacing-trim: trim-start`、`line-break: strict`、`text-wrap: balance/pretty`。
- **原生现代 CSS（零 Sass）**：
  - 不依赖 `sass-embedded` 或外部预处理器。`layouts/_partials/style.html` 将 `assets/css/00-layers.css` ~ `06-pages.css` 通过 `resources.Concat` + `resources.Minify` + `resources.Fingerprint` 输出单一带 SRI 的样式表。
  - 显式声明 `@layer reset, tokens, base, layout, components, prose, pages, utilities;`；颜色与 Chroma 代码高亮全部基于 `light-dark()` + `color-mix()` 单套声明，无重复主题块。
  - 尊重浏览器默认根字号（`html { font-size: 100%; }`），正文排版严格收口在 `.prose`；`html { scrollbar-gutter: stable; }` 防短页横向抖动；支持 `@view-transition { navigation: auto; }` 与 `:active-view-transition-type(theme-toggle)` 精确圆弧主题切换。
- **模块化 JS（Hugo `js.Build` / esbuild）**：
  - `layouts/_partials/script.html` 通过 Hugo 内置 `js.Build`（ESM, esbuild, `es2022`）构建三个独立入口并附加 SRI：`site.js`（主题、原生 `<dialog>` 移动导航、`IntersectionObserver` 回顶与阅读进度）、`search-dialog.js`（全站命令面板）、`article.js`（仅文章页及 `toc: true` 普通页：`IntersectionObserver` TOC ScrollSpy、非表格代码复制、原生 `<dialog>` 图片灯箱、`?hl=` 高亮）。
  - **严格 CSP 卫生**：全站 HTML 不含任何内联事件处理器（`onload=` / `onclick=` 等）；`toc.html` 无内联脚本（纯 CSS 区分窄屏折叠与宽屏侧栏）；仅 `head.html` 保留唯一同步 FOUC `<script>`。
- **搜索与页内高亮（Pagefind Core API）**：
  - 构建后运行 `pagefind --site public`，仅索引文章（`data-pagefind-body` 挂在文章 `<article>`，非文章页 `<body>` 挂 `data-pagefind-ignore`；目录、版权、标签区、相关阅读、代码行号与复制按钮均排除）。
  - 彻底弃用旧版 Svelte `pagefind-ui.js` / `pagefind-highlight.js`；`search-dialog.js` 首次打开时动态 `import("/pagefind/pagefind.js")` 驱动自研命令面板（支持 `Ctrl/Cmd+K`、`/`、`/#search`、中文 IME 防抖、标签筛选、空态快捷项、完整 ARIA `combobox`/`listbox` 键盘导航）。
  - `?hl=` 页内高亮由 `assets/js/modules/search-highlight.js` 优先通过零 DOM 侵入的 **CSS Custom Highlight API**（`::highlight(search-hit)`）实现，并提供顶部一键「清除高亮」提示条（旧浏览器自动回退 `<mark class="search-highlight">`）。
- **媒体、SEO 与 RSS**：
  - `render-image.html` 对资源目录图输出 **AVIF + WebP** 双源响应式 `<picture>`，独立块图自动包裹 `<figure>` / `<figcaption>` 并接入原生图片灯箱。
  - `seo.html` 将 `og:image` 转为微信/社交爬虫普遍兼容的 **JPG / PNG** 并附带宽高与 MIME；JSON-LD 采用 `@graph`（个人博客 `Person` + `sameAs`、`WebSite`、`BlogPosting` + `keywords` + `BreadcrumbList`）。
  - `home.rss.xml` 输出 `/rss.xml`（最近 20 篇文章），同时提供摘要 `<description>` 与绝对化全文 `<content:encoded>`，并关联 `/rss.xsl` 供浏览器友好预览。
- **section 输出与列表入口**：`disableKinds: ["section"]` 关闭 `/post/` section 根页；权威文章列表为 `/archives/`；taxonomy 仅 `tags`。
- **CI/CD**：`main` 推送：`npm ci` → `build:site --panicOnWarning --logLevel warn` → `build:search` → `smoke` → deploy Pages；PR 只构建不部署；E2E 仅本地按需运行。
- **域名 / CDN**：`baseURL` + `static/CNAME` → `https://owovo.xyz`；勿改为 `*.github.io`。

## 代码写法约定

### 通用

- UTF-8、LF、文件末换行（`.editorconfig`）。
- JS / CSS / YAML / `scripts`：2 空格；`layouts/**`：4 空格。
- 提交信息：`type(scope): 一句话摘要` + 空行 + 正文；摘要与正文用简单直白的中文写明改了什么、为什么改；按变更类型拆分提交。
- 不引入 Prettier、TypeScript 或外部前端打包器（直接使用 Hugo 原生 `js.Build` 与原生 CSS）。

### JavaScript（`assets/js`）

- 文件头写清职责与跨文件契约；采用 ESM `import`/`export` 模块拆分，由 Hugo `js.Build` 打包。
- `const` / `let`，不用 `var`（`head.html` FOUC 内联脚本除外）；双引号优先、语句带分号、不写 `"use strict"`。
- DOM 缺失时静默 `return`；仅失败路径 `console.error`。
- 自有 class 用连字符，禁止 `__` BEM。

### JavaScript（`scripts/*.mjs` 与 `e2e/*.mjs`）

- `node:` 前缀 import；文件头写清用途与用法；失败写 stderr 并以非零码退出。

### CSS（`assets/css`）

- 原生 CSS，按编号模块划分，所有规则放入对应 `@layer`。
- 令牌定义在 `01-tokens.css`（`light-dark()` / `color-mix()`）；正文 Markdown 样式仅写入 `05-prose.css` 的 `.prose` 作用域。
- 自有 class 用连字符，禁止 `__` BEM。

### Hugo 模板

- 缩进 4 空格；输出敏感处 `{{-` / `-}}`。
- 多参 partial 用 `dict`；文章判断只用 `utils/is-post.html`。
- JS/CSS：`Minify` / `js.Build` + `Fingerprint`，`integrity` + `crossorigin="anonymous"`。
- 链接 render hook 自动排除本站自链；真正外链输出 `target="_blank" rel="external noopener noreferrer"`。

### Front matter（文章）

字段序：

```yaml
title: "..."
date: YYYY-MM-DDTHH:mm:ss+08:00
description: "..."
tags: ["..."]
draft: true           # 仅脚手架新建时；发布前删除
# toc: false          # 默认开启 TOC：勿写 toc: true；仅关闭时写 false
# source / author     # 仅转载
```

- 必填：`title` `date` `description` `tags`；禁止 `categories`、`slug`、`lastmod`。
- 文章 URL 由目录名生成：`content/post/<kebab-case>/index.md` → `/post/<kebab-case>/`。
- 普通页 TOC 为 **opt-in**（如 about：`toc: true`）。
- 日期只使用 front matter `date`；不输出 `lastmod` / `dateModified` / `article:modified_time`。
- 图片放文章目录内引用（自动生成响应式 AVIF/WebP 与灯箱）；深色模式不压暗截图写 `{data-no-dark-filter=true}`；首屏关键图可写 `{data-eager=true}`。
- 支持 GitHub Alerts（`> [!NOTE]` / `[!TIP]` / `[!IMPORTANT]` / `[!WARNING]` / `[!CAUTION]`）渲染为语义 Callout 卡片。

## 验证

提交前：

```bash
npm run build
```

模板改动建议：

```bash
npm run build:site -- --panicOnWarning --logLevel warn
```

本地浏览器 E2E 与 WCAG 2.2 AA 无障碍扫描（前置 `npm run build`）：

```bash
npm run test:e2e
```

测试脚本自带静态服务器服务 `public/`，默认 `channel: msedge`；可通过 `E2E_BROWSER=chromium|firefox|webkit`、`HEADED=1`、`E2E_PUBLIC_DIR`、`E2E_BASE_URL` 定制。覆盖首页与 0 字体网络请求检查、无横向溢出、主题三态切换与持久化、Pagefind Core API 命令面板与标签筛选、`?hl=` 高亮与清除、宽屏 TOC / 代码复制 / 图片灯箱、阅读进度与回顶、移动端原生 `<dialog>` 导航、无 JS 优雅降级，以及 `@axe-core/playwright` 明暗双模式 WCAG 2.2 AA 零违规扫描。

`smoke` 校验：0 字体负载、无内联事件处理器、`@layer` + `light-dark()` + `scrollbar-gutter: stable`、AVIF + WebP 双源图、JPG/PNG 兼容 `og:image`（含宽高）、JSON-LD `@graph`（`Person` 非 `Organization`）、全文 RSS + `/rss.xsl`、Pagefind 范围隔离、`/post/` 根不存在、无修改日期与 `ZgotmplZ`、SRI 完整性及 `CNAME`/`robots.txt`/`sitemap.xml`。
