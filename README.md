# LIGT'S BLOG

[owovo.xyz](https://owovo.xyz) 的 Hugo 源码。文章和图片放在同一目录，站内搜索由 Pagefind 在构建后生成。

## 本地开发

安装 `.node-version` 指定的 Node.js 和 `.hugo-version` 指定的 Hugo extended，在仓库根目录运行：

```sh
npm ci
npm run dev
```

开发服务器会显示草稿。要试用全文搜索，先停止开发服务器，再运行 `npm run preview`。

## 按修改目标找文件

| 修改目标 | 位置 |
| --- | --- |
| 写文章 | `content/post/<kebab-case>/index.md`，配图放在同一目录。目录名对应 `/posts/<kebab-case>/` |
| 修改独立页面 | `content/` 根目录的 Markdown 文件 |
| 调整导航、标签或社交链接 | `config/_default/hugo.yaml`、`config/_default/params.yaml`、`data/Socials.toml` |
| 修改页面结构 | `layouts/baseof.html` 是页面骨架，`home.html`、`post/single.html` 和 `single.html` 分别负责首页、文章和普通页 |
| 调整 Markdown 渲染或短代码 | `layouts/_markup/`、`layouts/_shortcodes/` |
| 修改样式 | `assets/css/` 按数字顺序分层，加载顺序见 `layouts/_partials/head/style.html` |
| 修改交互 | `assets/js/` 下的 `site.js` 和 `article.js` 从同名目录导入模块，`lib/` 放共享代码，`search-dialog.js` 是独立入口 |
| 更新图片与静态文件 | 只需替换 `assets/images/avatar.webp`，原图仍发布到 `/images/avatar.webp`。分享图自动使用文章包中第一张适用的 JPEG、PNG、WebP 或 TIFF，缺图时使用头像。`static/` 下的文件原样发布。 |

`layouts/_partials/` 按职责划分：

- `layout/`：组装文档头、页眉和页脚。
- `page/`：文章和普通页共享正文布局。`toc` 只控制目录，代码复制和图片灯箱独立启用。
- `head/`：生成样式、脚本引用和 SEO 元数据。
- `components/`：渲染菜单、文章列表、目录、搜索框等可复用界面。
- `utils/`：返回数据或判断结果，例如 `is-post.html` 判断是否为文章，`post-pages.html` 获取文章集合。

## 构建与检查

先停止写入 `public/` 的开发服务器。改动模板时，先执行第一条严格检查，再完整构建并测试：

```sh
npm run build:site -- --panicOnWarning --logLevel warn
npm run build
npm run test:e2e
```

`npm run build` 生成站点和搜索索引，并运行 `scripts/smoke-public.mjs`。`npm run test:e2e` 通过 `scripts/e2e.mjs` 检查浏览器交互和明暗主题下的无障碍表现，默认使用 Edge。

PR 和部署构建都用 Chromium 检查同一份产物。浏览器交互或无障碍检查失败时不会上传 Pages 产物。转载文章发布时须同时填写 `author` 和 `source`，原创文章省略这两个字段。

`public/` 是发布产物，`resources/` 是构建缓存，不要直接编辑。写作格式和协作约定见 [AGENTS.md](AGENTS.md)。
