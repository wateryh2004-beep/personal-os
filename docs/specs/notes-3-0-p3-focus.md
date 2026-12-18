# Notes P3.4 — 真·全屏专注与沉浸式写作（「思想录入机」）

状态：本地重构实现中，待桌面/移动端渲染验收与后续评审。

- **真·全电脑屏幕全屏（OS Fullscreen）**：点击「全屏」（或快捷键 `⌘⇧F` / `Ctrl+Shift+F`）直接调用浏览器原生 Fullscreen API（`requestFullscreen()`，兼容 Safari `webkitRequestFullscreen()`），占满整块物理屏幕并自动切入纯净沉浸写作态；仅当浏览器策略或宿主环境拒绝原生 Fullscreen 时，才优雅降级为全视口 `fixed inset-0`。
- **无损状态衔接**：监听 `fullscreenchange`、`webkitfullscreenchange` 与 `Escape`，退出后无缝恢复原工作区并归还焦点至触发入口。全过程仍是同一个 CodeMirror 实例，正文、草稿、标题、修订号、Undo/Redo 栈、选区及滚动状态永不重建；阅读态入全屏会自动切至编辑态。
- **三档景深聚焦与打字机滚动**：支持「全文 / 段焦（非当前段降至约 0.34 透明度）/ 深焦（非当前段降至约 0.15 并轻微柔焦）」，在段焦、深焦及全屏态启用柔和打字机居中滚动（尊重 `prefers-reduced-motion`）。
- **打字自动淡隐与心流光丝**：连续敲字时顶部控制条自动淡隐，移动鼠标或悬停/聚焦即刻浮现；底部以 2px 松绿心流光丝与极轻字数/同步状态替代旧版 IDE 行列状态栏。
- **三档纸面氛围**：支持暖白棉纸（`#FAF8F3`）、柔米纸感（`#F5EFE4`）与深夜墨纸（`#171B19`）三档切换并持久化至 `localStorage`，不改动任何数据库表或 Markdown 源码契约。
