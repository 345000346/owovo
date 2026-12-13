/**
 * 浏览器端到端与 WCAG 2.2 AA 无障碍测试：对 ./public（或 E2E_PUBLIC_DIR）跑真实交互断言。
 * 前置：先 `npm run build`（site + search + smoke）。
 *
 * 用法：node e2e/e2e.mjs
 *   E2E_PUBLIC_DIR=dist 可指定其它构建目录；E2E_BASE_URL 可复用已运行的站点。
 *   E2E_BROWSER=msedge|chromium|firefox|webkit 可切换浏览器（默认 msedge）。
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

/** 扫描样本文章：带 TOC 的文章 + 带图片灯箱的文章 + 带代码块的文章。 */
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
    const info = { slug, title, url: `/posts/${slug}/` };
    if (!tocPost && /class="?toc"?/.test(html)) {
      tocPost = info;
    }
    if (!imagePost && html.includes("data-lightbox-src")) {
      imagePost = info;
    }
    if (!codePost && html.includes("copy-button")) {
      codePost = info;
    }
    if (tocPost && imagePost && codePost) {
      break;
    }
  }
  if (!tocPost) {
    throw new Error("public/posts 下没有带 TOC 且可用于搜索测试的文章");
  }
  return { tocPost, imagePost, codePost };
}

async function launchBrowser() {
  const name = (process.env.E2E_BROWSER || "msedge").toLowerCase();
  const options = { headless: !process.env.HEADED };
  if (name === "msedge") {
    options.channel = "msedge";
    return chromium.launch(options);
  }
  const type =
    name === "firefox" ? firefox : name === "webkit" ? webkit : chromium;
  return type.launch(options);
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
      assert.equal(await page.locator("html.js").count(), 1);
      assert.equal(await page.locator("#search-dialog").count(), 1);
      assert.equal(await page.locator("[data-search-trigger]").count() > 0, true);
      assert.equal(await page.locator("#theme-switcher").count(), 1);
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
      // 输入标题关键词
      await page.locator("#search-input").fill(sample.title.slice(0, 4));
      const firstResult = page
        .locator('#search-results a.search-result-item')
        .first();
      await firstResult.waitFor({ state: "visible", timeout: 10000 });
      const href = await firstResult.getAttribute("href");
      assert.match(href || "", /\/posts\//);

      // 键盘向下切换选中项
      const firstId = await page.locator("#search-input").getAttribute("aria-activedescendant");
      assert.ok(firstId, "缺少 aria-activedescendant");
      await page.keyboard.press("ArrowDown");

      await page.locator("#search-clear").click();
      assert.equal(await page.locator(".search-result-item").count(), 0);
      await page.locator(".search-dialog-close").click();
      await page.waitForFunction(() => !document.getElementById("search-dialog").open);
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

    await test("文章页宽屏 TOC、代码复制、图片灯箱与页面导航", async () => {
      const page = await browser.newPage({ viewport: { width: 1360, height: 860 } });
      await page.goto(url(sample.url), { waitUntil: "networkidle" });
      assert.equal(await page.locator("main h1").count(), 1);
      const desktopTocLink = page.locator(".toc-sidebar .toc a[href^='#']").first();
      await desktopTocLink.waitFor({ state: "visible" });
      assert.match((await desktopTocLink.getAttribute("href")) || "", /^#/);

      if (samples.codePost) {
        await page.goto(url(samples.codePost.url), { waitUntil: "networkidle" });
        assert.equal(await page.locator(".code-block .copy-button").count() > 0, true);
        assert.equal(await page.locator("table.lntable").count(), 0);
      }

      if (samples.imagePost) {
        await page.goto(url(samples.imagePost.url), { waitUntil: "networkidle" });
        const img = page.locator(".prose img[data-lightbox-src]").first();
        await img.scrollIntoViewIfNeeded();
        await img.click();
        await page.waitForFunction(() => document.getElementById("image-lightbox").open);
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => !document.getElementById("image-lightbox").open);
      }

      for (const path of ["/archives/", "/tags/", "/about/", "/thoughts/"]) {
        const res = await page.goto(url(path), { waitUntil: "networkidle" });
        assert.equal(res.status(), 200);
        assert.match(await page.locator("h1").first().innerText(), /.+/);
      }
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
        isMobile: true,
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

    await test("无 JS 优雅降级：导航与文章正文完整可读", async () => {
      const context = await browser.newContext({
        javaScriptEnabled: false,
        viewport: { width: 390, height: 844 },
      });
      const page = await context.newPage();
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      assert.equal(await page.locator(".site-nav .menu-link").first().isVisible(), true);
      await page.goto(url(sample.url), { waitUntil: "domcontentloaded" });
      assert.equal(await page.locator(".prose").isVisible(), true);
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
