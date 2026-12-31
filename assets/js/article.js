/**
 * 文章页与带目录普通页交互入口（经 Hugo js.Build 编译为 ESM）。
 */
import { initTocSpy } from "./article/toc-spy.js";
import { initCodeCopy } from "./article/code-copy.js";
import { initLightbox } from "./article/lightbox.js";

initTocSpy();
initCodeCopy();
initLightbox();
