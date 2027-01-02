/**
 * 构建后对 ./public（或 SMOKE_PUBLIC_DIR / argv[2]）做冒烟断言。
 * 应在 build:site 之后运行；涉及 Pagefind 的断言需先 build:search。
 *
 * 用法：node scripts/smoke-public.mjs [publicDir]
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { load } from "cheerio";
import parseSrcset from "parse-srcset";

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

/** @param {string} tag @param {string} name */
function getExactAttribute(tag, name) {
  const match = tag.match(
    new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"),
  );
  return match ? match[1] ?? match[2] ?? match[3] : null;
}

/** @param {string} text */
function compact(text) {
  return text.replace(/\s+/gu, "");
}

function references(root, base) {
  const urls = [];
  for (const el of root.find("[href],[src],[poster],[srcset]")) {
    const { href, src, poster, srcset } = el.attribs;
    const values = [href, src, poster];
    if (srcset) values.push(...parseSrcset(srcset).map((entry) => entry.url));
    for (const value of values) {
      if (value === undefined) continue;
      if (!base) assert(/^(https?:\/\/|mailto:|tel:)/i.test(value), `RSS relative URL: ${value}`);
      urls.push(new URL(value, base).href);
    }
  }
  return urls;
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
  return /^posts\/[^/]+\/index\.html$/.test(rel);
}

/** @param {string} rel */
function isStandaloneLovePage(rel) {
  return rel === "love.html" || rel.startsWith("love/");
}

