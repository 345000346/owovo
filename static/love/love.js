/**
 * 纪念册交互：相爱计时器、时间线渲染、滚动揭示、目录高亮。
 * 独立于 Hugo 的静态项目，仅随仓库 static/ 原样发布。
 * 与 scripts/smoke-public.mjs 的隐性契约（全站 HTML 扫描会覆盖本页）：
 *   - <h1> 与 data-pagefind-ignore 必须保留
 *   - 不得引入 Pagefind 正文标记、修改日期元数据，或协议过滤占位符字样
 */
import { love } from "./data.js?v=20261205-3";

const DAY_MS = 1000 * 60 * 60 * 24;
const TARGET_OFFSET_MS = 8 * 60 * 60 * 1000;
const REVEAL_BATCH_STEP_MS = 80;
const REVEAL_BATCH_MAX_MS = 240;
const REVEAL_DURATION_MS = 900;

const reducedMotionQuery = window.matchMedia(
  "(prefers-reduced-motion: reduce)",
);

const startAt = love.startAt || "";
const startDate = startAt ? new Date(startAt) : null;
const startDisplay = formatStartDisplay(startAt);

let timerRoot = null;
let timerNodes = null;
let lastTimerValues = null;
let timerTimeoutId = 0;

function prefersReducedMotion() {
  return reducedMotionQuery.matches;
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
    return { years: 0, days: 0, hours: 0, minutes: 0, seconds: 0 };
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

  return { years, days, hours, minutes, seconds };
}

function daysBetween(from, to) {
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
  return Math.round((toUtc - fromUtc) / DAY_MS);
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
      { opacity: 0.35, transform: "translate3d(0, 0.5rem, 0)" },
      { opacity: 1, transform: "none" },
    ],
    {
      duration: 420,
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
  };
  const shouldAnimate = lastTimerValues !== null;

  Object.keys(next).forEach((key) => {
    const node = timerNodes[key];
    if (!node) return;
    if (lastTimerValues && lastTimerValues[key] === next[key]) return;
    node.textContent = next[key];
    if (shouldAnimate) animateDigit(node);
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
  };

  updateTimer();
  scheduleNextTick();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopTimer();
    else startTimer();
  });
}

function renderTimeline() {
  const timeline = document.querySelector("[data-timeline]");
  if (!timeline || !love.chronicle?.events?.length || !isValidDate(startDate))
    return;

  const fragment = document.createDocumentFragment();
  const usedIds = new Set();
  const years = [];
  let lastYear = null;

  love.chronicle.events.forEach((event) => {
    const eventDate = parseEventDate(event.date);
    if (!eventDate) return;

    const year = toTargetWallTime(eventDate).getUTCFullYear();
    if (year !== lastYear) {
      const yearId = `y-${year}`;
      const yearItem = document.createElement("li");
      yearItem.className = "timeline-year";
      yearItem.id = yearId;
      yearItem.textContent = String(year);
      fragment.append(yearItem);
      years.push({ year, id: yearId });
      lastYear = year;
    }

    const dayCount = daysBetween(startDate, eventDate);
    const tone = event.tone || "normal";
    const item = document.createElement("li");
    item.className = "timeline-item";
    if (tone === "major") item.classList.add("timeline-item--major");
    if (tone === "quiet") item.classList.add("timeline-item--quiet");

    const baseId = `e-${event.date}`;
    let itemId = baseId;
    let suffix = 2;
    while (usedIds.has(itemId)) {
      itemId = `${baseId}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(itemId);
    item.id = itemId;

    const meta = document.createElement("div");
    meta.className = "timeline-meta";

    const dateP = document.createElement("p");
    dateP.className = "timeline-date";
    const time = document.createElement("time");
    time.dateTime = event.date;
    time.textContent = formatDotDate(event.date);
    dateP.append(time);

    const daysP = document.createElement("p");
    daysP.className = "timeline-days";
    daysP.textContent = `相爱第 ${dayCount + 1} 天`;

    meta.append(dateP, daysP);

    const body = document.createElement("div");
    body.className = "timeline-body";
    const title = document.createElement("h3");
    title.textContent = event.title;
    const p = document.createElement("p");
    p.textContent = event.body;
    body.append(title, p);

    item.append(meta, body);
    fragment.append(item);
  });

  timeline.replaceChildren(fragment);

  const yearsNav = document.querySelector("[data-timeline-years]");
  if (yearsNav && years.length > 1) {
    const navFragment = document.createDocumentFragment();
    years.forEach(({ year, id }) => {
      const link = document.createElement("a");
      link.className = "timeline-year-link";
      link.href = `#${id}`;
      link.textContent = String(year);
      navFragment.append(link);
    });
    yearsNav.replaceChildren(navFragment);
    yearsNav.hidden = false;
  }
}

function setupRevealAnimations() {
  const revealSelectors = [
    ".letter .section-head",
    ".letter .prose",
    ".themes .section-head",
    ".theme-piece",
    ".chronicle .section-head",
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
      threshold: 0.16,
      rootMargin: "0px 0px -12% 0px",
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
  syncLoveStartDisplay();
  renderTimeline();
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
