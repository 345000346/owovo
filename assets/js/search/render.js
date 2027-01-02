/** 搜索结果 DOM 渲染：安全处理摘要高亮并保持 combobox/listbox 语义。 */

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

function createResultItem(item, index) {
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

  return link;
}

export function appendResultItems(container, items, startIndex = 0) {
  const fragment = document.createDocumentFragment();
  items.forEach((item, offset) => {
    fragment.append(createResultItem(item, startIndex + offset));
  });
  container.append(fragment);
}
