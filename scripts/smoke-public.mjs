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
        `${label} JSON-LD must parse to a non-null object`,
      );
      assert(
        Array.isArray(parsed["@graph"]) && parsed["@graph"].length > 0,
        `${label} JSON-LD must use @graph`,
      );
      assert(
        !parsed["@graph"].some((node) => node?.["@type"] === "Organization"),
        `${label} JSON-LD personal blog must use Person publisher, not Organization`,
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

/** @param {string} rel */
function isStandaloneLovePage(rel) {
  return rel === "love.html" || rel.startsWith("love/");
}

/** post/<dir>/index.html 的相对路径，按目录名排序。 */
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
    "rss.xml",
    "rss.xsl",
    "CNAME",
  ]) {
    assert(await exists(rel), `${rel} missing under ${publicDir}`);
  }
  exitIfFailed();

  // 自定义域名
  const cname = (await readPublic("CNAME")).trim();
  assert(
    cname === "owovo.xyz",
    `CNAME must contain owovo.xyz (got ${JSON.stringify(cname)})`,
  );

  // 0 字体负载断言
  assert(
    !(await exists("fonts")),
    "public/fonts/ must not exist under zero-webfont policy",
  );
  const fontsCss = await findFirstFile(
    publicPath("css"),
    (n) => n.startsWith("fonts.") && n.endsWith(".css"),
  );
  assert(!fontsCss, "css/fonts.*.css must not exist under zero-webfont policy");

  // robots.txt（production：Allow + Sitemap 主机）
  const robots = await readPublic("robots.txt");
  assert(
    /^\s*Allow:\s*\/\s*$/m.test(robots) &&
      !/^\s*Disallow:\s*\/\s*$/m.test(robots),
    "robots.txt must Allow: / in production builds",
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
    "sitemap.xml must not list section root /post/",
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

  // /post/ 根不生成
  assert(!(await exists("post/index.html")), "post/index.html must not exist");

  // 首页断言
  const indexHtml = await readPublic("index.html");
  assert(
    !indexHtml.includes("livereload"),
    "index.html must not contain livereload (stop `hugo server` before build)",
  );
  assert(
    /name="?theme-color"?/.test(indexHtml),
    "index.html missing theme-color meta",
  );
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
    "index.html must not embed localhost URLs",
  );
  assert(
    !/as="?font"?/i.test(indexHtml),
    "index.html must not preload web fonts under zero-webfont policy",
  );
  assert(
    /id="?search-dialog"?/.test(indexHtml) &&
      /data-search-trigger/.test(indexHtml),
    "index.html missing search dialog or trigger",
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

  // 首页分页 canonical / og:url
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

  // 404（含搜索弹窗与脚本）
  const notFound = await readPublic("404.html");
  assert(
    /id="?search-dialog"?/.test(notFound) &&
      /data-search-trigger/.test(notFound) &&
      /search-dialog\./.test(notFound),
    "404.html must include search dialog, trigger, and search-dialog script",
  );

  // 原生 CSS 产物断言
  const cssDir = publicPath("css");
  const mainCss = await findFirstFile(
    cssDir,
    (n) => n.startsWith("main.") && n.endsWith(".css"),
  );
  assert(mainCss, "css/main.*.css missing");
  if (mainCss) {
    const css = await readFile(mainCss, "utf8");
    assert(css.includes("@layer"), "main CSS must use native @layer");
    assert(
      css.includes("light-dark("),
      "main CSS must use light-dark() design tokens",
    );
    assert(
      /scrollbar-gutter:\s*stable/.test(css),
      "main CSS must reserve scrollbar gutter (scrollbar-gutter: stable)",
    );
    assert(
      css.includes(":root:not(.js)") && css.includes(".js .site-nav"),
      "main CSS must preserve no-JS navigation fallback",
    );
  }

  // js.Build 产物断言
  const jsDir = publicPath("js");
  for (const prefix of ["site.", "search-dialog.", "article."]) {
    const found = await findFirstFile(
      jsDir,
      (n) => n.startsWith(prefix) && n.endsWith(".js"),
    );
    assert(found, `js/${prefix}*.js missing`);
  }

  // 标签页断言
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

  // RSS 断言（全文 content:encoded + XSL 美化 + 仅文章）
  const rss = await readPublic("rss.xml");
  assert(
    rss.includes('xml-stylesheet type="text/xsl" href="/rss.xsl"'),
    "rss.xml must link /rss.xsl stylesheet",
  );
  assert(
    rss.includes("<content:encoded>"),
    "rss.xml must include <content:encoded> full content",
  );
  assert(
    !/<copyright>\[[^\]]+\]\([^)]+\)<\/copyright>/.test(rss),
    "rss.xml copyright must not contain raw Markdown link syntax",
  );
  const rssLinks = [...rss.matchAll(/<item>[\s\S]*?<link>([^<]+)<\/link>/g)].map(
    (match) => match[1],
  );
  const postRels = await listPostHtml();
  const expectedRssCount = Math.min(20, postRels.length);
  assert(
    rssLinks.length === expectedRssCount,
    `rss.xml must list ${expectedRssCount} posts, got ${rssLinks.length}`,
  );
  assert(
    rssLinks.every((link) => /\/post\/[^/]+\/$/.test(link)),
    "rss.xml items must point at post pages only",
  );

  // Pagefind Core API
  assert(
    await exists("pagefind/pagefind.js"),
    "pagefind/pagefind.js missing (run build:search)",
  );
  assert(
    await exists("pagefind/pagefind-entry.json"),
    "pagefind/pagefind-entry.json missing",
  );

  // 全站 HTML 扫描：Pagefind 范围、CSP 卫生、SEO、AVIF/WebP、外链与红线
  const htmlFiles = (await listFiles(publicDir)).filter((file) =>
    file.endsWith(".html"),
  );
  let articleHtmlCount = 0;
  let bundleOgImageCount = 0;
  let avifPostCount = 0;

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
      `${rel} contains ZgotmplZ (a content link scheme was filtered)`,
    );

    if (!isStandaloneLovePage(rel)) {
      assert(
        !/\son(?:load|click|error)=/i.test(html),
        `${rel} must not contain inline event handlers (strict CSP hygiene)`,
      );
    }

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

      const ogImageUrl = getTagAttribute(
        html,
        /<meta\b[^>]*\bproperty=(?:"og:image"|'og:image'|og:image(?=[\s/>]))[^>]*>/i,
        "content",
      );
      const ogImageWidth = getTagAttribute(
        html,
        /<meta\b[^>]*\bproperty=(?:"og:image:width"|'og:image:width'|og:image:width(?=[\s/>]))[^>]*>/i,
        "content",
      );
      const ogImageHeight = getTagAttribute(
        html,
        /<meta\b[^>]*\bproperty=(?:"og:image:height"|'og:image:height'|og:image:height(?=[\s/>]))[^>]*>/i,
        "content",
      );
      assert(ogImageUrl, `post page missing og:image: ${rel}`);
      if (ogImageUrl) {
        assert(
          /^https?:\/\//.test(ogImageUrl),
          `og:image must be an absolute URL: ${rel} -> ${ogImageUrl}`,
        );
        assert(
          /\.(?:jpe?g|png)(?:[?#]|$)/i.test(ogImageUrl),
          `og:image must use social-crawler-compatible JPG/PNG: ${rel} -> ${ogImageUrl}`,
        );
        assert(
          Boolean(ogImageWidth) && Boolean(ogImageHeight),
          `og:image must include width and height metadata: ${rel}`,
        );
        if (ogImageUrl.startsWith(`${siteHost}/${rel.replace(/index\.html$/, "")}`)) {
          bundleOgImageCount += 1;
        }
      }

      if (
        /type="?image\/avif"?/i.test(html) &&
        /type="?image\/webp"?/i.test(html)
      ) {
        avifPostCount += 1;
      }

      // 外链 render hook：target=_blank 必带 rel=noopener 且不得指向本站域名
      const blankLinks = html.match(/<a\b[^>]*target="?_blank"?[^>]*>/gi) || [];
      for (const tag of blankLinks) {
        assert(
          /rel="?[^"]*noopener/i.test(tag),
          `external link with target=_blank must carry rel=noopener: ${rel} -> ${tag.slice(0, 120)}`,
        );
        const href = getAttribute(tag, "href") || "";
        assert(
          !href.startsWith(siteHost),
          `same-origin link must not open in _blank: ${rel} -> ${href}`,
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
  assert(
    avifPostCount > 0,
    "at least one post with bundle images must output both AVIF and WebP sources",
  );

  // 文章抽样检查
  const sampleRel = postRels[0];
  if (!sampleRel) {
    failures.push("no post/*/index.html found to spot-check");
  } else {
    const postHtml = await readPublic(sampleRel);
    assert(
      /id="?search-dialog"?/.test(postHtml),
      `post page missing search dialog: ${sampleRel}`,
    );
    assert(
      /<link\b[^>]*\btype=(?:"application\/rss\+xml"|'application\/rss\+xml'|application\/rss\+xml(?=[\s/>]))[^>]*>/i.test(
        postHtml,
      ),
      `post page missing RSS alternate link: ${sampleRel}`,
    );
    assert(
      !/<table\b[^>]*class="?lntable"?/i.test(postHtml),
      `post page must not use legacy table-based code line numbers: ${sampleRel}`,
    );
  }

  exitIfFailed();
  console.log("smoke-public: ok");
}

main().catch((err) => {
  console.error("smoke-public: error", err);
  process.exit(1);
});
