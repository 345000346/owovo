/**
 * 文章页 ?hl= 搜索关键词高亮：
 * - 优先使用零 DOM 侵入的 CSS Custom Highlight API（::highlight(search-hit)）；
 * - 不支持时优雅回退为 <mark class="search-highlight"> 包裹。
 * - 在正文上方提供可一键「清除高亮」的轻量提示条，并滚入首处命中。
 */
import { prefersReducedMotion } from "../lib/motion.js";

const HIGHLIGHT_NAME = "search-hit";
const IGNORED_SELECTOR = ".ln, .code-block-header, .heading-anchor, button, script, style, svg";

function tokenizeQuery(raw) {
  const cleaned = raw.trim();
  if (!cleaned) {
    return [];
  }
  const parts = cleaned
    .split(/\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return [...new Set([cleaned, ...parts])].sort((a, b) => b.length - a.length);
}

function collectTextNodes(root) {
  const nodes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.trim()) {
        return NodeFilter.FILTER_REJECT;
      }
      const parent = node.parentElement;
      if (!parent || parent.closest(IGNORED_SELECTOR)) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let current = walker.nextNode();
  while (current) {
    nodes.push(current);
    current = walker.nextNode();
  }
  return nodes;
}

function findMatches(textNodes, terms) {
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(escaped.join("|"), "gi");
  const hits = [];

  for (const node of textNodes) {
    const value = node.nodeValue || "";
    regex.lastIndex = 0;
    let match = regex.exec(value);
    while (match) {
      if (match[0].length > 0) {
        hits.push({
          node,
          start: match.index,
          end: match.index + match[0].length,
        });
      }
      match = regex.exec(value);
    }
  }
  return hits;
}

function scrollToRange(range) {
  const target =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? range.startContainer
      : range.startContainer.parentElement;
  if (target instanceof HTMLElement) {
    target.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "center",
    });
  }
}

export function initSearchHighlight() {
  const params = new URLSearchParams(window.location.search);
  const query = (params.get("hl") || "").trim();
  if (!query) {
    return;
  }

  const prose = document.querySelector(".prose");
  if (!prose) {
    return;
  }

  const terms = tokenizeQuery(query);
  if (!terms.length) {
    return;
  }

  const hits = findMatches(collectTextNodes(prose), terms);
  if (!hits.length) {
    return;
  }

  const supportsCustomHighlight =
    typeof CSS !== "undefined" &&
    "highlights" in CSS &&
    typeof window.Highlight === "function";

  let firstRange = null;
  const createdMarks = [];

  if (supportsCustomHighlight) {
    const ranges = hits.map(({ node, start, end }) => {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      return range;
    });
    CSS.highlights.set(HIGHLIGHT_NAME, new window.Highlight(...ranges));
    firstRange = ranges[0];
  } else {
    // 倒序包裹避免修改前序节点偏移量
    for (let index = hits.length - 1; index >= 0; index -= 1) {
      const { node, start, end } = hits[index];
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      const mark = document.createElement("mark");
      mark.className = "search-highlight";
      range.surroundContents(mark);
      createdMarks.push(mark);
    }
    const firstMark = createdMarks[createdMarks.length - 1];
    if (firstMark) {
      const range = document.createRange();
      range.selectNode(firstMark);
      firstRange = range;
    }
  }

  prose.dataset.searchHitCount = String(hits.length);

  // 提示条 + 一键清除高亮
  const banner = document.createElement("div");
  banner.className = "search-hit-banner";
  banner.setAttribute("role", "status");

  const text = document.createElement("span");
  text.textContent = `已高亮关键词「${query}」，共找到 ${hits.length} 处匹配。`;

  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "search-hit-clear";
  clearBtn.textContent = "清除高亮";
  clearBtn.addEventListener("click", () => {
    if (supportsCustomHighlight) {
      CSS.highlights.delete(HIGHLIGHT_NAME);
    } else {
      for (const mark of createdMarks) {
        if (mark.parentNode) {
          mark.replaceWith(document.createTextNode(mark.textContent || ""));
        }
      }
    }
    delete prose.dataset.searchHitCount;
    banner.remove();
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.delete("hl");
    history.replaceState(null, "", `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
  });

  banner.append(text, clearBtn);
  prose.parentElement?.insertBefore(banner, prose);

  if (firstRange) {
    scrollToRange(firstRange);
  }
}