/** posts/<dir>/index.html 的相对路径，按目录名排序。 */
async function listPostHtml() {
  let entries;
  try {
    entries = await readdir(publicPath("posts"), { withFileTypes: true });
  } catch {
    return [];
  }
  const rels = [];
  for (const name of entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()) {
    const rel = join("posts", name, "index.html");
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

  // sitemap（/archives/；不含 /posts 根、/search、/categories）
  const sitemap = await readPublic("sitemap.xml");
  assert(
    sitemap.includes(`${siteHost}/`),
    `sitemap.xml must use host ${siteHost}`,
  );
  assert(
    !/\/posts\/?<\/loc>/.test(sitemap),
    "sitemap.xml must not list section root /posts/",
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

  // /posts/ 根不生成
  assert(!(await exists("posts/index.html")), "posts/index.html must not exist");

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
  assertJsonLdSafe(indexHtml, "index.html");

  // 404（含搜索弹窗与脚本）
  const notFound = await readPublic("404.html");
  assert(
    /id="?search-dialog"?/.test(notFound) &&
      /data-search-trigger/.test(notFound) &&
      /search-dialog\./.test(notFound),
    "404.html must include search dialog, trigger, and search-dialog script",
  );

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

  // RSS 断言（全文 content:encoded + XSL 美化 + 仅文章 + 清理后内容）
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
  const rssItems = [...rss.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(
    (match) => match[1],
  );
  const rssLinks = rssItems.map((item) => {
    const match = item.match(/<link>([\s\S]*?)<\/link>/);
    return match ? match[1].trim() : "";
  });
  const postRels = await listPostHtml();

  // 归档是文章顺序的权威列表；RSS 必须与最近 20 条顺序一致且唯一
  const archiveHtml = await readPublic("archives/index.html");
  const archiveLinks = [];
  for (const match of archiveHtml.matchAll(/<a\b[^>]*>/gi)) {
    const href = getExactAttribute(match[0], "href") || "";
    if (/^\/posts\/[^/]+\/$/.test(href)) {
      archiveLinks.push(`${siteHost}${href}`);
    } else if (
      href.startsWith(`${siteHost}/posts/`) &&
      /\/posts\/[^/]+\/$/.test(href)
    ) {
      archiveLinks.push(href);
    }
  }
  assert(archiveLinks.length > 0, "archives/index.html must list posts");
  const expectedRssCount = Math.min(20, archiveLinks.length);
  assert(
    rssLinks.length === expectedRssCount,
    `rss.xml must list ${expectedRssCount} posts, got ${rssLinks.length}`,
  );
  assert(
    new Set(rssLinks).size === rssLinks.length,
    "rss.xml item links must be unique",
  );
  assert(
    rssLinks.every((link, index) => link === archiveLinks[index]),
    "rss.xml item URLs must match the latest 20 archive URLs in order",
  );
  assert(
    rssLinks.every((link) => /\/posts\/[^/]+\/$/.test(link)),
    "rss.xml items must point at post pages only",
  );

  for (const [index, item] of rssItems.entries()) {
    const link = rssLinks[index];
    const rel = postRels.find((path) => new URL(path.replaceAll("\\", "/").replace(/index\.html$/, ""), `${siteHost}/`).href === link);
    assert(rel, `RSS missing post: ${link}`);
    if (!rel) continue;
    const page = load(await readPublic(rel));
    const prose = page(".article-main > .prose");
    assert(prose.length === 1, `${rel} missing prose`);
    prose.find("a.heading-anchor,.code-block-header,pre .ln,pre .lnt").remove();
    const foot = page(".article-main > .article-foot");
    const source = foot.find("p a").attr("href");
    const xml = load(item, { xml: true });
    const body = load(xml("content\\:encoded").text(), {}, false);
    assert(!body("button,.heading-anchor,.code-block-header,.copy-button,[data-pagefind-ignore],[data-lightbox-src],pre .ln,pre .lnt").length, `${link} RSS contains controls`);
    const attribution = body(".rss-source");
    if (source) {
      const author = foot.find("p").first().text().replace(/^原作者\s*·\s*/, "");
      assert(attribution.find("a").attr("href") === new URL(source, link).href && attribution.text().includes(author), `${link} RSS attribution mismatch`);
    }
    attribution.remove();
    const text = compact(prose.text());
    assert(text || prose.find("img[src],video[src],audio[src]").length, `${rel} empty article`);
    assert(compact(body.root().text()) === text, `${link} RSS full text mismatch`);
    assert(body("figure.prose-figure img").length === prose.find("figure.prose-figure img").length, `${link} RSS figures mismatch`);
    assert(JSON.stringify(references(body.root())) === JSON.stringify(references(prose, link)), `${link} RSS links or media mismatch`);
  }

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
  let lightboxTriggerCount = 0;
  let codeBlockHeaderCount = 0;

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
        canonical === new URL(rel.replace(/index\.html$/, ""), `${siteHost}/`).href,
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

      // 灯箱触发器：块图使用 a.lightbox-trigger 包 picture 或 img，不再使用 button
      assert(
        !/<button\b[^>]*\blightbox-trigger\b/i.test(html),
        `${rel} must use a.lightbox-trigger anchor instead of a button`,
      );
      const lightboxTriggers = [
        ...html.matchAll(
          /<a\b[^>]*\bclass=(?:"[^"]*\blightbox-trigger\b[^"]*"|'[^']*\blightbox-trigger\b[^']*'|lightbox-trigger(?=[\s>]))[^>]*>\s*(?:<picture\b[\s\S]*?<\/picture>|<img\b[^>]*>)/gi,
        ),
      ];
      lightboxTriggerCount += lightboxTriggers.length;

      // 代码块复制按钮仍位于 .code-block-header 内
      const codeHeaders = [
        ...html.matchAll(
          /<div\b[^>]*\bclass=(?:"[^"]*\bcode-block-header\b[^"]*"|'[^']*\bcode-block-header\b[^']*'|code-block-header(?=[\s>]))[^>]*>([\s\S]*?)<\/div>/gi,
        ),
      ];
      for (const headerMatch of codeHeaders) {
        assert(
          /copy-button/.test(headerMatch[1]),
          `${rel} code-block-header must keep the copy button`,
        );
        if (/copy-button/.test(headerMatch[1])) {
          codeBlockHeaderCount += 1;
        }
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
  assert(
    lightboxTriggerCount > 0,
    "at least one article block image must be wrapped by a.lightbox-trigger anchor",
  );
  assert(
    codeBlockHeaderCount > 0,
    "at least one article code block must keep copy button inside .code-block-header",
  );

  // 文章抽样检查
  const sampleRel = postRels[0];
  if (!sampleRel) {
    failures.push("no posts/*/index.html found to spot-check");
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
