/**
 * 全站命令面板式搜索（基于 Pagefind Core API，零 Svelte 运行时负担）：
 * - 首次打开时动态加载 /pagefind/pagefind.js，支持按标签筛选与结果摘要高亮。
 * - 支持 Ctrl/Cmd+K、非输入态 /、[data-search-trigger]、以及 /#search 哈希深链。
 * - 完整处理中文 IME 输入组合、防抖与竞态保护，提供完整 ARIA combobox/listbox 键盘导航。
 */
const PAGEFIND_MODULE_URL = "/pagefind/pagefind.js";
const SEARCH_HASH = "#search";
const MAX_RESULTS = 12;
const MAX_FILTER_TAGS = 8;
const DEBOUNCE_MS = 180;

const QUICK_ACTIONS = [
  { label: "文章归档", meta: "/archives/", href: "/archives/" },
  { label: "标签索引", meta: "/tags/", href: "/tags/" },
  { label: "想法", meta: "/ideas/", href: "/ideas/" },
  { label: "关于我", meta: "/about/", href: "/about/" },
  { label: "切换配色主题", meta: "浅色 / 深色 / 系统", action: "toggle-theme" },
];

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

function buildHighlightHref(rawUrl, query) {
  const trimmed = query.trim();
  if (!trimmed) {
    return rawUrl;
  }
  try {
    const url = new URL(rawUrl, window.location.origin);
    url.searchParams.set("hl", trimmed);
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return rawUrl;
  }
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
  const filtersEl = document.getElementById("search-filters");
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

  let pagefind = null;
  let pagefindPromise = null;
  let activeTag = "";
  let isComposing = false;
  let debounceTimer = 0;
  let searchSeq = 0;
  let activeIndex = -1;
  let lastTrigger = null;

  async function ensurePagefind() {
    if (pagefind) {
      return pagefind;
    }
    if (!pagefindPromise) {
      pagefindPromise = import(PAGEFIND_MODULE_URL)
        .then(async (mod) => {
          if (typeof mod.init === "function") {
            await mod.init();
          }
          pagefind = mod;
          return mod;
        })
        .catch((error) => {
          pagefindPromise = null;
          throw error;
        });
    }
    return pagefindPromise;
  }

  function getItems() {
    return [...resultsEl.querySelectorAll(".search-result-item")];
  }

  function setActiveIndex(nextIndex) {
    const items = getItems();
    if (!items.length) {
      activeIndex = -1;
      input.removeAttribute("aria-activedescendant");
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

  function renderQuickActions() {
    resultsEl.textContent = "";
    statusEl.textContent = "";
    const label = document.createElement("div");
    label.className = "search-group-label";
    label.textContent = "快捷跳转";
    resultsEl.append(label);

    QUICK_ACTIONS.forEach((action, index) => {
      const el = action.href
        ? document.createElement("a")
        : document.createElement("button");
      el.id = `search-option-${index}`;
      el.className = "search-result-item";
      el.setAttribute("role", "option");
      el.setAttribute("aria-selected", "false");
      if (action.href) {
        el.setAttribute("href", action.href);
      } else {
        el.setAttribute("type", "button");
        el.dataset.searchAction = action.action;
      }

      const head = document.createElement("div");
      head.className = "search-result-head";
      const title = document.createElement("span");
      title.className = "search-result-title";
      title.textContent = action.label;
      const meta = document.createElement("span");
      meta.className = "search-result-meta";
      meta.textContent = action.meta;
      head.append(title, meta);
      el.append(head);
      resultsEl.append(el);
    });
    setActiveIndex(0);
  }

  async function renderFilters() {
    if (!filtersEl || filtersEl.dataset.loaded === "true") {
      return;
    }
    try {
      const pf = await ensurePagefind();
      if (typeof pf.filters !== "function") {
        return;
      }
      const allFilters = await pf.filters();
      const tagMap = allFilters?.["标签"];
      if (!tagMap || typeof tagMap !== "object") {
        return;
      }
      const entries = Object.entries(tagMap)
        .sort((a, b) => b[1] - a[1])
        .slice(0, MAX_FILTER_TAGS);
      if (!entries.length) {
        return;
      }

      filtersEl.textContent = "";
      for (const [tag, count] of entries) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "search-filter-btn";
        btn.dataset.filterTag = tag;
        btn.setAttribute("aria-pressed", String(activeTag === tag));
        btn.textContent = `#${tag} (${count})`;
        filtersEl.append(btn);
      }
      filtersEl.hidden = false;
      filtersEl.dataset.loaded = "true";
    } catch {
      // 本地 dev 未构建 Pagefind 时静默跳过筛选条
    }
  }

  async function runSearch() {
    const query = input.value.trim();
    if (clearBtn) {
      clearBtn.hidden = !query && !activeTag;
    }

    if (!query && !activeTag) {
      renderQuickActions();
      return;
    }

    const currentSeq = ++searchSeq;
    statusEl.textContent = "正在搜索…";

    try {
      const pf = await ensurePagefind();
      const options = activeTag ? { filters: { 标签: activeTag } } : {};
      const response = await pf.search(query || null, options);
      if (currentSeq !== searchSeq) {
        return;
      }

      const rawResults = response?.results || [];
      if (!rawResults.length) {
        statusEl.textContent = activeTag
          ? `标签「${activeTag}」下未找到匹配文章。`
          : "没有找到相关文章。";
        resultsEl.textContent = "";
        const empty = document.createElement("p");
        empty.className = "search-empty";
        empty.textContent = "换个关键词试试，或点击上方标签筛选浏览。";
        resultsEl.append(empty);
        setActiveIndex(-1);
        return;
      }

      const slice = rawResults.slice(0, MAX_RESULTS);
      const items = await Promise.all(slice.map((entry) => entry.data()));
      if (currentSeq !== searchSeq) {
        return;
      }

      statusEl.textContent = activeTag
        ? `在标签「${activeTag}」中找到 ${rawResults.length} 篇文章`
        : `共找到 ${rawResults.length} 篇相关文章`;

      resultsEl.textContent = "";
      items.forEach((item, index) => {
        const link = document.createElement("a");
        link.id = `search-option-${index}`;
        link.className = "search-result-item";
        link.dataset.searchResult = "post";
        link.setAttribute("role", "option");
        link.setAttribute("aria-selected", "false");
        link.href = buildHighlightHref(item.url, query);

        const head = document.createElement("div");
        head.className = "search-result-head";
        const title = document.createElement("span");
        title.className = "search-result-title";
        title.textContent = item.meta?.title || item.url;
        head.append(title);

        if (item.meta?.date) {
          const date = document.createElement("span");
          date.className = "search-result-meta";
          date.textContent = item.meta.date;
          head.append(date);
        }

        link.append(head);

        if (item.excerpt) {
          const excerpt = document.createElement("p");
          excerpt.className = "search-result-excerpt";
          appendSafeExcerpt(excerpt, item.excerpt);
          link.append(excerpt);
        }

        resultsEl.append(link);
      });
      setActiveIndex(0);
    } catch (error) {
      if (currentSeq !== searchSeq) {
        return;
      }
      console.error("Search failed:", error);
      statusEl.textContent = "搜索索引未就绪，请先运行 npm run build 或 npm run preview。";
      resultsEl.textContent = "";
      setActiveIndex(-1);
    }
  }

  function scheduleSearch() {
    window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(runSearch, DEBOUNCE_MS);
  }

  function openDialog(trigger = null) {
    if (dialog.open) {
      input.focus();
      return;
    }
    lastTrigger = trigger || document.activeElement;
    document.documentElement.classList.add("search-dialog-open");
    dialog.showModal();
    if (window.location.hash !== SEARCH_HASH) {
      history.replaceState(null, "", `${window.location.pathname}${window.location.search}${SEARCH_HASH}`);
    }
    input.focus();
    input.select();
    renderFilters();
    if (input.value.trim() || activeTag) {
      runSearch();
    } else {
      renderQuickActions();
    }
  }

  function cleanupClosedDialog() {
    document.documentElement.classList.remove("search-dialog-open");
    if (window.location.hash === SEARCH_HASH) {
      history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    }
    if (lastTrigger instanceof HTMLElement && lastTrigger.isConnected) {
      lastTrigger.focus();
    }
    lastTrigger = null;
  }

  function closeDialog() {
    if (!dialog.open) {
      return;
    }
    dialog.close();
    cleanupClosedDialog();
  }

  dialog.addEventListener("close", cleanupClosedDialog);

  // 点击背景关闭
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      closeDialog();
    }
  });

  if (closeBtn) {
    closeBtn.addEventListener("click", closeDialog);
  }

  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      input.value = "";
      activeTag = "";
      filtersEl
        ?.querySelectorAll(".search-filter-btn")
        .forEach((btn) => btn.setAttribute("aria-pressed", "false"));
      runSearch();
      input.focus();
    });
  }

  if (filtersEl) {
    filtersEl.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const btn = target.closest(".search-filter-btn");
      if (!(btn instanceof HTMLButtonElement)) {
        return;
      }
      const tag = btn.dataset.filterTag || "";
      activeTag = activeTag === tag ? "" : tag;
      filtersEl
        .querySelectorAll(".search-filter-btn")
        .forEach((item) =>
          item.setAttribute(
            "aria-pressed",
            String(item.dataset.filterTag === activeTag),
          ),
        );
      runSearch();
      input.focus();
    });
  }

  resultsEl.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const actionBtn = target.closest("[data-search-action]");
    if (actionBtn instanceof HTMLElement) {
      if (actionBtn.dataset.searchAction === "toggle-theme") {
        closeDialog();
        document.getElementById("theme-switcher")?.click();
      }
    }
  });

  input.addEventListener("compositionstart", () => {
    isComposing = true;
  });

  input.addEventListener("compositionend", () => {
    isComposing = false;
    scheduleSearch();
  });

  input.addEventListener("input", () => {
    if (!isComposing) {
      scheduleSearch();
    }
  });

  dialog.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex(activeIndex + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(activeIndex - 1);
    } else if (event.key === "Enter" && !isComposing) {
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
      openDialog(trigger);
    }
  });

  document.addEventListener("keydown", (event) => {
    const isK = event.key.toLowerCase() === "k";
    if ((event.ctrlKey || event.metaKey) && isK) {
      event.preventDefault();
      if (dialog.open) {
        closeDialog();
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

  window.addEventListener("hashchange", () => {
    if (window.location.hash === SEARCH_HASH) {
      openDialog();
    } else if (dialog.open) {
      closeDialog();
    }
  });

  if (window.location.hash === SEARCH_HASH) {
    openDialog();
  }
}

initSearchDialog();
