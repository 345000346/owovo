/**
 * 浏览器端到端与 WCAG 2.2 AA 无障碍测试：对 ./public（或 E2E_PUBLIC_DIR）跑真实交互断言。
 * 前置：先 `npm run build`（site + search + smoke）。
 *
 * 用法：npm run test:e2e
 *   E2E_PUBLIC_DIR=dist 可指定其它构建目录；E2E_BASE_URL 可复用已运行的站点。
 *   E2E_BROWSER=msedge|chromium|firefox|webkit 可切换浏览器（默认本地 Edge，
 *   Linux 或 Edge 不可用时回退 Playwright Chromium；CI 使用 E2E_BROWSER=chromium）。
 *   HEADED=1 可显示浏览器窗口。
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, readdir, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const publicDir = resolve(root, process.env.E2E_PUBLIC_DIR || "public");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".xsl": "application/xslt+xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
};

/** 把 URL 路径解析为 public 下的安全文件路径（目录回退 index.html）。 */
async function resolveStatic(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const candidate = resolve(publicDir, `.${decoded}`);
  if (candidate !== publicDir && !candidate.startsWith(publicDir + sep)) {
    return null;
  }
  try {
    const info = await stat(candidate);
    if (info.isDirectory()) {
      const index = join(candidate, "index.html");
      return (await stat(index)).isFile() ? index : null;
    }
    return info.isFile() ? candidate : null;
  } catch {
    return null;
  }
}

function startServer() {
  const server = createServer(async (req, res) => {
    const file = await resolveStatic(req.url || "/");
    if (!file) {
      res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><title>Not Found</title><h1>Not Found</h1>");
      return;
    }
    const contentType = MIME[extname(file)] || "application/octet-stream";
    res.writeHead(200, { "content-type": contentType });
    res.end(await readFile(file));
  });
  return new Promise((resolveServer) => {
    server.listen(0, "127.0.0.1", () => resolveServer(server));
  });
}

/**
 * 扫描样本文章：带 TOC 的文章、带块图灯箱的文章、带行号代码块的文章。
 * 三类样本都是必需夹具，缺失时直接失败，避免相关断言被静默跳过。
 */
