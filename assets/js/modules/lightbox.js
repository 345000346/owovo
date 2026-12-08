/**
 * 原生 <dialog id="image-lightbox"> 文章图片灯箱。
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
    if (!(target instanceof HTMLImageElement)) {
      return;
    }
    const src = target.getAttribute("data-lightbox-src");
    if (!src) {
      return;
    }
    lastTrigger = target;
    imgEl.src = src;
    imgEl.alt = target.alt || "";
    if (captionEl) {
      captionEl.textContent = target.title || target.alt || "查看大图";
    }
    dialog.showModal();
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
    if (lastTrigger instanceof HTMLElement && lastTrigger.isConnected) {
      lastTrigger.focus();
    }
    lastTrigger = null;
  });
}
