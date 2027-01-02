/**
 * 移动端原生 <dialog id="mobile-nav-dialog"> 抽屉导航控制。
 * 利用浏览器 Top Layer、自动焦点管理与 Escape 关闭，零手动 scroll-lock / Tab-trap。
 */
const DESKTOP_BREAKPOINT = "(min-width: 53.01rem)";

export function initNavigation() {
  const toggle = document.querySelector(".nav-toggle");
  const dialog = document.getElementById("mobile-nav-dialog");
  if (
    !toggle ||
    !(dialog instanceof HTMLDialogElement) ||
    typeof dialog.showModal !== "function"
  ) {
    return;
  }

  const closeBtn = dialog.querySelector("[data-mobile-nav-close]");

  const syncExpanded = () => {
    toggle.setAttribute("aria-expanded", String(dialog.open));
  };

  const openDrawer = () => {
    if (dialog.open) {
      return;
    }
    dialog.showModal();
    syncExpanded();
  };

  const closeDrawer = () => {
    if (!dialog.open) {
      return;
    }
    dialog.close();
    syncExpanded();
  };

  toggle.addEventListener("click", () => {
    if (dialog.open) {
      closeDrawer();
    } else {
      openDrawer();
    }
  });

  if (closeBtn) {
    closeBtn.addEventListener("click", closeDrawer);
  }

  // 点击对话框外部 backdrop 关闭
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      closeDrawer();
    }
  });

  // 点击抽屉内的导航链接或搜索触发器时自动收起抽屉
  dialog.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    if (target.closest("a[href]") || target.closest("[data-search-trigger]")) {
      closeDrawer();
    }
  });

  dialog.addEventListener("cancel", () => {
    toggle.setAttribute("aria-expanded", "false");
  });

  dialog.addEventListener("close", syncExpanded);

  if (typeof window.matchMedia === "function") {
    const mq = window.matchMedia(DESKTOP_BREAKPOINT);
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", (event) => {
        if (event.matches && dialog.open) {
          closeDrawer();
        }
      });
    }
  }

  // 完成全部事件绑定后再切换为抽屉导航，否则保留普通导航。
  document.documentElement.classList.add("nav-ready");
}