async function discoverSamples() {
  const dir = join(publicDir, "posts");
  const slugs = (await readdir(dir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  let tocPost = null;
  let imagePost = null;
  let codePost = null;

  for (const slug of slugs) {
    const html = await readFile(join(dir, slug, "index.html"), "utf8");
    const title = html.match(/<title>([^<|]+)\s*\|/)?.[1]?.trim();
    if (!title || title.length < 2) {
      continue;
    }
    const info = { title, url: `/posts/${encodeURIComponent(slug)}/` };
    if (!tocPost && /class=["']?toc["'\s>]/.test(html)) {
      tocPost = info;
    }
    if (
      !imagePost &&
      html.includes("data-lightbox-src") &&
      html.includes("lightbox-trigger")
    ) {
      imagePost = info;
    }
    if (
      !codePost &&
      html.includes("copy-button") &&
      /class=["']?ln["'\s>]/.test(html)
    ) {
      codePost = info;
    }
    if (tocPost && imagePost && codePost) {
      break;
    }
  }

  const missing = [];
  if (!tocPost) {
    missing.push("含目录 (.toc) 的文章");
  }
  if (!imagePost) {
    missing.push("含 img[data-lightbox-src] 与 .lightbox-trigger 的图片文章");
  }
  if (!codePost) {
    missing.push("含 .copy-button 与行号 (.ln) 的代码文章");
  }
  if (missing.length > 0) {
    throw new Error(`public/posts 下缺少 E2E 必需样本: ${missing.join("、")}`);
  }
  return { tocPost, imagePost, codePost };
}

async function launchBrowser() {
  const requested = (process.env.E2E_BROWSER || "").trim().toLowerCase();
  const options = { headless: !process.env.HEADED };
  const launch = (name) => {
    if (name === "msedge") {
      return chromium.launch({ ...options, channel: "msedge" });
    }
    if (name === "chromium") {
      return chromium.launch(options);
    }
    if (name === "firefox") {
      return firefox.launch(options);
    }
    if (name === "webkit") {
      return webkit.launch(options);
    }
    throw new Error(`不支持的 E2E_BROWSER: ${name}`);
  };

  if (requested) {
    return launch(requested);
  }
  if (process.platform === "linux") {
    return launch("chromium");
  }
  try {
    return await launch("msedge");
  } catch (error) {
    console.warn(
      `E2E: 本地 Edge 启动失败，回退 Playwright Chromium：${error.message.split("\n")[0]}`,
    );
    return launch("chromium");
  }
}

/** 统一站点内路径比较（忽略末尾斜杠）。 */
function normalizePath(pathname) {
  return pathname.replace(/\/+$/, "") || "/";
}

/** 从文章标题生成搜索候选词：先整标题，再逐步回退到更短片段。 */
function searchCandidates(title) {
  const cleaned = title
    .replace(/^[（(][^）)]*[）)]\s*/u, "")
    .replace(/\s+/g, " ")
    .trim();
  const compact = cleaned.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const candidates = [cleaned];
  for (const value of [compact, cleaned.slice(0, 6), cleaned.slice(0, 4)]) {
    if (value && !candidates.includes(value)) {
      candidates.push(value);
    }
  }
  return candidates.filter(Boolean);
}

/** 等待搜索结束或达到最少结果数，返回当前结果条数。 */
async function waitForSearchResults(page, minCount = 1) {
  await page.waitForFunction(
    (min) => {
      const dialog = document.getElementById("search-dialog");
      if (!dialog?.open) {
        return false;
      }
      const status = document.getElementById("search-status")?.textContent || "";
      if (/暂时无法搜索|加载失败/.test(status)) {
        throw new Error(`搜索「${document.getElementById("search-input").value}」失败 ${status}`);
      }
      return /没有找到|找到 \d+ 篇|共 \d+ 篇/.test(status) ||
        document.querySelectorAll("#search-results a.search-result-item").length >= min;
    },
    minCount,
    { timeout: 10000 },
  );
  return page.locator("#search-results a.search-result-item").count();
}

/** 依次尝试标题候选词，直到命中目标文章。 */
async function findTargetQuery(page, post) {
  for (const query of searchCandidates(post.title)) {
    await page.locator("#search-input").fill(query);
    await waitForSearchResults(page, 1);
    const paths = await page.locator("#search-results a.search-result-item")
      .evaluateAll((items) => items.map((item) => item.pathname));
    if (paths.map(normalizePath).includes(normalizePath(new URL(post.url, page.url()).pathname))) {
      return query;
    }
  }
  throw new Error(`搜索未命中目标文章: ${post.url}`);
}

const results = [];
async function test(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - started });
    console.log(`  ✓ ${name}`);
  } catch (error) {
    results.push({ name, ok: false, ms: Date.now() - started, error });
    console.error(`  ✗ ${name}\n    ${error.message.split("\n")[0]}`);
  }
}

