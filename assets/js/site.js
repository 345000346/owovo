/**
 * 全站基础交互入口（经 Hugo js.Build 编译为 ESM）：各模块独立绑定，互不因单点失败失效。
 */
import { initTheme } from "./site/theme.js";
import { initNavigation } from "./site/navigation.js";
import { initScrollUI } from "./site/scroll-ui.js";

for (const init of [initTheme, initNavigation, initScrollUI]) {
  try {
    init();
  } catch (error) {
    console.error(`Init failed (${init.name}):`, error);
  }
}
