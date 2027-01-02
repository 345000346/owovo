/**
 * 文章页与带目录普通页交互入口（经 Hugo js.Build 编译为 ESM）：各模块独立绑定。
 */
import { initTocSpy } from "./article/toc-spy.js";
import { initCodeCopy } from "./article/code-copy.js";
import { initLightbox } from "./article/lightbox.js";

for (const init of [initTocSpy, initCodeCopy, initLightbox]) {
  try {
    init();
  } catch (error) {
    console.error(`Init failed (${init.name}):`, error);
  }
}