async function main() {
  const remoteBase = process.env.E2E_BASE_URL;
  if (!remoteBase) {
    try {
      await stat(join(publicDir, "index.html"));
      await stat(join(publicDir, "pagefind", "pagefind.js"));
    } catch {
      console.error(`E2E: ${publicDir} 未就绪，请先运行 npm run build`);
      process.exit(1);
    }
  }

  const server = remoteBase ? null : await startServer();
  const baseInput = remoteBase || `http://127.0.0.1:${server.address().port}`;
  const baseURL = new URL(`${baseInput.replace(/\/+$/, "")}/`);
  const url = (path) => new URL(path.replace(/^\/+/, ""), baseURL).href;

  let browser;
  try {
    const samples = await discoverSamples();
    const sample = samples.tocPost;
    browser = await launchBrowser();
    console.log(`E2E: ${baseURL.href} (${sample.url})`);

    await test("首页加载、0 字体网络请求与无横向溢出", async () => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const errors = [];
      const fontRequests = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (req) => {
        if (req.resourceType() === "font" || /\.(?:woff2?|ttf|otf)(?:\?|$)/i.test(req.url())) {
          fontRequests.push(req.url());
        }
      });

      const response = await page.goto(url("/"), { waitUntil: "networkidle" });
      assert.equal(response.status(), 200);
      assert.equal(await page.locator("h1").count() > 0, true);
      assert.equal(await page.locator(".home-intro").count(), 1);
      assert.equal(await page.locator(".home-lead").count(), 1);
      assert.equal(await page.locator(".home-row").count(), 6);
      assert.equal(await page.locator(".all-posts").getAttribute("href"), "/archives/");
      assert.equal(await page.locator("html.nav-ready").count(), 1);
      assert.equal(await page.locator("html.theme-ready").count(), 1);
      assert.equal(await page.locator("html.search-ready").count(), 1);
      assert.equal(await page.locator("#search-dialog").count(), 1);
      assert.equal(await page.locator("[data-search-trigger]").count() > 0, true);
      await page.locator("[data-search-trigger]").first().waitFor({ state: "visible" });
      assert.equal(await page.locator("#theme-switcher").count(), 1);
      await page.locator("#theme-switcher").waitFor({ state: "visible" });
      assert.deepEqual(fontRequests, [], `检测到意外字体请求: ${fontRequests.join(", ")}`);
      assert.deepEqual(errors, []);

      const hasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      assert.equal(hasOverflow, false, "桌面端首页出现横向溢出");
      await page.close();
    });

    await test("新会话默认浅色，刷新、跳转和返回沿用最新主题", async () => {
      const context = await browser.newContext({ colorScheme: "dark" });
      const page = await context.newPage();
      await page.goto(url("/"));
      const scheme = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
      assert.equal(await scheme(), "light");
      for (const theme of ["dark", "light", "dark"]) {
        await page.locator("#theme-switcher").click();
        await page.waitForFunction((expected) => document.documentElement.dataset.theme === expected, theme);
        assert.equal(await scheme(), theme);
        assert.equal(await page.evaluate(() => localStorage.getItem("theme")), null);
      }
      await page.reload();
      assert.equal(await scheme(), "dark");
      await page.goto(url("/archives/"));
      assert.equal(await scheme(), "dark");
      const fresh = await context.newPage();
      await fresh.goto(url("/"));
      assert.equal(await fresh.locator("html").getAttribute("data-theme"), "light");
      await fresh.close();
      await page.locator("#theme-switcher").click();
      await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
      await page.goBack();
      assert.equal(await scheme(), "light");
      await context.close();
    });

    await test("全文搜索与键盘导航", async () => {
      const page = await browser.newPage();
      await page.goto(url("/"), { waitUntil: "networkidle" });
      await page.locator("[data-search-trigger]").first().click();
      await page.locator("#search-input").waitFor({ state: "visible" });

      // 输入标题关键词，确认结果命中目标文章
      await findTargetQuery(page, sample);
      const firstResult = page
        .locator("#search-results a.search-result-item")
        .first();
      await firstResult.waitFor({ state: "visible", timeout: 10000 });
      const href = await firstResult.getAttribute("href");
      assert.match(href || "", /\/posts\//);

      // 键盘向下切换选中项
      const firstId = await page.locator("#search-input").getAttribute("aria-activedescendant");
      assert.ok(firstId, "缺少 aria-activedescendant");
      assert.equal(
        await page.locator(`#${firstId}`).getAttribute("aria-selected"),
        "true",
      );
      await page.keyboard.press("ArrowDown");
      const nextId = await page.locator("#search-input").getAttribute("aria-activedescendant");
      assert.ok(nextId, "方向键切换后缺少 aria-activedescendant");

      await page.locator("#search-clear").click();
      assert.equal(await page.locator(".search-result-item").count(), 0);
      await page.locator(".search-dialog-close").click();
      await page.waitForFunction(() => !document.getElementById("search-dialog").open);
      await page.close();
    });

    await test("搜索多结果键盘选择与回车跳转", async () => {
      const page = await browser.newPage();
      await page.goto(url("/"), { waitUntil: "networkidle" });
      await page.locator("[data-search-trigger]").first().click();
      await page.locator("#search-input").waitFor({ state: "visible" });

      let query = "";
      let count = 0;
      for (const candidate of ["文章", "博客", "如何", "使用", "为什么", "可以"]) {
        await page.locator("#search-input").fill(candidate);
        count = await waitForSearchResults(page, 2);
        query = candidate;
        if (count >= 2) {
          break;
        }
      }
      assert.ok(
        count >= 2,
        `搜索词未能返回多条结果（最后尝试: ${query}，结果数: ${count}）`,
      );

      const items = page.locator("#search-results a.search-result-item");
      const first = items.nth(0);
      const second = items.nth(1);
      const input = page.locator("#search-input");

      await page.waitForFunction(() => {
        const el = document.getElementById("search-input");
        const id = el?.getAttribute("aria-activedescendant");
        if (!id) {
          return false;
        }
        const active = document.getElementById(id);
        return active?.getAttribute("aria-selected") === "true";
      });

      const firstId = await first.getAttribute("id");
      const secondId = await second.getAttribute("id");
      assert.ok(firstId && secondId, "搜索结果缺少可访问 id");
      assert.equal(await input.getAttribute("aria-activedescendant"), firstId);
      assert.equal(await first.getAttribute("aria-selected"), "true");
      assert.equal(await second.getAttribute("aria-selected"), "false");

      await page.keyboard.press("ArrowDown");
      assert.equal(await input.getAttribute("aria-activedescendant"), secondId);
      assert.equal(await second.getAttribute("aria-selected"), "true");
      assert.equal(await first.getAttribute("aria-selected"), "false");

      await page.keyboard.press("ArrowUp");
      assert.equal(await input.getAttribute("aria-activedescendant"), firstId);
      assert.equal(await first.getAttribute("aria-selected"), "true");

      await page.keyboard.press("ArrowDown");
      assert.equal(await input.getAttribute("aria-activedescendant"), secondId);

      const targetHref = await second.getAttribute("href");
      assert.ok(targetHref, "第二条搜索结果缺少 href");
      const targetPath = new URL(targetHref, page.url()).pathname;
      assert.match(targetPath, /\/posts\//);

      await Promise.all([
        page.waitForURL(
          (current) => normalizePath(current.pathname) === normalizePath(targetPath),
          { timeout: 10000 },
        ),
        page.keyboard.press("Enter"),
      ]);
      assert.equal(
        normalizePath(new URL(page.url()).pathname),
        normalizePath(targetPath),
      );
      await page.locator("main h1").first().waitFor({ state: "visible" });
      await page.close();
    });

    await test("Ctrl+K 快捷打开、Escape 关闭与点击背景关闭", async () => {
      const page = await browser.newPage();
      await page.goto(url("/"), { waitUntil: "networkidle" });
      await page.keyboard.press("Control+k");
      await page.waitForFunction(() => document.getElementById("search-dialog").open);
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.getElementById("search-dialog").open);

      await page.keyboard.press("Control+k");
      await page.waitForFunction(() => document.getElementById("search-dialog").open);
      await page.mouse.click(5, 5);
      await page.waitForFunction(() => !document.getElementById("search-dialog").open);
      await page.close();
    });

    await test("搜索弹窗锁住背景滚动且零宽度抖动", async () => {
      const page = await browser.newPage({ viewport: { width: 1200, height: 700 } });
      await page.goto(url(sample.url), { waitUntil: "networkidle" });
      await page.evaluate(() => {
        const top = Math.min(1200, document.documentElement.scrollHeight - window.innerHeight);
        window.scrollTo({ top, behavior: "instant" });
      });
      await page.waitForFunction(() => window.scrollY > 0);
      const scrollBefore = await page.evaluate(() => window.scrollY);
      const widthBefore = await page.evaluate(() => document.documentElement.clientWidth);

      await page.keyboard.press("Control+k");
      await page.waitForFunction(() => document.getElementById("search-dialog").open);
      assert.equal(
        await page.evaluate(() => document.documentElement.classList.contains("search-dialog-open")),
        true,
      );
      assert.equal(await page.evaluate(() => document.documentElement.clientWidth), widthBefore);

      await page.mouse.move(5, 5);
      await page.mouse.wheel(0, 600);
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => window.scrollY), scrollBefore);

      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.getElementById("search-dialog").open);
      assert.equal(await page.evaluate(() => window.scrollY), scrollBefore);
      await page.close();
    });

    await test("文章页宽屏 TOC 与页面导航", async () => {
      const page = await browser.newPage({ viewport: { width: 1360, height: 860 } });
      await page.goto(url(sample.url), { waitUntil: "networkidle" });
      assert.equal(await page.locator("main h1").count(), 1);
      const desktopTocLink = page.locator(".toc-sidebar .toc a[href^='#']").first();
      await desktopTocLink.waitFor({ state: "visible" });
      assert.match((await desktopTocLink.getAttribute("href")) || "", /^#/);

      for (const path of ["/archives/", "/tags/", "/about/", "/thoughts/"]) {
        const res = await page.goto(url(path), { waitUntil: "networkidle" });
        assert.equal(res.status(), 200);
        assert.match(await page.locator("h1").first().innerText(), /.+/);
      }
      await page.close();
    });

    await test("文章代码复制内容不含行号", async () => {
      const context = await browser.newContext({
        viewport: { width: 1360, height: 860 },
        ...(browser.browserType().name() === "chromium"
          ? { permissions: ["clipboard-read", "clipboard-write"] }
          : {}),
      });
      const page = await context.newPage();
      await page.goto(url(samples.codePost.url), { waitUntil: "networkidle" });
      assert.equal(await page.locator("table.lntable").count(), 0);

      const block = page
        .locator(".code-block")
        .filter({ has: page.locator(".copy-button") })
        .filter({ has: page.locator(".ln") })
        .first();
      await block.waitFor({ state: "attached", timeout: 10000 });
      const copyButton = block.locator(".copy-button").first();
      await copyButton.waitFor({ state: "visible", timeout: 10000 });
      assert.ok((await block.locator(".ln").count()) > 0, "代码样本应包含行号");

      const expected = await block.evaluate((el) => {
        const code = el.querySelector("pre code");
        if (!code) {
          return "";
        }
        const clone = code.cloneNode(true);
        clone.querySelectorAll(".ln, .lnt").forEach((node) => node.remove());
        return (clone.textContent || "").replace(/\n$/, "");
      });
      assert.ok(expected.trim().length > 0, "代码块正文为空");
      const native = browser.browserType().name() === "chromium";
      if (!native) {
        await page.evaluate(() => {
          Object.defineProperty(navigator, "clipboard", {
            value: { async writeText(text) { window.copiedText = text; } },
          });
        });
      }
      await copyButton.click();
      await block.locator(".copy-button", { hasText: "已复制" }).waitFor({ timeout: 5000 });
      const copied = await page.evaluate((real) => real ? navigator.clipboard.readText() : window.copiedText, native);
      assert.equal(copied.replace(/\r\n/g, "\n"), expected.replace(/\r\n/g, "\n"), "复制内容应与去除行号后的代码一致");
      await context.close();
    });

    await test("文章图片灯箱使用链接触发并保留 data-lightbox-src", async () => {
      const page = await browser.newPage({ viewport: { width: 1360, height: 860 } });
      await page.goto(url(samples.imagePost.url), { waitUntil: "networkidle" });

      const triggers = page.locator(".prose .lightbox-trigger");
      assert.ok((await triggers.count()) > 0, "图片文章缺少 .lightbox-trigger");
      const allLinks = await triggers.evaluateAll((els) =>
        els.every((el) => el.tagName === "A" && Boolean(el.getAttribute("href"))),
      );
      assert.equal(allLinks, true, ".lightbox-trigger 应全部为带 href 的链接");

      const trigger = triggers.first();
      const img = trigger.locator("img[data-lightbox-src]").first();
      await img.waitFor({ state: "attached", timeout: 10000 });
      const lightboxSrc = await img.getAttribute("data-lightbox-src");
      const triggerHref = await trigger.getAttribute("href");
      assert.ok(lightboxSrc && triggerHref, "灯箱链接缺少 href 或图片缺少 data-lightbox-src");
      assert.equal(triggerHref, lightboxSrc, "灯箱链接 href 应与 data-lightbox-src 一致");

      await img.scrollIntoViewIfNeeded();
      await img.waitFor({ state: "visible" });
      const beforePath = normalizePath(new URL(page.url()).pathname);
      await trigger.click();
      await page.waitForFunction(() => document.getElementById("image-lightbox")?.open === true);
      assert.equal(
        normalizePath(new URL(page.url()).pathname),
        beforePath,
        "灯箱点击不应跳转到图片地址",
      );
      const shownSrc = await page.locator("#lightbox-img").getAttribute("src");
      assert.equal(
        new URL(shownSrc, page.url()).pathname,
        new URL(lightboxSrc, page.url()).pathname,
        "灯箱展示的图片应与 data-lightbox-src 一致",
      );
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.getElementById("image-lightbox").open);
      await page.close();
    });

    await test("阅读进度与回到顶部", async () => {
      const page = await browser.newPage({ viewport: { width: 1200, height: 700 } });
      await page.goto(url(sample.url), { waitUntil: "networkidle" });
      assert.equal(await page.locator("#reading-progress").count(), 1);
      assert.equal(await page.locator("#back-to-top").count(), 1);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForFunction(() => {
        const el = document.getElementById("reading-progress");
        return el instanceof HTMLProgressElement && el.value > 0;
      });
      await page.waitForFunction(() =>
        document.getElementById("back-to-top").classList.contains("show"),
      );
      await page.close();
    });

    await test("移动端原生 Dialog 抽屉导航开合与长菜单滚动", async () => {
      const page = await browser.newPage({
        viewport: { width: 390, height: 600 },
      });
      await page.goto(url("/"), { waitUntil: "networkidle" });
      const hasMobileOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      assert.equal(hasMobileOverflow, false, "移动端首页出现横向溢出");

      await page.evaluate(() => {
        const menu = document.querySelector(".mobile-menu");
        for (let index = 0; index < 40; index += 1) {
          const item = document.createElement("li");
          item.className = "menu-item";
          item.innerHTML = `<a class="menu-link" href="#">额外菜单 ${index}</a>`;
          menu.append(item);
        }
      });

      const toggle = page.locator(".nav-toggle");
      await toggle.click();
      await page.waitForFunction(() => document.getElementById("mobile-nav-dialog").open);
      assert.equal(await toggle.getAttribute("aria-expanded"), "true");

      const canScroll = await page.evaluate(() => {
        const body = document.querySelector(".mobile-nav-body");
        body.scrollTop = 200;
        return body.scrollTop > 0;
      });
      assert.equal(canScroll, true);

      await page.keyboard.press("Escape");
      await page.waitForFunction(
        () =>
          !document.getElementById("mobile-nav-dialog").open &&
          document.querySelector(".nav-toggle")?.getAttribute("aria-expanded") === "false",
      );
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      await page.close();
    });

    await test("窄屏阻止 site.*.js 时保留普通导航并可进入归档", async () => {
      const page = await browser.newPage({
        viewport: { width: 390, height: 600 },
      });
      const blocked = [];
      await page.route(/\/js\/site(?:\.[^/]+)?\.js(?:\?|$)/, (route) => {
        if (route.request().resourceType() === "script") {
          blocked.push(route.request().url());
          return route.abort();
        }
        return route.continue();
      });

      const response = await page.goto(url("/"), { waitUntil: "networkidle" });
      assert.equal(response.status(), 200);
      assert.ok(blocked.length > 0, "未拦截到 site.*.js 请求");
      assert.equal(
        await page.locator("html.nav-ready").count(),
        0,
        "site 模块未加载时不应标记 nav-ready",
      );
      assert.equal(
        await page.locator(".nav-toggle").isVisible(),
        false,
        "导航未就绪时不应显示抽屉按钮",
      );

      const archivesLink = page.locator(".site-nav a.menu-link[href='/archives/']").first();
      await archivesLink.waitFor({ state: "visible" });
      await Promise.all([
        page.waitForURL((current) => normalizePath(current.pathname) === "/archives"),
        archivesLink.click(),
      ]);
      assert.equal(await page.locator("main h1").first().isVisible(), true);
      assert.ok((await page.locator(".list-item").count()) > 0, "归档页缺少文章条目");
      assert.equal(
        await page.locator(".site-nav .menu-link").first().isVisible(),
        true,
        "无 site 模块时归档页仍应保留普通导航",
      );
      await page.close();
    });

    await test("无 JS 优雅降级：窄屏导航进入归档与正文、图、代码可读", async () => {
      const context = await browser.newContext({
        javaScriptEnabled: false,
        viewport: { width: 390, height: 844 },
      });
      const page = await context.newPage();
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      assert.equal(await page.locator(".site-nav .menu-link").first().isVisible(), true);
      assert.equal(await page.locator(".nav-toggle").isVisible(), false, "无 JS 时不应显示抽屉按钮");
      const archivesLink = page.locator(".site-nav a.menu-link[href='/archives/']").first();
      await Promise.all([
        page.waitForURL((current) => normalizePath(current.pathname) === "/archives"),
        archivesLink.click(),
      ]);
      assert.equal(await page.locator("main h1").first().isVisible(), true);
      assert.ok((await page.locator(".list-item").count()) > 0, "无 JS 归档页缺少文章条目");

      await page.goto(url(sample.url), { waitUntil: "domcontentloaded" });
      assert.equal(await page.locator(".prose").isVisible(), true);

      await page.goto(url(samples.codePost.url), { waitUntil: "domcontentloaded" });
      const codeText = await page.locator(".code-block pre code").first().innerText();
      assert.ok(codeText.trim().length > 0, "无 JS 代码正文不可读");
      assert.equal(
        await page.locator(".copy-button").first().isVisible(),
        false,
        "无 JS 时复制按钮不应显示",
      );

      await page.goto(url(samples.imagePost.url), { waitUntil: "domcontentloaded" });
      const imageLink = page.locator(".prose .lightbox-trigger").first();
      const image = page.locator(".prose img[data-lightbox-src]").first();
      assert.equal(await image.isVisible(), true, "无 JS 时文章图片不可见");
      assert.equal(await imageLink.evaluate((el) => el.tagName), "A");
      const imageHref = await imageLink.getAttribute("href");
      assert.ok(imageHref && imageHref.trim(), "无 JS 时图片链接缺少大图地址");
      assert.equal(await page.locator("#image-lightbox").isVisible(), false, "无 JS 时不应显示灯箱");
      await context.close();
    });

    await test("WCAG 2.2 AA 自动无障碍扫描（明/暗双模式关键页面）", async () => {
      const paths = ["/", sample.url, "/archives/", "/tags/", "/about/"];
      for (const theme of ["light", "dark"]) {
        const context = await browser.newContext({
          viewport: { width: 1280, height: 860 },
          colorScheme: theme,
        });
        const page = await context.newPage();
        for (const path of paths) {
          await page.goto(url(path), { waitUntil: "networkidle" });
          if (await page.locator("html").getAttribute("data-theme") !== theme) {
            await page.locator("#theme-switcher").click();
            await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
          }
          await page.evaluate(async () => {
            await new Promise(requestAnimationFrame);
            const animations = document.getAnimations().filter((animation) =>
              Number.isFinite(animation.effect.getComputedTiming().endTime),
            );
            await Promise.allSettled(animations.map((animation) => animation.finished));
          });
          const scan = await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
            .analyze();
          if (scan.violations.length > 0) {
            const summary = scan.violations
              .map(
                (v) =>
                  `[${v.id}] ${v.help} (${v.nodes.length} nodes: ${v.nodes[0]?.target?.join(" ")})`,
              )
              .join("; ");
            assert.fail(`Axe WCAG 违规 (${theme} ${path}): ${summary}`);
          }
        }
        await context.close();
      }
    });
  } finally {
    await browser?.close();
    server?.close();
  }

  const failed = results.filter((result) => !result.ok);
  console.log(`\nE2E: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    console.error("E2E: FAILED");
    for (const result of failed) {
      console.error(`  ✗ ${result.name}: ${result.error.message}`);
    }
    process.exit(1);
  }
  console.log("E2E: ok");
}

main().catch((error) => {
  console.error("E2E: error", error);
  process.exit(1);
});
