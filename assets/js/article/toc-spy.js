/**
 * 文章目录 ScrollSpy：
 * - 使用 IntersectionObserver 监听正文标题，告别每帧 getBoundingClientRect() 轮询。
 * - 使用 decodeURIComponent() 正确匹配中文标题锚点，并同步桌面侧栏与移动折叠目录高亮。
 * - 活跃项自动平滑滚入侧栏可视区域（scrollIntoView block: nearest）。
 */
function decodeAnchor(href) {
  if (!href || !href.startsWith("#")) {
    return "";
  }
  try {
    return decodeURIComponent(href.slice(1));
  } catch {
    return href.slice(1);
  }
}

export function initTocSpy() {
  const tocNavs = [...document.querySelectorAll(".toc")];
  if (!tocNavs.length) {
    return;
  }

  const linkMap = new Map();
  for (const nav of tocNavs) {
    for (const link of nav.querySelectorAll('a[href^="#"]')) {
      const id = decodeAnchor(link.getAttribute("href") || "");
      if (!id) {
        continue;
      }
      if (!linkMap.has(id)) {
        linkMap.set(id, []);
      }
      linkMap.get(id).push(link);
    }
  }

  const headings = [...linkMap.keys()]
    .map((id) => document.getElementById(id))
    .filter((el) => el instanceof HTMLElement);

  if (!headings.length) {
    return;
  }

  let activeId = "";

  const setActive = (nextId) => {
    if (!nextId || nextId === activeId) {
      return;
    }
    if (activeId && linkMap.has(activeId)) {
      for (const link of linkMap.get(activeId)) {
        link.classList.remove("active");
        link.removeAttribute("aria-current");
      }
    }
    activeId = nextId;
    if (linkMap.has(activeId)) {
      for (const link of linkMap.get(activeId)) {
        link.classList.add("active");
        link.setAttribute("aria-current", "location");
        if (link.closest(".toc-sidebar")) {
          link.scrollIntoView({ block: "nearest" });
        }
      }
    }
  };

  // 点击移动端折叠目录链接后自动收起 details
  const mobileDetails = document.querySelector(".toc-mobile");
  if (mobileDetails instanceof HTMLDetailsElement) {
    mobileDetails.addEventListener("click", (event) => {
      const target = event.target;
      if (target instanceof Element && target.closest('a[href^="#"]')) {
        mobileDetails.open = false;
      }
    });
  }

  if (typeof IntersectionObserver !== "function") {
    setActive(headings[0].id);
    return;
  }

  const visibleIds = new Set();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          visibleIds.add(entry.target.id);
        } else {
          visibleIds.delete(entry.target.id);
        }
      }

      if (visibleIds.size > 0) {
        const firstVisible = headings.find((h) => visibleIds.has(h.id));
        if (firstVisible) {
          setActive(firstVisible.id);
          return;
        }
      }

      // 当两个标题之间都没有标题处于观察带内时，取最后一个位于视口顶线上方的标题
      const threshold = 120;
      let passed = headings[0];
      for (const heading of headings) {
        if (heading.getBoundingClientRect().top <= threshold) {
          passed = heading;
        } else {
          break;
        }
      }
      setActive(passed.id);
    },
    {
      rootMargin: "-80px 0px -65% 0px",
      threshold: 0,
    },
  );

  for (const heading of headings) {
    observer.observe(heading);
  }
  setActive(headings[0].id);
}
