/**
 * 全站基础交互入口（经 Hugo js.Build 编译为 ESM）。
 */
import { initTheme } from "./site/theme.js";
import { initNavigation } from "./site/navigation.js";
import { initScrollUI } from "./site/scroll-ui.js";

initTheme();
initNavigation();
initScrollUI();
