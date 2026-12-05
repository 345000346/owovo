/**
 * 从 Fontsource 包同步自托管字体。
 *
 * 策略（不做全站码点扫描）：
 * - 拷贝 Noto Serif SC variable 的 index.css 中全部 @font-face（latin + 全部 CJK 分片）
 * - 始终附带 Source Code Pro latin 400/700 normal+italic
 * - preload：latin + 固定 CJK 白名单（包内缺失则跳过）
 *
 * 产出：
 * - static/fonts/*.woff2
 * - assets/css/fonts.css
 * - data/font_preload.json
 * - .fonts-manifest.json（仅记录输入 key；生成物与字体体积直接校验）
 *
 * 用法：node scripts/sync-fonts.mjs [--force] [--stats]
 * 环境变量：SYNC_FONTS_STATS=1 等价于 --stats
 */
import {
  cp,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const notoSource = resolve(
  root,
  "node_modules/@fontsource-variable/noto-serif-sc",
);
const sourceCodeSource = resolve(
  root,
  "node_modules/@fontsource/source-code-pro/files",
);
const notoFilesDirectory = resolve(notoSource, "files");
const fontDirectory = resolve(root, "static/fonts");
const cssDirectory = resolve(root, "assets/css");
const preloadDataPath = resolve(root, "data/font_preload.json");
const manifestPath = resolve(root, ".fonts-manifest.json");

const FACE_BLOCK = /(?:\/\*[\s\S]*?\*\/\s*)?@font-face\s*\{[^}]*\}/g;
const LATIN_FILE = /-latin-wght-normal\.woff2$/;
const CJK_FILE = /^noto-serif-sc-\d+-wght-normal\.woff2$/;
const IO_CONCURRENCY = 16;
// 关键路径 CJK 分片（无内容扫描）。119 为首页 LCP 主力切片，117/118/116 覆盖
// 首屏导航与标题用字（缺 116 时标题局部字形晚到）；仅在 Fontsource 改名子集时更新。
const PRELOAD_CJK_FILES = [
  "noto-serif-sc-119-wght-normal.woff2",
  "noto-serif-sc-118-wght-normal.woff2",
  "noto-serif-sc-117-wght-normal.woff2",
  "noto-serif-sc-116-wght-normal.woff2",
];
const PRELOAD_TOTAL_MAX = 5; // latin + 至多 4 个 CJK

// Source Code Pro 固定附带 latin 400/700 normal+italic。
const SOURCE_CODE_FILES = [
  "source-code-pro-latin-400-normal.woff2",
  "source-code-pro-latin-400-italic.woff2",
  "source-code-pro-latin-700-normal.woff2",
  "source-code-pro-latin-700-italic.woff2",
];

const wantStats =
  process.argv.includes("--stats") || process.env.SYNC_FONTS_STATS === "1";
const wantForce = process.argv.includes("--force");

/** @param {string} text @returns {string} sha256 hex 摘要 */
function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * 已安装字体包版本（node_modules 与 lockfile 精确锁定一致）。
 * @returns {Promise<string>}
 */
async function readPackageVersions() {
  const notoPkg = JSON.parse(
    await readFile(resolve(notoSource, "package.json"), "utf8"),
  );
  const sourceCodePkg = JSON.parse(
    await readFile(resolve(sourceCodeSource, "..", "package.json"), "utf8"),
  );
  return `${notoPkg.version ?? ""}|${sourceCodePkg.version ?? ""}`;
}

/**
 * 有限并发执行异步映射，避免大量文件串行 I/O 或同时打开过多句柄。
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<R>} worker
 * @returns {Promise<R[]>}
 */
async function mapConcurrent(items, limit, worker) {
  /** @type {R[]} */
  const results = new Array(items.length);
  let nextIndex = 0;
  async function run() {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await worker(items[current]);
    }
  }
  const count = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: count }, () => run()));
  return results;
}

