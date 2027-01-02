/**
 * 纪念册交互：系统主题跟随与切换、相爱计时器、正序编年渲染、岁末信件弹窗、滚动揭示、目录高亮。
 * 独立于 Hugo 的静态项目，仅随仓库 static/ 原样发布。
 * 与 static/love.html 内联 FOUC 脚本的主题契约（须同步）：
 *   - localStorage key: "love-theme"（仅存手动覆盖值 "light" | "dark"，缺省跟随系统）
 *   - documentElement[data-theme]: "light" | "dark"
 *   - meta[name="theme-color"]: 同步 data-theme-color-light / data-theme-color-dark
 *   - meta[name="color-scheme"]: 同步 "light" | "dark"
 * 与 scripts/smoke-public.mjs 的隐性契约（全站 HTML 扫描会覆盖本页）：
 *   - <h1> 与 data-pagefind-ignore 必须保留
 *   - 不得引入 Pagefind 正文标记、修改日期元数据，或协议过滤占位符字样
 */
import { love, loveLetter } from "./data.js?v=20270102-3";

const DAY_MS = 1000 * 60 * 60 * 24;
const TARGET_OFFSET_MS = 8 * 60 * 60 * 1000;
const REVEAL_BATCH_STEP_MS = 80;
const REVEAL_BATCH_MAX_MS = 240;
const REVEAL_DURATION_MS = 820;
const THEME_STORAGE_KEY = "love-theme";

const ICON_MOON =
  '<path d="M12.8 10.2A5.3 5.3 0 0 1 5.8 3.2a5.5 5.5 0 1 0 7 7Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>';
const ICON_SUN =
  '<circle cx="8" cy="8" r="2.7" stroke="currentColor" stroke-width="1.2"/><path d="M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>';

function matchMediaSafe(query) {
  try {
    return typeof window.matchMedia === "function"
      ? window.matchMedia(query)
      : null;
  } catch {
    return null;
  }
}

const reducedMotionQuery = matchMediaSafe("(prefers-reduced-motion: reduce)");
const darkSchemeQuery = matchMediaSafe("(prefers-color-scheme: dark)");

const startAt = love.startAt || "";
const startDate = startAt ? new Date(startAt) : null;
const startDisplay = formatStartDisplay(startAt);
const letterDate = parseLetterDate(loveLetter.date);
const letterRecipient = loveLetter.recipient ? `致 ${loveLetter.recipient}` : "";
const letterParagraphs = loveLetter.paragraphs || [];
const paragraphCount = letterParagraphs.length ? `共 ${letterParagraphs.length} 段` : "";
const letterCountLabel = paragraphCount ? `${paragraphCount}心里话` : "";

let timerRoot = null;
let timerNodes = null;
let lastTimerValues = null;
let timerTimeoutId = 0;
let transientThemeOverride = null;

function prefersReducedMotion() {
  return reducedMotionQuery?.matches === true;
}

function getSystemTheme() {
  return darkSchemeQuery?.matches === true ? "dark" : "light";
}

function readStoredTheme() {
  if (transientThemeOverride) return transientThemeOverride;
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    return raw === "light" || raw === "dark" ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredTheme(value) {
  try {
    if (value === "light" || value === "dark") {
      localStorage.setItem(THEME_STORAGE_KEY, value);
    } else {
      localStorage.removeItem(THEME_STORAGE_KEY);
    }
    transientThemeOverride = null;
  } catch {
    transientThemeOverride = value;
  }
}

function syncThemeMeta(theme) {
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    const light =
      themeMeta.dataset.themeColorLight || themeMeta.getAttribute("content");
    const dark = themeMeta.dataset.themeColorDark || light;
    const next = theme === "dark" ? dark : light;
    if (next && themeMeta.getAttribute("content") !== next) {
      themeMeta.setAttribute("content", next);
    }
  }
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (schemeMeta && schemeMeta.getAttribute("content") !== theme) {
    schemeMeta.setAttribute("content", theme);
  }
}

