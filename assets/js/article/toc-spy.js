/**
 * 文章目录 ScrollSpy：
 * - 按标题相对阅读线的实际位置计算当前项（rAF 节流同步 scroll/resize），
 *   快速跳滚、跨节直达或页底短节均不会漏判或卡在旧标题。
 * - 点击目录链接立即高亮目标，并用 decodeURIComponent() 匹配中文锚点。
 * - 侧栏活跃项以 instant 方式滚入可视区，避免平滑滚动排队抖动及减少动态效果下的额外位移。
 */
const ACTIVE_LINE_OFFSET = 120;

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
          link.scrollIntoView({ block: "nearest", behavior: "instant" });
        }
      }
    }
  };

  const computeActiveId = () => {
    const doc = document.documentElement;
    if (
      headings.length > 1 &&
      doc.scrollHeight > doc.clientHeight && window.scrollY > 0 &&
      window.innerHeight + window.scrollY >= doc.scrollHeight - 2
    ) {
      return headings[headings.length - 1].id;
    }
    let current = headings[0];
    for (const heading of headings) {
      if (heading.getBoundingClientRect().top <= ACTIVE_LINE_OFFSET) {
        current = heading;
      } else {
        break;
      }
    }
    return current.id;
  };

  let ticking = false;
  const syncActive = () => {
    ticking = false;
    setActive(computeActiveId());
  };
  const scheduleSync = () => {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(syncActive);
    }
  };

  for (const nav of tocNavs) {
    nav.addEventListener("click", (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey ||
          event.metaKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const link = target.closest('a[href^="#"]');
      if (!link) {
        return;
      }
      const id = decodeAnchor(link.getAttribute("href") || "");
      if (linkMap.has(id)) {
        setActive(id);
        const details = nav.closest("details.toc-mobile");
        if (details) details.open = false;
      }
    });
  }

  window.addEventListener("scroll", scheduleSync, { passive: true });
  window.addEventListener("resize", scheduleSync, { passive: true });
  syncActive();
}
