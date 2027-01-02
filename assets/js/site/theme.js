/** 首屏由 head.html 恢复当前标签页的主题，切换时同步按钮、浏览器配色和圆弧动画。 */
import { prefersReducedMotion } from "../lib/motion.js";

function syncThemeMeta(theme) {
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    const color =
      theme === "dark"
        ? themeMeta.getAttribute("data-theme-color-dark")
        : themeMeta.getAttribute("data-theme-color-light");
    if (color) {
      themeMeta.setAttribute("content", color);
    }
  }
  const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (colorSchemeMeta) {
    colorSchemeMeta.setAttribute("content", theme);
  }
}

function setTransitionOrigin(button, event) {
  const rect = button.getBoundingClientRect();
  const x =
    event && event.clientX > 0 ? event.clientX : rect.left + rect.width / 2;
  const y =
    event && event.clientY > 0 ? event.clientY : rect.top + rect.height / 2;
  const radius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty("--vt-x", `${x}px`);
  rootStyle.setProperty("--vt-y", `${y}px`);
  rootStyle.setProperty("--vt-r", `${Math.ceil(radius)}px`);
}

let activeTransition = null;

function runWithTransition(updateFn, button, event) {
  if (
    prefersReducedMotion() ||
    typeof document.startViewTransition !== "function"
  ) {
    updateFn();
    return;
  }
  if (activeTransition && typeof activeTransition.skipTransition === "function") {
    try {
      activeTransition.skipTransition();
    } catch {
      // 忽略已结束的过渡
    }
  }
  setTransitionOrigin(button, event);
  try {
    const transition = document.startViewTransition({
      update: updateFn,
      types: ["theme-toggle"],
    });
    activeTransition = transition;
    transition.finished.finally(() => {
      if (activeTransition === transition) {
        activeTransition = null;
      }
    });
  } catch {
    try {
      const transition = document.startViewTransition(updateFn);
      activeTransition = transition;
      transition.finished.finally(() => {
        if (activeTransition === transition) {
          activeTransition = null;
        }
      });
    } catch {
      updateFn();
    }
  }
}

export function initTheme() {
  const button = document.querySelector("[data-theme-switcher]");
  if (!button) return;

  let theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  function applyTheme() {
    document.documentElement.dataset.theme = theme;
    syncThemeMeta(theme);
    const label = theme === "light" ? "切换至深色" : "切换至浅色";
    button.setAttribute("aria-label", label);
    button.title = label;
  }

  applyTheme();
  button.addEventListener("click", (event) => {
    theme = theme === "light" ? "dark" : "light";
    try {
      sessionStorage.setItem("theme", theme);
    } catch {
      // 存储受限时仍允许当前页面切换。
    }
    runWithTransition(applyTheme, button, event);
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      try {
        theme = sessionStorage.getItem("theme") === "dark" ? "dark" : "light";
      } catch {
        // 从往返缓存恢复时沿用页面已有的配色。
      }
      applyTheme();
    }
  });

  document.documentElement.classList.add("theme-ready");
}