function syncThemeButtons(theme) {
  const isDark = theme === "dark";
  const label = isDark
    ? "当前为深色纸面，点击切换到浅色"
    : "当前为浅色纸面，点击切换到深色";
  document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
    btn.hidden = false;
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
    btn.setAttribute("aria-pressed", String(isDark));
    const svg = btn.querySelector("[data-theme-icon]");
    if (svg) svg.innerHTML = isDark ? ICON_SUN : ICON_MOON;
  });
}

function applyTheme(theme) {
  const resolved = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", resolved);
  syncThemeMeta(resolved);
  syncThemeButtons(resolved);
}

function setupTheme() {
  const resolveEffective = () => readStoredTheme() || getSystemTheme();
  applyTheme(resolveEffective());

  document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme");
      const next = current === "dark" ? "light" : "dark";
      // 切回与系统一致时清除覆盖，后续继续自动跟随系统主题变化
      writeStoredTheme(next === getSystemTheme() ? null : next);
      applyTheme(next);
    });
  });

  const handleSystemChange = () => {
    if (!readStoredTheme()) {
      applyTheme(getSystemTheme());
    }
  };
  if (typeof darkSchemeQuery?.addEventListener === "function") {
    darkSchemeQuery.addEventListener("change", handleSystemChange);
  } else if (typeof darkSchemeQuery?.addListener === "function") {
    darkSchemeQuery.addListener(handleSystemChange);
  }

  window.addEventListener("storage", (event) => {
    if (event.key !== THEME_STORAGE_KEY) return;
    transientThemeOverride = null;
    applyTheme(resolveEffective());
  });
}

