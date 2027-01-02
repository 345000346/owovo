/**
 * 原生 <dialog id="image-lightbox"> 文章图片灯箱：
 * - 由 <a class="lightbox-trigger"> 真实链接触发，无 JS 或修饰键点击时直接打开原图。
 * - 灯箱接管普通左键点击（preventDefault），并支持键盘聚焦与 Enter 激活。
 * - 关闭时清空 src 防止下次打开闪现旧图，并归还焦点至触发链接。
 */
export function initLightbox() {
  const dialog = document.getElementById("image-lightbox");
  const imgEl = document.getElementById("lightbox-img");
  const captionEl = document.getElementById("lightbox-caption");
  const prose = document.querySelector(".prose");

  if (
    !(dialog instanceof HTMLDialogElement) ||
    !(imgEl instanceof HTMLImageElement) ||
    !prose
  ) {
    return;
  }

  const closeBtn = dialog.querySelector("[data-lightbox-close]");
  let lastTrigger = null;

  prose.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const trigger = target.closest(".lightbox-trigger");
    const img = trigger
      ? trigger.querySelector("img[data-lightbox-src]")
      : target.closest("img[data-lightbox-src]");
    if (!(img instanceof HTMLImageElement)) {
      return;
    }
    const src = img.getAttribute("data-lightbox-src");
    if (!src) {
      return;
    }
    if (trigger instanceof HTMLAnchorElement) {
      // 仅接管普通左键点击；Ctrl/Cmd/Shift/Alt 与中键点击保留链接原生行为。
      if (
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      event.preventDefault();
    }
    lastTrigger = trigger instanceof HTMLElement ? trigger : img;
    imgEl.src = src;
    imgEl.alt = img.alt || "";
    if (captionEl) {
      captionEl.textContent = img.title || img.alt || "查看大图";
    }
    if (!dialog.open) {
      dialog.showModal();
    }
  });

  const close = () => {
    if (dialog.open) {
      dialog.close();
    }
  };

  if (closeBtn) {
    closeBtn.addEventListener("click", close);
  }

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      close();
    }
  });

  dialog.addEventListener("close", () => {
    imgEl.removeAttribute("src");
    imgEl.alt = "";
    if (lastTrigger instanceof HTMLElement && lastTrigger.isConnected) {
      lastTrigger.focus();
    }
    lastTrigger = null;
  });
}
