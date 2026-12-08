/**
 * 三态主题切换（light / dark / system）：
 * - 与 layouts/_partials/head.html FOUC 脚本共享契约：
 *   localStorage key "theme"、"data-theme"、"data-theme-preference"、
 *   meta[name="theme-color"] 与 meta[name="color-scheme"]。
 * - 图标按钮随 html[data-theme-preference] 显示对应态，并同步更新 aria-label 与 title。
 * - 支持精确半径圆弧 View Transition（:active-view-transition-type(theme-toggle)）。
 */
import { prefersReducedMotion } from "../lib/motion.js";

const STORAGE_KEY = "theme";
const NEXT_PREFERENCE = {
  light: "dark",
  dark: "system",
  system: "light",
};
const PREFERENCE_ARIA = {
  light: "切换配色主题（当前：浅色，点击切换至深色）",
  dark: "切换配色主题（当前：深色，点击切换至跟随系统）",
  system: "切换配色主题（当前：跟随系统，点击切换至浅色）",
};

function normalizePreference(value) {
  return value === "light" || value === "dark" || value === "system"
    ? value
    : "system";
}

function resolveTheme(preference) {
  if (preference === "light" || preference === "dark") {
    return preference;
  }
  return window.matchMedia &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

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

function updateButtons(buttons, preference) {
  const aria = PREFERENCE_ARIA[preference] || PREFERENCE_ARIA.system;
  for (const button of buttons) {
    button.setAttribute("aria-label", aria);
    button.setAttribute("title", aria);
  }
}

function applyTheme(preference, buttons) {
  const normalized = normalizePreference(preference);
  const theme = resolveTheme(normalized);
  document.documentElement.setAttribute("data-theme", theme);
  document.documentElement.setAttribute("data-theme-preference", normalized);
  syncThemeMeta(theme);
  updateButtons(buttons, normalized);
  return { preference: normalized, theme };
}

function savePreference(preference) {
  try {
    localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // 隐私模式或禁用存储时忽略
  }
}

function readPreference() {
  try {
    return normalizePreference(localStorage.getItem(STORAGE_KEY));
  } catch {
    return normalizePreference(
      document.documentElement.getAttribute("data-theme-preference"),
    );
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
  const buttons = [...document.querySelectorAll("[data-theme-switcher]")];
  let currentPreference = readPreference();
  applyTheme(currentPreference, buttons);

  for (const button of buttons) {
    button.addEventListener("click", (event) => {
      const prevTheme = resolveTheme(currentPreference);
      const nextPreference = NEXT_PREFERENCE[currentPreference] || "light";
      const nextTheme = resolveTheme(nextPreference);
      currentPreference = nextPreference;
      savePreference(nextPreference);

      const commit = () => {
        applyTheme(currentPreference, buttons);
      };

      if (prevTheme !== nextTheme) {
        runWithTransition(commit, button, event);
      } else {
        commit();
      }
    });
  }

  if (typeof window.matchMedia === "function") {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", () => {
      if (currentPreference === "system") {
        applyTheme("system", buttons);
      }
    });
  }

  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY) {
      currentPreference = readPreference();
      applyTheme(currentPreference, buttons);
    }
  });
}