function formatStartDisplay(value) {
  const matched = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return matched ? `${matched[1]}.${matched[2]}.${matched[3]}` : value;
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function isValidDate(value) {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

// 纪念册日期按 Asia/Shanghai 的固定东八区墙上时间计算，不随访客时区变化。
function toTargetWallTime(date) {
  return new Date(date.getTime() + TARGET_OFFSET_MS);
}

function fromTargetWallTime(
  year,
  month,
  day,
  hour = 0,
  minute = 0,
  second = 0,
  millisecond = 0,
) {
  return new Date(
    Date.UTC(year, month, day, hour, minute, second, millisecond) -
      TARGET_OFFSET_MS,
  );
}

/** 日历年差 + 自上次周年日起的整天数（与「满 x 年 y 天」口语一致）。 */
function diffCalendar(from, to) {
  if (to <= from) {
    return { years: 0, days: 0, hours: 0, minutes: 0, seconds: 0, totalDays: 1 };
  }

  const fromWall = toTargetWallTime(from);
  const toWall = toTargetWallTime(to);
  let years = toWall.getUTCFullYear() - fromWall.getUTCFullYear();
  let anniversary = fromTargetWallTime(
    toWall.getUTCFullYear(),
    fromWall.getUTCMonth(),
    fromWall.getUTCDate(),
    fromWall.getUTCHours(),
    fromWall.getUTCMinutes(),
    fromWall.getUTCSeconds(),
    fromWall.getUTCMilliseconds(),
  );

  if (anniversary > to) {
    years -= 1;
    anniversary = fromTargetWallTime(
      toWall.getUTCFullYear() - 1,
      fromWall.getUTCMonth(),
      fromWall.getUTCDate(),
      fromWall.getUTCHours(),
      fromWall.getUTCMinutes(),
      fromWall.getUTCSeconds(),
      fromWall.getUTCMilliseconds(),
    );
  }

  const restMs = Math.max(0, to - anniversary);
  const days = Math.floor(restMs / DAY_MS);
  const afterDays = restMs % DAY_MS;
  const hours = Math.floor(afterDays / (1000 * 60 * 60));
  const minutes = Math.floor((afterDays % (1000 * 60 * 60)) / (1000 * 60));
  const seconds = Math.floor((afterDays % (1000 * 60)) / 1000);
  const totalDays = countDaysInclusive(from, to);

  return { years, days, hours, minutes, seconds, totalDays };
}

// 起始日算第 1 天，按东八区的日历日期计数。
function countDaysInclusive(from, to) {
  const fromWall = toTargetWallTime(from);
  const toWall = toTargetWallTime(to);
  const fromUtc = Date.UTC(
    fromWall.getUTCFullYear(),
    fromWall.getUTCMonth(),
    fromWall.getUTCDate(),
  );
  const toUtc = Date.UTC(
    toWall.getUTCFullYear(),
    toWall.getUTCMonth(),
    toWall.getUTCDate(),
  );
  return Math.round((toUtc - fromUtc) / DAY_MS) + 1;
}

function parseEventDate(dateStr) {
  const matched = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!matched) return null;
  const year = Number(matched[1]);
  const month = Number(matched[2]) - 1;
  const day = Number(matched[3]);
  return fromTargetWallTime(year, month, day);
}

function formatDotDate(dateStr) {
  return String(dateStr).replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$1.$2.$3");
}

function syncLoveStartDisplay() {
  if (!startDisplay) return;
  document.querySelectorAll("[data-love-start-display]").forEach((el) => {
    el.textContent = startDisplay;
  });
}

function animateDigit(el) {
  if (!el || prefersReducedMotion() || typeof el.animate !== "function") return;
  el.animate(
    [
      { opacity: 0.35, transform: "translate3d(0, 0.36rem, 0)" },
      { opacity: 1, transform: "none" },
    ],
    {
      duration: 380,
      easing: "cubic-bezier(0.25, 1, 0.5, 1)",
    },
  );
}

function updateTimer() {
  if (!isValidDate(startDate) || !timerRoot || !timerNodes) return;

  const parts = diffCalendar(startDate, new Date());
  const next = {
    years: String(parts.years),
    days: String(parts.days),
    hours: pad2(parts.hours),
    minutes: pad2(parts.minutes),
    seconds: pad2(parts.seconds),
    totalDays: parts.totalDays.toLocaleString("zh-CN"),
  };
  const shouldAnimate = lastTimerValues !== null;

  Object.keys(next).forEach((key) => {
    const node = timerNodes[key];
    if (!node) return;
    if (lastTimerValues && lastTimerValues[key] === next[key]) return;
    node.textContent = next[key];
    if (shouldAnimate && key !== "seconds") animateDigit(node);
  });

  lastTimerValues = next;
}

function scheduleNextTick() {
  if (!timerRoot || !isValidDate(startDate) || timerTimeoutId || document.hidden)
    return;
  const elapsed = Date.now() - startDate.getTime();
  const remainder = elapsed >= 0 ? elapsed % 1000 : 0;
  const delay = 1000 - remainder || 1000;
  timerTimeoutId = window.setTimeout(() => {
    timerTimeoutId = 0;
    if (document.hidden) return;
    updateTimer();
    scheduleNextTick();
  }, delay);
}

function startTimer() {
  if (!timerRoot || !isValidDate(startDate) || timerTimeoutId || document.hidden)
    return;
  updateTimer();
  scheduleNextTick();
}

function stopTimer() {
  if (!timerTimeoutId) return;
  window.clearTimeout(timerTimeoutId);
  timerTimeoutId = 0;
}

function setupTimer() {
  timerRoot = document.getElementById("loveTimer");
  if (!timerRoot || !isValidDate(startDate)) return;

  timerNodes = {
    years: timerRoot.querySelector('[data-timer="years"]'),
    days: timerRoot.querySelector('[data-timer="days"]'),
    hours: timerRoot.querySelector('[data-timer="hours"]'),
    minutes: timerRoot.querySelector('[data-timer="minutes"]'),
    seconds: timerRoot.querySelector('[data-timer="seconds"]'),
    totalDays: document.querySelector('[data-timer="totalDays"]'),
  };

  updateTimer();
  scheduleNextTick();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopTimer();
    else startTimer();
  });
}