/**
 * 以 Fontsource CSS 为真源：取出全部 @font-face，收集 woff2 基名。
 * @param {string} vendorCss
 */
function collectNotoFaces(vendorCss) {
  /** @type {{ block: string, file: string, isLatin: boolean, isCjk: boolean }[]} */
  const faces = [];

  for (const match of vendorCss.matchAll(FACE_BLOCK)) {
    const block = match[0];
    const fileMatch = block.match(/url\(\.\/files\/([^)\s]+\.woff2)\)/);
    if (!fileMatch) {
      continue;
    }
    const file = fileMatch[1];
    faces.push({
      block,
      file,
      isLatin: LATIN_FILE.test(file),
      isCjk: CJK_FILE.test(file),
    });
  }

  if (faces.length === 0) {
    throw new Error("sync-fonts: Noto index.css 中未找到 @font-face");
  }

  return faces;
}

/** @param {string[]} blocks 族名与 url 改写到本站 /fonts/ */
function rewriteNotoCss(blocks) {
  return blocks
    .join("\n\n")
    .replaceAll("'Noto Serif SC Variable'", '"Noto Serif SC"')
    .replaceAll("url(./files/", 'url("/fonts/')
    .replaceAll(".woff2) format", '.woff2") format');
}

/** @returns {string} Source Code Pro 的 @font-face CSS（latin 400/700 normal+italic） */
function buildSourceCodeCss() {
  return SOURCE_CODE_FILES
    .map((file) => {
      const parts = file.match(/-(400|700)-(normal|italic)\.woff2$/);
      if (!parts) {
        throw new Error(`sync-fonts: 无法解析 Source Code Pro 文件名 ${file}`);
      }
      const [, weight, style] = parts;
      return `@font-face {
  font-family: "Source Code Pro";
  font-style: ${style};
  font-weight: ${weight};
  font-display: swap;
  src: url("/fonts/${file}") format("woff2");
}`;
    })
    .join("\n\n");
}

/**
 * 关键路径 preload 文件：latin + 固定 CJK 白名单（其余 CJK 靠 unicode-range 按需）。
 * @param {{ file: string, isLatin: boolean }[]} faces
 * @returns {string[]}
 */
function computePreloadFiles(faces) {
  const faceFiles = new Set(faces.map((f) => f.file));
  const latinFiles = faces.filter((f) => f.isLatin).map((f) => f.file);
  if (latinFiles.length === 0) {
    throw new Error("sync-fonts: Noto index.css 缺少 latin 子集");
  }
  const preloadCjk = PRELOAD_CJK_FILES.filter((name) => faceFiles.has(name));
  return [...latinFiles, ...preloadCjk].slice(0, PRELOAD_TOTAL_MAX);
}

/**
 * 路径是否存在（文件或目录）。
 * @param {string} path
 * @returns {Promise<boolean>}
 */
async function pathExists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * 拷贝全部 woff2 到暂存目录；全部成功后由调用方原子替换正式目录。
 * @param {string} stagingDirectory
 * @param {{ block: string, file: string, isLatin: boolean }[]} faces
 * @returns {Promise<{ fileSizes: Map<string, number>, copiedBytes: number }>}
 */
async function stageFonts(stagingDirectory, faces) {
  await rm(stagingDirectory, { force: true, recursive: true });
  await mkdir(stagingDirectory, { recursive: true });

  const entries = [
    ...faces.map(({ file: name }) => ({
      name,
      source: resolve(notoFilesDirectory, name),
    })),
    ...SOURCE_CODE_FILES.map((name) => ({
      name,
      source: resolve(sourceCodeSource, name),
    })),
  ];

  const copied = await mapConcurrent(entries, IO_CONCURRENCY, async (entry) => {
    const [, info] = await Promise.all([
      cp(entry.source, resolve(stagingDirectory, entry.name)),
      stat(entry.source),
    ]);
    return { name: entry.name, size: info.size };
  });

  /** @type {Map<string, number>} */
  const fileSizes = new Map();
  let copiedBytes = 0;
  for (const { name, size } of copied) {
    fileSizes.set(name, size);
    copiedBytes += size;
  }

  return { fileSizes, copiedBytes };
}

