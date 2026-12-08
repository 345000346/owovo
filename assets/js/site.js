/**
 * 全站基础交互入口（经 Hugo js.Build 编译为 ESM）。
 */
import { initTheme } from "./modules/theme.js";
import { initNavigation } from "./modules/navigation.js";
import { initScrollUI } from "./modules/scroll-ui.js";

initTheme();
initNavigation();
initScrollUI();