// 时间线与信件共用；文案始终作为纯文本插入。
function createElement(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

function createYearHeading(year, count) {
  const item = createElement("li", "timeline-year");
  item.id = `y-${year}`;
  const line = createElement("span", "timeline-year-line");
  line.setAttribute("aria-hidden", "true");
  item.append(
    createElement("span", "timeline-year-num", year),
    line,
    createElement("span", "timeline-year-count", `${count} 记`),
  );
  return item;
}

function createTimelineMeta(event) {
  const meta = createElement("div", "timeline-meta");
  const date = createElement("p", "timeline-date");
  const time = document.createElement("time");
  time.dateTime = event.date;
  const shortDate = createElement("span", "timeline-md", event.md);
  shortDate.setAttribute("aria-hidden", "true");
  time.append(
    createElement("span", "timeline-full-date", formatDotDate(event.date)),
    shortDate,
  );
  date.append(time);

  const day = countDaysInclusive(startDate, event.eventDate);
  meta.append(date, createElement("p", "timeline-days", `相爱第 ${day} 天`));
  return meta;
}

function createLetterCard(event) {
  const card = createElement("article", "timeline-letter-card");
  const seal = createElement("span", "wax-seal-disc envelope-mini-seal", "启");
  seal.setAttribute("aria-hidden", "true");

  const cta = createElement("div", "letter-card-cta");
  const arrow = createElement("span", "", "→");
  arrow.setAttribute("aria-hidden", "true");
  cta.append(createElement("span", "", "拆开火漆读信"), arrow);

  const openBtn = createElement("button", "timeline-letter-open");
  openBtn.type = "button";
  openBtn.dataset.openLetter = "";
  const details = [letterDate?.label, letterCountLabel].filter(Boolean).join("，");
  openBtn.setAttribute(
    "aria-label",
    `拆开信件：${event.title}${details ? `（${details}）` : ""}`,
  );
  card.append(
    createElement(
      "span",
      "letter-card-to",
      [letterRecipient, loveLetter.cardLabel].filter(Boolean).join(" · "),
    ),
    seal,
    createElement("h3", "", event.title),
    createElement("p", "letter-card-excerpt", event.body),
    cta,
    openBtn,
  );
  return card;
}

function renderTimeline() {
  const timeline = document.querySelector("[data-timeline]");
  if (!timeline || !love.chronicle?.events?.length || !isValidDate(startDate))
    return;

  const parsed = love.chronicle.events
    .map((event) => {
      const eventDate = parseEventDate(event.date);
      if (!eventDate) return null;
      const wall = toTargetWallTime(eventDate);
      return {
        ...event,
        eventDate,
        year: wall.getUTCFullYear(),
        md: `${pad2(wall.getUTCMonth() + 1)}.${pad2(wall.getUTCDate())}`,
      };
    })
    .filter(Boolean);

  if (!parsed.length) return;

  const yearCounts = new Map();
  parsed.forEach((event) => {
    yearCounts.set(event.year, (yearCounts.get(event.year) || 0) + 1);
  });

  const fragment = document.createDocumentFragment();
  const usedIds = new Set();
  const years = [];
  let lastYear = null;

  parsed.forEach((event) => {
    if (event.year !== lastYear) {
      const count = yearCounts.get(event.year);
      const heading = createYearHeading(event.year, count);
      fragment.append(heading);
      years.push({ year: event.year, id: heading.id, count });
      lastYear = event.year;
    }

    const item = createElement("li", "timeline-item");
    if (event.tone === "major" || event.tone === "quiet") {
      item.classList.add(`timeline-item--${event.tone}`);
    }
    if (event.letter) item.classList.add("timeline-item--letter");

    const baseId = `e-${event.date}`;
    let itemId = baseId;
    let suffix = 2;
    while (usedIds.has(itemId)) {
      itemId = `${baseId}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(itemId);
    item.id = itemId;

    const body = createElement("div", "timeline-body");
    if (event.letter) {
      body.append(createLetterCard(event));
    } else {
      body.append(
        createElement("h3", "", event.title),
        createElement("p", "", event.body),
      );
    }
    item.append(createTimelineMeta(event), body);
    fragment.append(item);
  });

  timeline.replaceChildren(fragment);

  const statsEl = document.querySelector("[data-chronicle-stats]");
  if (statsEl) {
    const stat = (value, label) => {
      const span = document.createElement("span");
      span.append(createElement("span", "chronicle-stats-num", value), label);
      return span;
    };
    const dot = createElement("span", "chronicle-stats-dot");
    dot.setAttribute("aria-hidden", "true");
    statsEl.replaceChildren(
      stat(years.length, "个年头"),
      dot,
      stat(parsed.length, "个节点"),
    );
    statsEl.hidden = false;
  }

  const yearsNav = document.querySelector("[data-timeline-years]");
  if (yearsNav && years.length > 1) {
    const navFragment = document.createDocumentFragment();
    years.forEach(({ year, id, count }) => {
      const link = createElement("a", "timeline-year-link");
      link.href = `#${id}`;
      const sup = createElement("sup", "", count);
      sup.setAttribute("aria-hidden", "true");
      link.append(String(year), sup);
      navFragment.append(link);
    });
    yearsNav.replaceChildren(navFragment);
    yearsNav.hidden = false;
  }
}

// 保留落款原文，按东八区回读日期，拒绝被 Date.UTC 自动进位的无效日期。
function parseLetterDate(value) {
  const label = String(value || "").trim();
  const iso = label.replace(
    /^(\d{4})年(\d{1,2})月(\d{1,2})日$/,
    (_, year, month, day) => `${year}-${pad2(month)}-${pad2(day)}`,
  );
  const date = parseEventDate(iso);
  if (!date || toTargetWallTime(date).toISOString().slice(0, 10) !== iso) {
    return null;
  }
  return { date, label, dotDate: formatDotDate(iso) };
}

function syncLetterMeta(dialog, scrollEl) {
  const day =
    letterDate && isValidDate(startDate)
      ? countDaysInclusive(startDate, letterDate.date)
      : 0;
  const setText = (selector, text) => {
    for (const el of dialog.querySelectorAll(selector)) {
      if (el.textContent !== text) el.textContent = text;
    }
  };
  const dayLabel = day > 0 ? `相爱第 ${day} 天` : "";
  setText("[data-letter-date]", letterDate?.dotDate || "");
  setText("[data-letter-day-count]", dayLabel);
  setText("[data-letter-bar-day]", dayLabel ? ` · ${dayLabel}` : "");
  setText("[data-letter-paragraph-count]", letterCountLabel);
  setText("[data-letter-bar-title]", loveLetter.title || "");
  setText("#envLetterTitle", letterRecipient || "一封信");
  scrollEl.setAttribute(
    "aria-label",
    paragraphCount ? `信件正文，${paragraphCount}` : "信件正文",
  );
}

function fillLetterContent(contentEl) {
  if (contentEl.childElementCount) return;
  const frag = document.createDocumentFragment();
  const headingBlock = createElement("div", "letter-heading");
  const eyebrow = loveLetter.eyebrow || "岁末手札 · 见字如面";
  if (loveLetter.title) headingBlock.append(createElement("p", "", eyebrow));
  const heading = createElement("h2", "", loveLetter.title || eyebrow);
  heading.id = "bLetterTitle";
  heading.tabIndex = -1;
  headingBlock.append(heading);
  frag.append(headingBlock);

  if (loveLetter.salutation) {
    frag.append(createElement("p", "letter-salutation", loveLetter.salutation));
  }
  for (const text of letterParagraphs) {
    frag.append(createElement("p", "letter-body-p", text));
  }

  const signoff = createElement("div", "letter-signoff");
  const name = createElement("span", "letter-sign-name", loveLetter.signoff);
  const stamp = createElement("span", "seal-stamp", loveLetter.sealChar || "奇");
  stamp.setAttribute("aria-hidden", "true");
  name.append(stamp);
  signoff.append(name);
  if (letterDate) {
    signoff.append(createElement("span", "letter-sign-date", letterDate.label));
  }
  frag.append(signoff);

  contentEl.replaceChildren(frag);
}

function setupLoveLetterModal() {
  const dialog = document.getElementById("letterDialog");
  const openButtons = document.querySelectorAll("[data-open-letter]");
  if (!dialog || !openButtons.length) return;

  const envelope = dialog.querySelector("[data-letter-envelope]");
  const sheet = dialog.querySelector("[data-letter-sheet]");
  const scrollEl = dialog.querySelector("[data-letter-scroll]");
  const contentEl = dialog.querySelector("[data-letter-content]");
  const unsealBtn = dialog.querySelector("[data-unseal-letter]");
  const resealButtons = dialog.querySelectorAll("[data-reseal-letter]");
  const closeButtons = dialog.querySelectorAll("[data-close-letter]");
  if (
    !envelope ||
    !sheet ||
    !scrollEl ||
    !contentEl ||
    !unsealBtn ||
    !resealButtons.length ||
    !closeButtons.length
  ) {
    return;
  }

  let lastTrigger = null;
  let pointerDownOutside = false;

  syncLetterMeta(dialog, scrollEl);

  const lockModalScroll = () => {
    const root = document.documentElement;
    const body = document.body;
    const scrollbarWidth = Math.max(
      0,
      window.innerWidth - (body ? body.clientWidth : root.clientWidth),
    );
    root.style.setProperty("--scrollbar-comp", `${scrollbarWidth}px`);
    root.classList.add("letter-modal-open");
  };

  const unlockModalScroll = () => {
    const root = document.documentElement;
    root.classList.remove("letter-modal-open");
    root.style.removeProperty("--scrollbar-comp");
  };

  const updateScrollHint = () => {
    if (sheet.hidden) return;
    const remaining =
      scrollEl.scrollHeight - scrollEl.clientHeight - scrollEl.scrollTop;
    sheet.classList.toggle("can-scroll-more", remaining > 1);
  };

  const showEnvelope = (focusSeal = true) => {
    sheet.hidden = true;
    envelope.hidden = false;
    dialog.setAttribute("aria-labelledby", "envLetterTitle");
    sheet.classList.remove("is-unfolding", "can-scroll-more");
    if (focusSeal) unsealBtn.focus({ preventScroll: true });
  };

  const showSheet = () => {
    fillLetterContent(contentEl);
    envelope.hidden = true;
    sheet.hidden = false;
    dialog.setAttribute("aria-labelledby", "bLetterTitle");
    scrollEl.scrollTop = 0;
    updateScrollHint();
    if (!prefersReducedMotion()) sheet.classList.add("is-unfolding");
    dialog
      .querySelector("[data-letter-sheet] [data-close-letter]")
      ?.focus({ preventScroll: true });
  };

  const closeLetter = () => {
    if (typeof dialog.close === "function" && dialog.open) dialog.close();
    else dialog.removeAttribute("open");
    unlockModalScroll();
    showEnvelope(false);
  };

  const isOutsideDialog = (event) => {
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  };

  openButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      lastTrigger = btn;
      showEnvelope(false);
      try {
        if (typeof dialog.showModal === "function") {
          if (!dialog.open) dialog.showModal();
        } else {
          dialog.setAttribute("open", "");
        }
      } catch (error) {
        console.error("信件弹窗打开失败", error);
        return;
      }
      lockModalScroll();
      unsealBtn.focus({ preventScroll: true });
    });
  });

  unsealBtn.addEventListener("click", showSheet);
  resealButtons.forEach((btn) =>
    btn.addEventListener("click", () => showEnvelope()),
  );
  scrollEl.addEventListener("scroll", updateScrollHint, { passive: true });
  // 字体加载会改变正文行数，但不一定触发窗口缩放。
  if ("ResizeObserver" in window) {
    const observer = new ResizeObserver(updateScrollHint);
    observer.observe(contentEl);
    observer.observe(scrollEl);
  } else {
    window.addEventListener("resize", updateScrollHint);
    document.fonts?.ready.then(updateScrollHint);
  }

  // 信封空白处也可拆封：排除关闭与火漆按钮（各自处理，避免重复触发），并忽略拖动位移。
  let envelopeDown = null;
  envelope.addEventListener("pointerdown", (event) => {
    envelopeDown = { x: event.clientX, y: event.clientY };
  });
  envelope.addEventListener("pointercancel", () => {
    envelopeDown = null;
  });
  envelope.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const fromControl = Boolean(
      event.target.closest("[data-close-letter], [data-unseal-letter]"),
    );
    const moved =
      envelopeDown &&
      Math.hypot(
        event.clientX - envelopeDown.x,
        event.clientY - envelopeDown.y,
      ) > 10;
    envelopeDown = null;
    if (fromControl || moved || envelope.hidden) return;
    showSheet();
  });
  closeButtons.forEach((btn) => btn.addEventListener("click", closeLetter));

  dialog.addEventListener("close", () => {
    unlockModalScroll();
    showEnvelope(false);
    if (lastTrigger && document.contains(lastTrigger)) {
      lastTrigger.focus({ preventScroll: true });
    }
  });

  dialog.addEventListener("pointerdown", (event) => {
    pointerDownOutside = isOutsideDialog(event);
  });
  dialog.addEventListener("pointerup", (event) => {
    if (pointerDownOutside && isOutsideDialog(event)) {
      closeLetter();
    }
    pointerDownOutside = false;
  });
  dialog.addEventListener("pointercancel", () => {
    pointerDownOutside = false;
  });

  // 原生 <dialog> 在焦点位于末位可聚焦元素时按 Tab 会先把焦点交给文档根节点，
  // 因此在这里直接圈闭，避免焦点环中途跳到页面 body。
  dialog.addEventListener("keydown", (event) => {
    if (event.key !== "Tab" || !dialog.open) return;
    const focusables = Array.from(
      dialog.querySelectorAll(
        'button:not([hidden]):not([disabled]), [tabindex="0"]',
      ),
    ).filter((el) => el.getClientRects().length > 0);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !dialog.contains(active)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (
      active === last ||
      !dialog.contains(active) ||
      active === document.body
    ) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  });
}

