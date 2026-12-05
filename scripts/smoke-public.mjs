/**
 * 构建后对 ./public（或 SMOKE_PUBLIC_DIR / argv[2]）做冒烟断言。
 * 应在 build:site 之后运行；涉及 Pagefind 的断言需先 build:search。
 *
 * 用法：node scripts/smoke-public.mjs [publicDir]
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const publicDir = resolve(
  root,
  process.env.SMOKE_PUBLIC_DIR || process.argv[2] || "public",
);
const siteHost = "https://owovo.xyz";

/** @type {string[]} */
const failures = [];

/** @param {unknown} cond @param {string} message */
function assert(cond, message) {
  if (!cond) {
    failures.push(message);
  }
}

function exitIfFailed() {
  if (!failures.length) {
    return;
  }
  console.error("smoke-public: FAILED");
  for (const f of failures) {
    console.error(`  ✗ ${f}`);
  }
  process.exit(1);
}

/** @param {string} rel */
function publicPath(rel) {
  return join(publicDir, rel);
}

/** @param {string} tag @param {string} name */
function getAttribute(tag, name) {
  const match = tag.match(
    new RegExp(`${name}=(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"),
  );
  return match ? match[1] ?? match[2] ?? match[3] : null;
}

/** @param {string} html @param {RegExp} pattern @param {string} name */
function getTagAttribute(html, pattern, name) {
  const tag = html.match(pattern)?.[0];
  return tag ? getAttribute(tag, name) : null;
}

/** @param {string} rel */
async function readPublic(rel) {
  return readFile(publicPath(rel), "utf8");
}

/** @param {string} rel */
async function exists(rel) {
  try {
    await stat(publicPath(rel));
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {string} dir
 * @param {(name: string) => boolean} pred
 */
async function findFirstFile(dir, pred) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (entry.isFile() && pred(entry.name)) {
      return join(dir, entry.name);
    }
  }
  return null;
}

/** @param {string} dir */
async function listFiles(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(full)));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

/** @param {string} html */
function extractJsonLdTexts(html) {
  const texts = [];
  const pattern =
    /<script\b[^>]*\btype=(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json)[^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(pattern)) {
    texts.push(match[1].trim());
  }
  return texts;
}

/** @param {string} html @param {string} rel */
function assertJsonLdSafe(html, rel) {
  const texts = extractJsonLdTexts(html);
  assert(texts.length > 0, `${rel} missing JSON-LD script`);
  for (const [index, text] of texts.entries()) {
    const label = texts.length === 1 ? rel : `${rel} JSON-LD #${index + 1}`;
    assert(
      !text.includes("</script") && !text.includes("<script"),
      `${label} JSON-LD must not contain raw script tags`,
    );
    try {
      const parsed = JSON.parse(text);
      assert(
        typeof parsed === "object" && parsed !== null && !Array.isArray(parsed),
        `${label} JSON-LD must parse to a non-null object (double-encoded JSON produces a string)`,
      );
    } catch (error) {
      assert(false, `${label} JSON-LD is not valid JSON: ${error.message}`);
    }
  }
}

/** @param {string} rel */
function isArticleHtml(rel) {
  return /^post\/[^/]+\/index\.html$/.test(rel);
}

/** post/<dir>/index.html 的相对路径，按目录名排序（抽样不依赖 readdir 顺序）。 */
async function listPostHtml() {
  let entries;
  try {
    entries = await readdir(publicPath("post"), { withFileTypes: true });
  } catch {
    return [];
  }
  const rels = [];
  for (const name of entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()) {
    const rel = join("post", name, "index.html");
    if (await exists(rel)) {
      rels.push(rel);
    }
  }
  return rels;
}

/** 任选一篇 post 的 index.html 做抽样检查。 */
async function findSamplePostHtml() {
  const rels = await listPostHtml();
  return rels[0] ?? null;
}

// 找到第一篇文章 HTML 里真正带 TOC 的那一篇（toc: false 的文章没有内联断点脚本）。
async function findPostHtmlWithToc() {
  for (const rel of await listPostHtml()) {
    const html = await readPublic(rel);
    if (/class="?contents"?/.test(html)) {
      return rel;
    }
  }
  return null;
}

async function main() {
  console.log(`smoke-public: checking ${publicDir}`);

  try {
    await stat(publicDir);
  } catch {
    failures.push(`${publicDir} does not exist (run build first)`);
    exitIfFailed();
  }

  // 基础产物
  for (const rel of [
    "index.html",
    "404.html",
    "robots.txt",
    "sitemap.xml",
    "CNAME",
  ]) {
    assert(await exists(rel), `${rel} missing under ${publicDir}`);
  }
  exitIfFailed();

  // Pages 自定义域名依赖 static/CNAME；被删时站点仍可构建，但正式域名会失效。
  const cname = (await readPublic("CNAME")).trim();
  assert(
    cname === "owovo.xyz",
    `CNAME must contain owovo.xyz (got ${JSON.stringify(cname)})`,
  );

  // robots.txt（production：Allow + Sitemap 主机）
  const robots = await readPublic("robots.txt");
  assert(
    /^\s*Allow:\s*\/\s*$/m.test(robots) &&
      !/^\s*Disallow:\s*\/\s*$/m.test(robots),
    "robots.txt must Allow: / in production builds (got whole-site Disallow or missing Allow)",
  );
  assert(
    robots.includes(`Sitemap: ${siteHost}/sitemap.xml`),
    `robots.txt Sitemap must be ${siteHost}/sitemap.xml`,
  );

  // sitemap（/archives/；不含 /post 根、/search、/categories）
  const sitemap = await readPublic("sitemap.xml");
  assert(
    sitemap.includes(`${siteHost}/`),
    `sitemap.xml must use host ${siteHost}`,
  );
  assert(
    !/\/post\/?<\/loc>/.test(sitemap),
    "sitemap.xml must not list section root /post/ (section output disabled; use /archives/)",
  );
  assert(
    sitemap.includes(`${siteHost}/archives/`),
    "sitemap.xml must include /archives/",
  );
  assert(
    !sitemap.includes(`${siteHost}/search`),
    "sitemap.xml must not list removed /search/ page",
  );
  assert(
    !sitemap.includes(`${siteHost}/categories`),
    "sitemap.xml must not list removed /categories/ taxonomy",
  );

  // /post/ 根不再生成；文章实体仍使用 /post/<dir>/。
  const postRootRel = "post/index.html";
  assert(!(await exists(postRootRel)), `${postRootRel} must not exist`);

  // 首页（无 livereload；主题色 / skip-link / SRI / 字体 preload / 搜索）
  const indexHtml = await readPublic("index.html");
  assert(
    !indexHtml.includes("livereload"),
    "index.html must not contain livereload (stop `hugo server` before build; it rewrites public/)",
  );
  assert(
    indexHtml.includes('name="theme-color"') ||
      indexHtml.includes("name=theme-color"),
    "index.html missing theme-color meta",
  );
  // Hugo --minify 可能去掉属性引号：class=skip-link href=#main
  assert(
    /class="?skip-link"?/.test(indexHtml) && /href="?#main"?/.test(indexHtml),
    "index.html missing skip link to #main",
  );
  assert(
    /integrity="sha256-/.test(indexHtml),
    "index.html missing SRI integrity on assets",
  );
  assert(
    /crossorigin="?anonymous"?/.test(indexHtml),
    "index.html assets must carry crossorigin=anonymous",
  );
  assert(
    !indexHtml.includes("localhost:"),
    "index.html must not embed localhost URLs (non-production baseURL)",
  );
  assert(
    /rel="?preload"?/.test(indexHtml) &&
      /as="?font"?/.test(indexHtml) &&
      /fonts\/noto-serif-sc-latin-/.test(indexHtml),
    "index.html missing latin font preload (run sync:fonts before build)",
  );
  const cjkPreloaded = new Set(
    [...indexHtml.matchAll(/fonts\/noto-serif-sc-(11[6789])-/g)].map(
      (match) => match[1],
    ),
  );
  assert(
    cjkPreloaded.size === 4,
    `index.html must preload all four whitelisted CJK subsets (116/117/118/119), got ${[...cjkPreloaded].sort().join("/") || "none"}`,
  );
  assert(
    /id="?search-dialog"?/.test(indexHtml) &&
      /data-search-trigger/.test(indexHtml),
    "index.html missing search dialog or menu trigger",
  );
  assert(/<h1(?:\s|>)/i.test(indexHtml), "index.html must contain an h1");
  assert(
    indexHtml.includes('.classList.add("js")'),
    "index.html must enable JS-only navigation styles before first paint",
  );
  assert(
    !/themed-badge|shields\.io|substats/.test(indexHtml),
    "index.html must not reference removed shields/themed badges",
  );
  assertJsonLdSafe(indexHtml, "index.html");

  // 首页分页必须使用当前页 URL 和页码，避免 canonical / OG 折叠回首页。
  for (let pageNumber = 2; ; pageNumber += 1) {
    const rel = `page/${pageNumber}/index.html`;
    if (!(await exists(rel))) {
      break;
    }
    const html = await readPublic(rel);
    const expectedURL = `${siteHost}/page/${pageNumber}/`;
    const canonical = getTagAttribute(
      html,
      /<link\b[^>]*\brel=(?:"canonical"|'canonical'|canonical)[^>]*>/i,
      "href",
    );
    const ogURL = getTagAttribute(
      html,
      /<meta\b[^>]*\bproperty=(?:"og:url"|'og:url'|og:url)[^>]*>/i,
      "content",
    );
    assert(canonical === expectedURL, `${rel} canonical must be ${expectedURL}`);
    assert(ogURL === expectedURL, `${rel} og:url must be ${expectedURL}`);
    assert(
      html.includes(`第 ${pageNumber} 页`),
      `${rel} title or description missing page number`,
    );
  }

  // 404（有搜索 Dialog，无 ?hl= 配置）；缺失已在基础产物清单显式失败。
  const notFound = await readPublic("404.html");
  assert(
    /id="?search-dialog"?/.test(notFound) &&
      /data-search-trigger/.test(notFound) &&
      /search-dialog\.min\./.test(notFound),
    "404.html must include search dialog, trigger, and search-dialog script",
  );
  assert(
    !/id="?search-highlight-config"?/.test(notFound),
    "404.html should not include search-highlight-config",
  );

  // 样式产物
  const cssDir = publicPath("css");
  const mainCss = await findFirstFile(cssDir, (n) => n.startsWith("main."));
  const fontsCss = await findFirstFile(
    cssDir,
    (n) => n.startsWith("fonts.") && n.endsWith(".css"),
  );
  assert(mainCss, "css/main.*.css missing");
  assert(fontsCss, "css/fonts.*.css missing");
  if (fontsCss) {
    const fonts = await readFile(fontsCss, "utf8");
    assert(
      fonts.includes("font-display"),
      "fonts CSS missing font-display (expect swap)",
    );
  }
  if (mainCss) {
    const css = await readFile(mainCss, "utf8");
    assert(
      css.includes(".js .nav{") &&
        css.includes(":root:not(.js) .header{position:static}"),
      "main CSS must keep mobile navigation visible when JavaScript is unavailable",
    );
    // 短于视口一屏的页面（标签页、想法页等）没有滚动条；不预留竖槽时，整站会
    // 在它们与长页面之间横向移动半个滚动条宽。
    assert(
      /scrollbar-gutter:\s*stable/.test(css),
      "main CSS must reserve the scrollbar gutter (html { scrollbar-gutter: stable }); without it short pages shift the whole layout sideways",
    );
    // 跨文件契约数字（改动须三处同步：SCSS token ↔ JS 回退 ↔ 此处断言）：
    // 导航断点 --max-width(846px)、TOC 悬浮/折叠断点 78em、导航过渡 $duration 0.35s。
    assert(
      /--max-width:\s*846px/.test(css) &&
        /--toc-side-breakpoint:\s*78em/.test(css) &&
        /\(min-width:\s*78em\)/.test(css),
      "main CSS contract literals drifted (--max-width: 846px / --toc-side-breakpoint: 78em / min-width: 78em)",
    );
    // $duration 的落点是过渡时长；minifier 会去掉前导 0（.35s）。
    assert(
      /(?:^|[^\d.])0?\.35s(?![\d.])/.test(css),
      "main CSS transition duration drifted (SCSS $duration must stay 0.35s and stay below the 600ms nav close fallback)",
    );
    // JS 侧：site.js（concat）持导航关闭兜底；article.js（独立模块）持 TOC 断点回退。
    const siteJs = await findFirstFile(publicPath("js"), (n) =>
      n.startsWith("site."),
    );
    const articleJs = await findFirstFile(publicPath("js"), (n) =>
      n.startsWith("article."),
    );
    assert(siteJs, "js/site.*.js missing");
    assert(articleJs, "js/article.*.js missing");
    if (siteJs) {
      const js = await readFile(siteJs, "utf8");
      // navigation.js：关闭定时器 600ms（≥ SCSS $duration 0.35s）与 --max-width 回退值。
      assert(
        js.includes(", 600)") || js.includes(",600)"),
        "site JS contract literal drifted (nav close fallback must stay 600ms, >= SCSS $duration 0.35s)",
      );
      assert(
        js.includes("846px"),
        "site JS contract literal drifted (nav --max-width fallback must stay 846px, synced with $maxWidth)",
      );
    }
    if (articleJs) {
      const js = await readFile(articleJs, "utf8");
      assert(
        js.includes("78em") && js.includes("--toc-side-breakpoint"),
        "article JS contract literals drifted (TOC breakpoint fallback 78em read from --toc-side-breakpoint)",
      );
    }
  }

  // 标签页使用中文标题和标签专属描述。
  let tagEntries = [];
  try {
    tagEntries = await readdir(publicPath("tags"), { withFileTypes: true });
  } catch (error) {
    assert(false, `tags/ directory missing: ${error.message}`);
  }
  const tagDirs = tagEntries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert(tagDirs.length > 0, "tags/ has no term pages");
  for (const tagDir of tagDirs) {
    const rel = join("tags", tagDir, "index.html");
    const html = await readPublic(rel);
    assert(/<title>标签：/.test(html), `${rel} title must start with 标签：`);
    assert(
      /<h1(?:\s[^>]*)?>标签：/.test(html),
      `${rel} must contain a Chinese tag h1`,
    );
    const tagDescription = getTagAttribute(
      html,
      /<meta\b[^>]*\bname=(?:"description"|'description'|description(?=[\s/>]))[^>]*>/i,
      "content",
    );
    assert(
      Boolean(tagDescription) &&
        tagDescription.includes("标签下的文章，共") &&
        !tagDescription.includes("分享一些日常"),
      `${rel} must use a term-specific description`,
    );
  }

  // RSS 版权必须是纯文本，不能泄露 Markdown 链接语法。
  assert(await exists("rss.xml"), "rss.xml missing (home RSS output is required)");
  const rss = await readPublic("rss.xml");
  assert(
    !/<copyright>\[[^\]]+\]\([^)]+\)<\/copyright>/.test(rss),
    "rss.xml copyright must not contain raw Markdown link syntax",
  );
  const rssLinks = [...rss.matchAll(/<item>[\s\S]*?<link>([^<]+)<\/link>/g)].map(
    (match) => match[1],
  );
  // services.rss.limit 封顶 20，但不要求文章至少 20 篇。
  const postHtmlCount = (await listPostHtml()).length;
  const expectedRssCount = Math.min(20, postHtmlCount);
  assert(
    rssLinks.length === expectedRssCount,
    `rss.xml must list the newest ${expectedRssCount} posts (min of services.rss.limit and post count), got ${rssLinks.length}`,
  );
  assert(
    rssLinks.every((link) => /\/post\/[^/]+\/$/.test(link)),
    "rss.xml items must point at post pages only",
  );

  // Pagefind
  assert(
    await exists("pagefind/pagefind.js"),
    "pagefind/pagefind.js missing (run build:search)",
  );
  assert(
    await exists("pagefind/pagefind-entry.json"),
    "pagefind/pagefind-entry.json missing",
  );

  // Pagefind 范围：每篇文章必须提供唯一正文标记，其它生成 HTML 必须整体排除。
  const htmlFiles = (await listFiles(publicDir)).filter((file) =>
    file.endsWith(".html"),
  );
  let articleHtmlCount = 0;
  let bundleOgImageCount = 0;
  for (const file of htmlFiles) {
    const rel = relative(publicDir, file).replaceAll("\\", "/");
    const html = await readFile(file, "utf8");
    const bodyMarkers = html.match(/data-pagefind-body/g) || [];
    const isRedirect = /<meta\b[^>]*http-equiv=(?:"refresh"|'refresh'|refresh)/i.test(
      html,
    );
    if (html.includes("<main") && !isRedirect) {
      assert(/<h1(?:\s|>)/i.test(html), `${rel} must contain an h1`);
    }
    assert(
      !html.includes("dateModified") &&
        !html.includes("article:modified_time"),
      `${rel} must not expose a modification date`,
    );
    assert(
      !html.includes("ZgotmplZ"),
      `${rel} contains ZgotmplZ (a content link scheme was filtered; use http/https/mailto)`,
    );
    if (isArticleHtml(rel)) {
      articleHtmlCount += 1;
      assert(
        bodyMarkers.length === 1,
        `${rel} must contain exactly one data-pagefind-body marker`,
      );
      const canonical = getTagAttribute(
        html,
        /<link\b[^>]*\brel=(?:"canonical"|'canonical'|canonical)[^>]*>/i,
        "href",
      );
      assert(
        canonical === `${siteHost}/${rel.replace(/index\.html$/, "")}`,
        `${rel} canonical must match its bundle directory`,
      );
      assertJsonLdSafe(html, rel);
      // og:image 三级兜底（页级 images / 文章 bundle 首图 / author.avatar）必须至少落一级，
      // 且落下的值必须是本博客可访问的绝对图片 URL（audit 曾出现 markdown 路径混入）。
      const ogImageUrl = getTagAttribute(
        html,
        /<meta\b[^>]*\bproperty=(?:"og:image"|'og:image'|og:image(?=[\s/>]))[^>]*>/i,
        "content",
      );
      assert(ogImageUrl, `post page missing og:image: ${rel}`);
      if (ogImageUrl) {
        assert(
          /^https?:\/\//.test(ogImageUrl),
          `og:image must be an absolute URL: ${rel} -> ${ogImageUrl}`,
        );
        assert(
          /\.(?:avif|gif|jpe?g|png|svg|webp)(?:[?#]|$)/i.test(ogImageUrl),
          `og:image must point at an image file: ${rel} -> ${ogImageUrl}`,
        );
        if (ogImageUrl.startsWith(`${siteHost}/${rel.replace(/index\.html$/, "")}`)) {
          bundleOgImageCount += 1;
        }
      }
      // 外链 render hook：每个 target=_blank 的锚都必须带 rel=noopener。
      const blankLinks = html.match(/<a\b[^>]*target="?_blank"?[^>]*>/gi) || [];
      for (const tag of blankLinks) {
        assert(
          /rel="?[^"]*noopener/i.test(tag),
          `external link with target=_blank must carry rel=noopener: ${rel} -> ${tag.slice(0, 120)}`,
        );
      }
      continue;
    }
    assert(
      bodyMarkers.length === 0,
      `${rel} must not contain data-pagefind-body (Pagefind indexes articles only)`,
    );
    if (html.includes("<body")) {
      assert(
        html.includes("data-pagefind-ignore"),
        `${rel} must contain data-pagefind-ignore`,
      );
    }
  }
  assert(articleHtmlCount > 0, "no article HTML found for Pagefind scope check");
  assert(
    bundleOgImageCount > 0,
    "at least one post with bundle images must resolve og:image to its own bundle image",
  );

  // 文章抽样（搜索 Dialog / ?hl= / 全站 RSS 发现 / TOC 断点回退）
  const postRel = await findSamplePostHtml();
  if (!postRel) {
    failures.push("no post/*/index.html found to spot-check");
  } else {
    const postHtml = await readPublic(postRel);
    assert(
      /id="?search-dialog"?/.test(postHtml),
      `post page missing search dialog: ${postRel}`,
    );
    assert(
      /id="?search-highlight-config"?/.test(postHtml),
      `post page missing search-highlight-config (hl= loader): ${postRel}`,
    );
    assert(
      /<link\b[^>]*\btype=(?:"application\/rss\+xml"|'application\/rss\+xml'|application\/rss\+xml(?=[\s/>]))[^>]*>/i.test(
        postHtml,
      ),
      `post page missing RSS alternate link: ${postRel}`,
    );
    // TOC 内联脚本自带断点回退，须与 SCSS token / article.js 同值（只查真正输出目录的文章）。
    const tocPost = await findPostHtmlWithToc();
    assert(tocPost, "no post/*/index.html with TOC found to verify the 78em template fallback");
    if (tocPost) {
      const tocHtml = await readPublic(tocPost);
      assert(
        tocHtml.includes("78em"),
        `TOC fallback breakpoint drifted from 78em: ${tocPost}`,
      );
    }
  }

  exitIfFailed();
  console.log("smoke-public: ok");
}

main().catch((err) => {
  console.error("smoke-public: error", err);
  process.exit(1);
});