/** @returns {Promise<{ key?: string } | null>} */
async function loadManifest() {
  try {
    return JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    return null;
  }
}

/**
 * 现有产物与期望输入的一致性校验：manifest key、fonts.css / preload JSON
 * 文本一致、每个字体文件存在且体积与源文件一致。通过时返回落盘字体体积。
 * @param {{ key?: string } | null} manifest
 * @param {{ key: string, css: string, preload: string, files: { name: string, source: string }[] }} expected
 * @returns {Promise<Map<string, number> | null>}
 */
async function matchManifest(manifest, expected) {
  if (!manifest || manifest.key !== expected.key) {
    return null;
  }

  let fontsCss;
  try {
    fontsCss = await readFile(resolve(cssDirectory, "fonts.css"), "utf8");
  } catch {
    return null;
  }
  if (fontsCss !== expected.css) {
    return null;
  }

  let preloadData;
  try {
    preloadData = await readFile(preloadDataPath, "utf8");
  } catch {
    return null;
  }
  if (preloadData !== expected.preload) {
    return null;
  }

  let diskEntries;
  try {
    diskEntries = await readdir(fontDirectory);
  } catch {
    return null;
  }
  if (diskEntries.length !== expected.files.length) {
    return null;
  }

  const checked = await mapConcurrent(
    expected.files,
    IO_CONCURRENCY,
    async (entry) => {
      try {
        const [actual, source] = await Promise.all([
          stat(resolve(fontDirectory, entry.name)),
          stat(entry.source),
        ]);
        if (!actual.isFile() || actual.size !== source.size) {
          return null;
        }
        return { name: entry.name, size: actual.size };
      } catch {
        return null;
      }
    },
  );

  /** @type {Map<string, number>} */
  const fontSizes = new Map();
  for (const item of checked) {
    if (!item) {
      return null;
    }
    fontSizes.set(item.name, item.size);
  }

  return fontSizes;
}

/**
 * 打印 Noto CJK 分片体积统计（跳过与重拷两条路径共用）。
 * @param {number} fileCount
 * @param {{ name: string, size: number }[]} cjkFiles
 */
function printStats(fileCount, cjkFiles) {
  console.log("sync-fonts stats:");
  console.log(`  files in static/fonts: ${fileCount}`);
  console.log("  Noto by size (desc, top 8 CJK):");
  const sorted = cjkFiles.slice().sort((a, b) => b.size - a.size);
  for (const row of sorted.slice(0, 8)) {
    console.log(`    ${(row.size / 1024).toFixed(0)}KB ${row.name}`);
  }
}