function setupRevealAnimations() {
  const revealSelectors = [
    ".letter .section-head",
    ".letter .prose-sheet",
    ".themes-head",
    ".theme-piece",
    ".chronicle-header",
    ".timeline-item",
    ".epilogue-inner",
  ];

  const revealElements = revealSelectors.flatMap((selector) =>
    Array.from(document.querySelectorAll(selector)),
  );
  const railElements = Array.from(document.querySelectorAll(".timeline"));

  if (!revealElements.length && !railElements.length) return;

  if (prefersReducedMotion() || typeof IntersectionObserver !== "function") {
    railElements.forEach((el) => el.classList.add("is-visible"));
    return;
  }

  revealElements.forEach((el) => {
    el.setAttribute("data-reveal", "");
    el.classList.add("reveal-pending");
  });

  // 揭示结束后移除 data-reveal，恢复组件自身的 hover 过渡与默认合成层
  const revealElement = (el, delayMs) => {
    if (delayMs > 0) {
      el.style.setProperty("--reveal-delay", `${delayMs}ms`);
    }
    el.classList.add("is-visible");

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      el.removeEventListener("transitionend", onEnd);
      window.clearTimeout(fallbackId);
      el.removeAttribute("data-reveal");
      el.classList.remove("is-visible", "reveal-pending");
      el.style.removeProperty("--reveal-delay");
    };
    const onEnd = (event) => {
      if (event.target === el && event.propertyName === "opacity") {
        cleanup();
      }
    };
    const fallbackId = window.setTimeout(
      cleanup,
      delayMs + REVEAL_DURATION_MS + 120,
    );
    el.addEventListener("transitionend", onEnd);
  };

  // 按单次进入视口的批次做局部交错，避免靠后的时间线条目累积过长等待
  const revealObserver = new IntersectionObserver(
    (entries, observer) => {
      const entering = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);

      entering.forEach((entry, batchIndex) => {
        const delayMs =
          entering.length > 1
            ? Math.min(batchIndex * REVEAL_BATCH_STEP_MS, REVEAL_BATCH_MAX_MS)
            : 0;
        revealElement(entry.target, delayMs);
        observer.unobserve(entry.target);
      });
    },
    {
      threshold: 0.14,
      rootMargin: "0px 0px -10% 0px",
    },
  );
  revealElements.forEach((el) => revealObserver.observe(el));

  // 时间线整条远高于视口，比例阈值在窄屏永远达不到，竖线单独按 0 阈值观察
  if (railElements.length) {
    const railObserver = new IntersectionObserver(
      (entries, observer) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0 },
    );
    railElements.forEach((el) => railObserver.observe(el));
  }
}

