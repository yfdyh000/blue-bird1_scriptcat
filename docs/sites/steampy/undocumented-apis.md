# SteamPy 未收录 API

网页版可见但 API 尚未完全探索或未收录的 SteamPy 功能。

## 已发现但未深入

### 求购列表

`GET /xboot/wantKeyOrder/gamePage?pageNumber=1&pageSize=10&sort=&order=desc`

返回求购订单列表，每条含 `steamGame`（游戏信息）、`txPrice`（求购价）、`tx`（求购数量）。与在架售卖列表（`steamGame/keyHot`）方向相反，是买家挂出的求购单。

- 响应结构：`result.content[]`，Spring 分页字段（`totalPages`/`totalElements` 等）。
- `sort` 参数支持情况未验证（页面默认 `sort=`，可能按时间倒序）。
- 未探索：是否支持按价格、游戏名等排序。

### 停售列表

`GET /xboot/prkGame/keyHot?pageNumber=1&pageSize=10&createTime=asc`

当前返回空（`content: []`，`totalElements: 0`）。可能是已停售/下架的游戏分类，或需要特定条件才有数据。

- 参数 `createTime=asc` 为页面默认值，未验证其他排序。

### 支付宝促销

`GET /xboot/steamCommon/aliPayPromoPc`

当前返回空字符串。可能用于支付宝满减活动信息，有活动时返回促销配置。未验证活动期间的响应结构。

## 未发现 API

### 最新求购

页面 tab「求购CDKey」可能使用独立接口或 `wantKeyOrder/gamePage` 的 `sort` 参数变体。未验证。

### steampy 收藏夹

网页版买家页面未发现收藏夹/心愿单 UI。猜测 API 路径（`steamGame/favorite`、`user/favorite` 等）均返回 401（令牌失效时无法确认是路径错误还是需登录）。需登录后探索。

### 其他可能存在的 API

- `/xboot/steamGame/listSelf`：第一方在架列表（`cd-key-details.md` 提到 `listSelf` 用于创建时间解码，但未作为列表接口使用）。
- `/xboot/usKeySale/listSelf`：全球区第一方在架列表。
- `/xboot/steamApp/getDetail`：Steam App 详情（`cd-key-details.md` 提到返回 `steamAppDetail`）。
- `/xboot/common/plugIn/getGame`：Keylol 价格脚本使用，按 `subId`/`appId`/`type` 获取游戏价格。

## 探索限制

- steampy 登录 session 会过期，过期后无法探索需登录的 API。
- 部分 API 可能需要 Pro 会员权限或特定页面上下文才能触发。
- 网页版与 steampy app 可能使用不同 API 集合。
