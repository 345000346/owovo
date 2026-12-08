/**
 * 文章页与带目录普通页交互入口（经 Hugo js.Build 编译为 ESM）。
 */
import { initTocSpy } from "./modules/toc-spy.js";
import { initCodeCopy } from "./modules/code-copy.js";
import { initLightbox } from "./modules/lightbox.js";
import { initSearchHighlight } from "./modules/search-highlight.js";

initTocSpy();
initCodeCopy();
initLightbox();
initSearchHighlight();