function setupTocSpy() {
  const links = Array.from(document.querySelectorAll("[data-toc-link]"));
  const entries = links
    .map((link) => {
      const id = link.getAttribute("href")?.slice(1);
      const section = id ? document.getElementById(id) : null;
      return section ? { link, section } : null;
    })
    .filter(Boolean);

  if (!entries.length) return;

  const progressBar = document.querySelector(".toc-progress");
  const timeline = document.querySelector(".timeline");

  const setActive = (activeLink) => {
    links.forEach((item) => {
      const active = item === activeLink;
      item.classList.toggle("is-active", active);
      if (active) item.setAttribute("aria-current", "true");
      else item.removeAttribute("aria-current");
    });
  };

  const syncProgress = () => {
    if (progressBar) {
      const maxScroll = Math.max(
        1,
        document.documentElement.scrollHeight - window.innerHeight,
      );
      const ratio = Math.min(1, Math.max(0, window.scrollY / maxScroll));
      progressBar.style.setProperty("--read-progress", ratio.toFixed(4));
    }

    if (timeline && !prefersReducedMotion()) {
      const rect = timeline.getBoundingClientRect();
      const anchor = window.innerHeight * 0.55;
      const ratio =
        rect.height > 0
          ? Math.min(1, Math.max(0, (anchor - rect.top) / rect.height))
          : 0;
      timeline.style.setProperty("--timeline-progress", ratio.toFixed(4));
    }
  };

  const sync = () => {
    const offset = Math.min(140, window.innerHeight * 0.22);
    let current = null;

    entries.forEach((entry) => {
      if (entry.section.getBoundingClientRect().top <= offset) {
        current = entry;
      }
    });

    // 接近页底时锁定最后一节
    const reachBottom =
      window.innerHeight + window.scrollY >=
      document.documentElement.scrollHeight - 4;
    if (reachBottom) current = entries[entries.length - 1];

    setActive(current ? current.link : null);
    syncProgress();
  };

  sync();
  let ticking = false;
  const scheduleSync = () => {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(() => {
      sync();
      ticking = false;
    });
  };

  window.addEventListener("scroll", scheduleSync, { passive: true });
  window.addEventListener("resize", scheduleSync, { passive: true });
  window.addEventListener("scrollend", scheduleSync, { passive: true });
  window.addEventListener("hashchange", scheduleSync);
  document.querySelector(".toc")?.addEventListener("click", (event) => {
    if (!event.target.closest("[data-toc-link]")) return;
    scheduleSync();
  });
}

function init() {
  if (!document.querySelector(".memorial-page")) return;
  setupTheme();
  syncLoveStartDisplay();
  renderTimeline();
  setupLoveLetterModal();
  setupTimer();
  setupRevealAnimations();
  setupTocSpy();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}

window.addEventListener("pagehide", stopTimer);
window.addEventListener("pageshow", startTimer);
