# Steampy 用户脚本 UI 开发经验

围绕「满减挂单」与「捡漏扫描」两轮重构（2026-12）沉淀的经验。同类「列表扫描」功能出现时先读本文。

## 架构

- **重复 UI 必须抽共享组件**：两个扫描模式曾各自 600+ 行几乎相同的面板/标记/表格代码，任何 UI 调整都要改两处。对策是 `src/lib/steampy/steampy-plus-scan-panel.js`：`createScanPanel`（列定义驱动的表格 + 进度行 + 筛选复选框）、`renderScanMarker`、`appendGameLinks`、共享排序控制器 `createSortController`、`appendTrackerActions`、`steamRatingLabel`。
- **列定义驱动**：`columns: [{label, key, title}]`，表头、排序参数、tooltip 全部来自定义；新增功能只需传不同列集。
- **markers 用独立 data 属性**：`data-steam-py-plus-lowest-price` 与 `data-steam-py-plus-bargain` 分开，清除时互不误伤；只共享渲染 helper。
- **行为差异参数注入**：`gameTracker`、限流检测等按功能参数传入共享 helper，无该能力时安全降级。
- **依赖注入注意创建顺序**：`gameTracker` 在 `steampy-plus.js` 中声明晚于 `lowestListingPrice`，曾导致控制器参数虽已声明但组装处漏传、按钮不渲染。共享依赖先创建，需要它的控制器后创建。

## 行为契约

- **筛选必须逐行生效**：「仅显示可用/命中」这类开关如果在每行渲染后立即 `applyFilter()`，而不是等整轮查询结束才应用，扫描中途/中断时用户看到的结果才符合预期。
- **跨页去重用 `seenGameIds`**：keyHot 翻页存在同一游戏重出现，按 `gameIdOf(game)`（`id ?? gameId`）跳过；游戏条目用 `{game, cardIndex}` 保存卡片索引，跨页游戏 cardIndex 为 -1，不打卡片标记。
- **关闭即停要覆盖每个请求入口**：`AbortController` 传入所有请求（getOne、listSale、keyHot 翻页）。曾漏掉 `fetchKeySaleList` 的 signal，关闭后挂单请求仍在飞。
- **请求缓存放客户端层**：`xboot-client.js` 用 GM 存储（`GM_getValue/GM_setValue`，无注入时降级）按 `region:gameId` 缓存 getOne 详情与 listSale 挂单，TTL 60 分钟；`signal` 被 abort 时不写缓存。注意 listSale 变化快，TTL 需要用户可感知的权衡。

## 构建/lint 陷阱

- **minify 会删除注释**：空 `catch {}`（或只含注释的 catch）触发 `lint-built.cjs` 的 `no-empty` error。catch 里必须有真实语句（`return;` / `return null;`）。
- **lint 双轨**：`node scripts/userscripts/lint.cjs` 查 `src/`，`lint-built.cjs` 查根目录产物；改了源码必须重新 `build-userscripts.mjs` 再查产物。
- **CRLF 噪音文件**：`greenmangaming-bundle-claim`、`keylol_to_steampy_price`、`planetplay-order-keys`、`snokwo` 构建后反复被标记 LF→CRLF，`git restore` 还原即可，不要提交；`steampy.user.js` 产物的真实改动要提交。
- **版本号**：每次提交同步更新 `src/userscripts/steampy.user.js` 的 `@version`（`1.1.0.YYYYMMDDHHmm`）再构建。

## 浏览器验证（脚本未注入时）

ScriptCat 扩展未接管页面时的注入配方：script 标签依次加载 jQuery（cdnjs 3.3.1）+ `https://scriptcat.org/lib/637/1.4.8/ajaxHooker.js` + `lib/513/2.1.0/ElementGetter.js` + `lib/532/1.0.2/ajax.js`，再模拟 `GM_getValue/GM_setValue/GM_registerMenuCommand/GM_notification/GM_xmlhttpRequest`（XHR 实现，返回 `{abort}`），最后用 `evaluate_script` 的 `sourcePath` 指向 `steampy.user.js` 注入。
排查接口可用页面 XHR + `accesstoken` header（token 在 `localStorage.accessToken`）；`fetch()` 会因 CORS 失败，必须用 XHR。测试控制在 2 页左右，别一次扫 20 页（浪费请求、易风控）。

## 交互偏好

- 参数弹层支持回车确认开始（`dialog.addEventListener("keydown")`，`event.key === "Enter"`，`preventDefault()` 防止换行）。
- 同类功能的 UI要对齐：列排序、评价列、Steam 链接 visited 灰色（`.steamPyPlusVisitedSteamLink` + `:visited` 样式）、忽略/已有标记（共享 gameTracker）、进度条 emoji+着色，统一后不再出现"这个功能有那个功能没有"。