/** 文章全文搜索。首次输入时加载 Pagefind，输入变化立即作废旧请求。 */
const BATCH_SIZE = 12;
const DEBOUNCE_MS = 180;

/**
 * 将 Pagefind excerpt 安全转为 DOM 片段：仅允许 <mark> 标签，防止任意 HTML 注入。
 */
function appendSafeExcerpt(container, htmlText) {
  if (!htmlText) {
    return;
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${htmlText}</div>`, "text/html");
  const source = doc.body.firstElementChild;
  if (!source) {
    return;
  }
  const walk = (node, target) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        target.append(document.createTextNode(child.textContent || ""));
      } else if (
        child.nodeType === Node.ELEMENT_NODE &&
        child.tagName === "MARK"
      ) {
        const mark = document.createElement("mark");
        mark.textContent = child.textContent || "";
        target.append(mark);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        walk(child, target);
      }
    }
  };
  walk(source, container);
}

function isEditableElement(el) {
  if (!(el instanceof Element)) {
    return false;
  }
  const tag = el.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    el.isContentEditable
  );
}

function initSearchDialog() {
  const dialog = document.getElementById("search-dialog");
  const input = document.getElementById("search-input");
  const clearBtn = document.getElementById("search-clear");
  const closeBtn = dialog?.querySelector(".search-dialog-close");
  const statusEl = document.getElementById("search-status");
  const resultsEl = document.getElementById("search-results");

  if (
    !(dialog instanceof HTMLDialogElement) ||
    !(input instanceof HTMLInputElement) ||
    !resultsEl ||
    !statusEl
  ) {
    return;
  }

  let isComposing = false;
  let debounceTimer = 0;
  let searchSeq = 0;
  let activeIndex = -1;

  function getItems() {
    return [...resultsEl.querySelectorAll(".search-result-item")];
  }

  function setActiveIndex(nextIndex) {
    const items = getItems();
    if (!items.length) {
      return;
    }
    const clamped =
      ((nextIndex % items.length) + items.length) % items.length;
    activeIndex = clamped;
    items.forEach((item, idx) => {
      const selected = idx === clamped;
      item.classList.toggle("is-active", selected);
      item.setAttribute("aria-selected", String(selected));
      if (selected) {
        input.setAttribute("aria-activedescendant", item.id);
        item.scrollIntoView({ block: "nearest" });
      }
    });
  }

  const more = document.createElement("button");
  more.type = "button";
  more.className = "search-clear-btn";
  more.textContent = "加载更多";
  more.hidden = true;
  resultsEl.after(more);

  async function runSearch(query, seq) {
    try {
      const pf = await import("/pagefind/pagefind.js");
      if (seq !== searchSeq) return;
      const { results } = await pf.search(query);
      if (seq !== searchSeq) return;
      if (!results.length) {
        statusEl.textContent = "没有找到相关文章。";
        return;
      }
      more.onclick = () => loadBatch(results, seq);
      await loadBatch(results, seq);
    } catch (error) {
      if (seq !== searchSeq) return;
      console.error("Search failed:", error);
      statusEl.textContent = "暂时无法搜索，请稍后重试。";
    }
  }

  async function loadBatch(results, seq) {
    const loaded = resultsEl.childElementCount;
    more.disabled = true;
    statusEl.textContent = "正在加载…";
    try {
      const batch = results.slice(loaded, loaded + BATCH_SIZE);
      const items = await Promise.all(batch.map((entry) => entry.data()));
      if (seq !== searchSeq) return;

      items.forEach((item, offset) => {
        const index = loaded + offset;
        const link = document.createElement("a");
        link.id = `search-option-${index}`;
        link.className = "search-result-item";
        link.setAttribute("role", "option");
        link.setAttribute("aria-selected", "false");
        link.href = item.url;

        const head = document.createElement("div");
        head.className = "search-result-head";
        const title = document.createElement("span");
        title.className = "search-result-title";
        title.textContent = item.meta?.title || item.url;
        head.append(title);

        link.append(head);

        if (item.excerpt) {
          const excerpt = document.createElement("p");
          excerpt.className = "search-result-excerpt";
          appendSafeExcerpt(excerpt, item.excerpt);
          link.append(excerpt);
        }

        resultsEl.append(link);
      });
      const count = resultsEl.childElementCount;
      more.textContent = "加载更多";
      more.hidden = count >= results.length;
      statusEl.textContent = more.hidden
        ? `找到 ${count} 篇文章`
        : `共 ${results.length} 篇，已显示 ${count} 篇`;
      if (loaded) input.focus({ preventScroll: true });
      setActiveIndex(loaded);
    } catch (error) {
      if (seq !== searchSeq) return;
      console.error("Search results failed:", error);
      statusEl.textContent = "加载失败，请重试。";
      more.hidden = false;
      more.textContent = "重试";
    } finally {
      if (seq === searchSeq) more.disabled = false;
    }
  }

  function scheduleSearch() {
    const seq = ++searchSeq;
    window.clearTimeout(debounceTimer);
    more.hidden = true;
    more.onclick = null;
    more.textContent = "加载更多";
    resultsEl.replaceChildren();
    activeIndex = -1;
    input.removeAttribute("aria-activedescendant");
    const query = input.value.trim();
    if (clearBtn) clearBtn.hidden = !input.value;
    statusEl.textContent = "";
    if (!query || isComposing || !dialog.open) return;
    statusEl.textContent = "正在搜索…";
    debounceTimer = window.setTimeout(() => runSearch(query, seq), DEBOUNCE_MS);
  }

  function openDialog() {
    document.documentElement.classList.add("search-dialog-open");
    dialog.showModal();
    input.focus();
    input.select();
    scheduleSearch();
  }

  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    document.documentElement.classList.remove("search-dialog-open");
    isComposing = false;
    scheduleSearch();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  closeBtn?.addEventListener("click", () => dialog.close());
  clearBtn?.addEventListener("click", () => {
    input.value = "";
    scheduleSearch();
    input.focus();
  });

  input.addEventListener("compositionstart", () => {
    isComposing = true;
    scheduleSearch();
  });
  input.addEventListener("compositionend", () => {
    isComposing = false;
    scheduleSearch();
  });
  input.addEventListener("input", scheduleSearch);
  input.addEventListener("keydown", (event) => {
    if (isComposing || event.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex(activeIndex + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(activeIndex - 1);
    } else if (event.key === "Enter") {
      const items = getItems();
      const active = items[activeIndex];
      if (active) {
        event.preventDefault();
        active.click();
      }
    }
  });

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const trigger = target.closest("[data-search-trigger]");
    if (trigger) {
      event.preventDefault();
      openDialog();
    }
  });

  document.addEventListener("keydown", (event) => {
    const isK = event.key.toLowerCase() === "k";
    if ((event.ctrlKey || event.metaKey) && isK) {
      event.preventDefault();
      if (dialog.open) {
        dialog.close();
      } else {
        openDialog();
      }
      return;
    }
    if (
      event.key === "/" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !dialog.open &&
      !isEditableElement(document.activeElement)
    ) {
      event.preventDefault();
      openDialog();
    }
  });
}

initSearchDialog();
