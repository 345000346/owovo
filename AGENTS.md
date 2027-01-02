# AGENTS.md

本站是简体中文个人博客。此文件记录写作、构建与协作约定。

## 开发与验证

- 使用 `.node-version` 指定的 Node 和 `.hugo-version` 指定的 Hugo extended。按 lock 执行 `npm ci`。
- `npm run dev` 启动 Hugo 并展示草稿。需要全文搜索时用 `npm run preview` 构建站点并预览索引。
- 构建前先停止写入 `public/` 的 Hugo server，避免混入 livereload。
- `npm run build` 依次运行 `build:site`、`build:search` 和 `smoke`。生产构建须带 `--environment production`，确保 robots 与 Sitemap 使用正式域名。
- 模板改动按 CI 运行 `npm run build:site -- --panicOnWarning --logLevel warn`，然后执行完整构建。Pagefind 的中文 stemming 提示可忽略，核对 `smoke-public: ok`。
- `npm run test:e2e` 在构建后运行 Playwright 和 Axe 明暗双模式 WCAG 2.2 AA 扫描。默认使用 Edge，可设 `E2E_BROWSER`、`HEADED`、`E2E_PUBLIC_DIR`、`E2E_BASE_URL`。
- GitHub Pages 工作流在 PR 和部署前用 Chromium 跑交互与无障碍检查，全部通过才上传 main 构建产物。`baseURL` 与 `static/CNAME` 指向 `https://owovo.xyz`。`static/love.html` 和 `static/love/` 由作者独立维护。

## 写作

`content/post/<kebab-case>/index.md` 发布到 `/posts/<kebab-case>/`。必填标题、日期和标签。

```yaml
---
title: "文章标题"
date: 2026-12-13
tags: ["博客", "开发"]
---
```

- 从 `config/_default/params.yaml` 的 `postTags` 选择主题，通常选一至两个。日期可用完整时间和时区。发布时移除 `draft: true`。
- `description` 可覆盖自动摘要。可用 `<!--more-->` 划分摘要。文章按标题结构显示目录，用 `toc: false` 关闭。普通页用 `toc: true` 开启。
- 转载发布时必须同时填写 `source` 和 `author`，原创省略两者。使用目录名控制地址，仅以 `date` 表示发表时间。分享图自动选文章包首张支持的图片，缺图回退到 `assets/images/avatar.webp`。
- 图片放在文章目录，用 Markdown 引用。`{data-eager=true}` 用于首屏关键图，`{data-no-dark-filter=true}` 用于暗色下保持原亮度的截图。提示块支持 GitHub Alerts。

## 页面与交互

- 首页展示导语和最近 7 篇（1 篇头条和 6 篇摘要），`/archives/` 按年份列出全部文章，`/tags/` 按主题浏览，`/thoughts/` 收录想法。文章判断统一用 `utils/is-post.html`，集合用 `utils/post-pages.html`。
- Pagefind 只索引文章标题与正文，搜索框按需加载索引并支持中文输入法和键盘导航。正文和导航在关闭 JS 时仍可用。
- 延续灰绿纸面、朱红强调、居中单栏与宽屏边注目录。使用系统字体，零网络字体请求。新标签页会话默认浅色，使用 sessionStorage 在刷新、跳转和返回时沿用本次会话的主题。主题与跨页面过渡尊重减少动态效果偏好。
- 文章支持目录高亮、阅读时长、进度、回顶、代码复制、响应式 AVIF + WebP 和灯箱。社交分享用 JPG 或 PNG，`/rss.xml` 输出最近 20 篇全文并关联 `/rss.xsl`。

## 代码约定

- UTF-8、LF、文件末换行。模板缩进 4 空格，其余按 `.editorconfig`。手写格式，避免自动格式化。提交按类型拆分，`type(scope): 中文摘要` 后空行写明原因。
- 使用 Hugo 原生模板与资源管道，多参数 partial 用 `dict`。资源指纹配合 SRI 和 `crossorigin="anonymous"`。仅 `head.html` 使用同步 JS 标记脚本，禁止内联事件。外链使用 `target="_blank" rel="external noopener noreferrer"`。
- 原生 CSS 按 `@layer` 分层，令牌放 `01-tokens.css`，正文样式限定于 `05-prose.css` 的 `.prose`。自有类名用连字符。
- JS 用 ESM、双引号和分号，文件头说明职责。DOM 缺失时静默返回，失败时记录错误。Node 脚本使用 `node:` 导入，失败写 stderr 并返回非零退出码。
