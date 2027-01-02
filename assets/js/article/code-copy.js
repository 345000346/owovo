/**
 * 代码块一键复制（适配非表格行号结构：自动剔除 .ln 行号）。
 */
function extractCodeText(block) {
  const codeEl = block.querySelector("pre code");
  if (!codeEl) {
    return "";
  }
  const clone = codeEl.cloneNode(true);
  clone.querySelectorAll(".ln, .lnt").forEach((el) => el.remove());
  return (clone.textContent || "").replace(/\n$/, "");
}

async function copyText(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  const ok = document.execCommand("copy");
  area.remove();
  if (!ok) {
    throw new Error("execCommand copy failed");
  }
}

export function initCodeCopy() {
  const prose = document.querySelector(".prose");
  if (!prose) {
    return;
  }

  const copyLabel = prose.getAttribute("data-copy-label") || "复制";
  const copiedLabel = prose.getAttribute("data-copied-label") || "已复制";
  const failedLabel = prose.getAttribute("data-copy-failed-label") || "复制失败";

  const timers = new WeakMap();

  prose.addEventListener("click", async (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const button = target.closest(".copy-button");
    if (!(button instanceof HTMLButtonElement)) {
      return;
    }
    const block = button.closest(".code-block");
    if (!block) {
      return;
    }

    const status = block.querySelector(".code-block-status");
    const text = extractCodeText(block);

    window.clearTimeout(timers.get(button));
    try {
      await copyText(text);
      button.textContent = copiedLabel;
      if (status) {
        status.textContent = copiedLabel;
      }
    } catch (error) {
      console.error("Code copy failed:", error);
      button.textContent = failedLabel;
      if (status) {
        status.textContent = failedLabel;
      }
    }

    const timer = window.setTimeout(() => {
      button.textContent = copyLabel;
      if (status) {
        status.textContent = "";
      }
    }, 1800);
    timers.set(button, timer);
  });

  // 复制事件绑定完成后再展示按钮。
  prose.querySelectorAll(".copy-button[hidden]").forEach((button) => {
    button.hidden = false;
  });
}
