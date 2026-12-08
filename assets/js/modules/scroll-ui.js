/**
 * 滚动 UI：
 * - 回到顶部：使用 IntersectionObserver 监听顶部哨兵（零高频 scroll 回调）。
 * - 阅读进度：视觉条优先交由 CSS animation-timeline: scroll() 驱动；
 *   同时轻量同步 <progress id="reading-progress"> 值以兼容不支持浏览器的呈现与无障碍读取。
 */
import { prefersReducedMotion } from "../lib/motion.js";

function initBackToTop() {
  const button = document.getElementById("back-to-top");
  const sentinel = document.getElementById("scroll-sentinel");
  if (!button) {
    return;
  }

  button.addEventListener("click", (event) => {
    event.preventDefault();
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  });

  if (sentinel && typeof IntersectionObserver === "function") {
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) {
          return;
        }
        button.classList.toggle("show", !entry.isIntersecting);
      },
      { rootMargin: "320px 0px 0px 0px" },
    );
    observer.observe(sentinel);
    return;
  }

  const updateFallback = () => {
    button.classList.toggle("show", window.scrollY > 320);
  };
  window.addEventListener("scroll", updateFallback, { passive: true });
  updateFallback();
}

function initReadingProgress() {
  const progress = document.getElementById("reading-progress");
  if (!(progress instanceof HTMLProgressElement)) {
    return;
  }

  let maxScroll = 0;
  const recalcMaxScroll = () => {
    maxScroll = Math.max(
      0,
      document.documentElement.scrollHeight - window.innerHeight,
    );
  };

  let ticking = false;
  const update = () => {
    ticking = false;
    const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, window.scrollY / maxScroll)) : 0;
    progress.value = Math.round(ratio * 100);
  };

  const onScroll = () => {
    if (ticking) {
      return;
    }
    ticking = true;
    requestAnimationFrame(update);
  };

  const onResize = () => {
    recalcMaxScroll();
    onScroll();
  };

  if (typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(onResize);
    ro.observe(document.documentElement);
  }

  recalcMaxScroll();
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onResize, { passive: true });
  update();
}

export function initScrollUI() {
  initBackToTop();
  initReadingProgress();
}