async function main() {
  const vendorCss = await readFile(resolve(notoSource, "index.css"), "utf8");
  const faces = collectNotoFaces(vendorCss);
  const preloadFiles = computePreloadFiles(faces);
  const expectedCss = `${rewriteNotoCss(faces.map((f) => f.block))}\n\n${buildSourceCodeCss()}\n`;
  const expectedPreload = `${JSON.stringify({ files: preloadFiles }, null, 2)}\n`;
  const key = `${await readPackageVersions()}|${sha256(vendorCss)}`;

  /** @type {{ key: string, css: string, preload: string, files: { name: string, source: string }[] }} */
  const expected = {
    key,
    css: expectedCss,
    preload: expectedPreload,
    files: [
      ...faces.map((f) => ({
        name: f.file,
        source: resolve(notoFilesDirectory, f.file),
      })),
      ...SOURCE_CODE_FILES.map((name) => ({
        name,
        source: resolve(sourceCodeSource, name),
      })),
    ],
  };

  // 增量跳过：manifest 缺失/被删产物/内容不一致时走完整重拷。
  const manifest = wantForce ? null : await loadManifest();
  const fontSizes = await matchManifest(manifest, expected);
  if (fontSizes) {
    const mb = (
      [...fontSizes.values()].reduce((sum, size) => sum + size, 0) /
      1024 /
      1024
    ).toFixed(2);
    console.log(
      `sync-fonts: up to date (${fontSizes.size} files, ${mb} MB); skipped (--force to redo)`,
    );

    if (wantStats) {
      const files = [...fontSizes].map(([name, size]) => ({ name, size }));
      printStats(
        files.length,
        files.filter((f) => CJK_FILE.test(f.name)),
      );
    }
    return;
  }

  // 先写仓库根暂存目录再整体替换：失败清理暂存且不破坏既有 static/fonts；
  // 暂存目录不在 static/ 下，Hugo 不会把它当静态文件发布。
  //
  // 换位三步走（旧目录改名让位 → 暂存上位 → 删旧目录），不能先 rm 再 rename：
  // Windows 上 rename 常被刚写出的 woff2（杀软/索引器持有句柄）顶成 EPERM，
  // 那时旧目录已删净、暂存也被下面的 catch 清掉，站点会带着空字体目录构建成功。
  const stagingDirectory = resolve(root, ".fonts-staging");
  const backupDirectory = resolve(root, ".fonts-backup");
  let stageResult;
  try {
    stageResult = await stageFonts(stagingDirectory, faces);
    await rm(backupDirectory, { force: true, recursive: true });
    const hadFonts = await pathExists(fontDirectory);
    if (hadFonts) await rename(fontDirectory, backupDirectory);
    try {
      await rename(stagingDirectory, fontDirectory);
    } catch (error) {
      // 回滚：旧目录改回原名，暂存原样留给下面的清理。
      if (hadFonts) await rename(backupDirectory, fontDirectory);
      throw error;
    }
    await rm(backupDirectory, { force: true, recursive: true });
  } catch (error) {
    await rm(stagingDirectory, { force: true, recursive: true }).catch(() => {});
    throw error;
  }
  await mkdir(cssDirectory, { recursive: true });
  await mkdir(resolve(root, "data"), { recursive: true });

  const { fileSizes, copiedBytes } = stageResult;

  await writeFile(resolve(cssDirectory, "fonts.css"), expectedCss);

  // 关键路径：latin + 固定 CJK 白名单；其余 CJK 仍靠 unicode-range 按需加载。
  const preloadBytes = preloadFiles.reduce(
    (sum, f) => sum + (fileSizes.get(f) || 0),
    0,
  );

  // 生成物 — 勿手改 data/font_preload.json。
  await writeFile(preloadDataPath, expectedPreload);

  // manifest 最后写入：前置步骤失败时不会留下“看似新鲜”的清单。
  await writeFile(manifestPath, `${JSON.stringify({ key }, null, 2)}\n`);

  const mb = (copiedBytes / 1024 / 1024).toFixed(2);
  const preloadMb = (preloadBytes / 1024 / 1024).toFixed(2);
  const latinCount = faces.filter((f) => f.isLatin).length;
  const cjkCount = faces.filter((f) => f.isCjk).length;
  const otherCount = faces.length - latinCount - cjkCount;
  console.log(
    `sync-fonts: ${faces.length} Noto faces (latin=${latinCount}, cjk=${cjkCount}, other=${otherCount}) + ${SOURCE_CODE_FILES.length} Source Code Pro (${mb} MB)`,
  );
  console.log(
    `sync-fonts: preload ${preloadFiles.length} file(s) (${preloadMb} MB): ${preloadFiles.join(", ")}`,
  );

  if (wantStats) {
    const onDisk = await readdir(fontDirectory);
    printStats(
      onDisk.length,
      faces
        .filter((f) => f.isCjk)
        .map((f) => ({ name: f.file, size: fileSizes.get(f.file) || 0 })),
    );
  }
}

main().catch((error) => {
  console.error("sync-fonts:", error);
  process.exit(1);
});
