# 扫码 / ISBN 查书 · 整合与上线方案

## 1. 现状梳理

### 页面（15 个）

| 链路 | 页面 | 状态 |
| --- | --- | --- |
| 买书 | `index` 首页 / `search` 搜索 / `bookDetail` 详情 / `cart` 购物车 / `checkout` 结算 / `orderList` 订单 | 可用 |
| 卖书 | `sell` 我的发布 / `publish` 发布·编辑 | 可用，**缺成色输入** |
| 求购 | `request` 求购列表 / `publishRequest` 发求购 | 可用 |
| 账户 | `profile` / `editProfile` / `verify` 身份认证 | 可用 |
| 其他 | `soldOrders` 已售 / `logs` | 可用 |

### 数据流

```text
小程序页面 → wx.cloud.callFunction
  → utils/demoService.js（转发层，按 CLOUD_TO_API 映射）
  → cloudfunctions/api（云函数中转，绕开托管网关 UA 封锁）
  → Node.js + SQLite 后端
```

### 书籍字段（后端 `POST /api/books` 已全部支持）

`title / author / isbn / publisher / edition / condition / price / originalPrice / courseCode / major / grade / description / categoryId / coverUrl / imageUrls / status / views`

### 已完成

- `GET /api/books/lookup`：本地教材索引（126 个 ISBN）→ SQLite 缓存 → ShowAPI #1626
- 发布页扫码条：`wx.scanCode` → 自动填 书名 / 作者 / 出版社 / 定价 / ISBN + 封面预览

---

## 2. 两个功能定义

| 编号 | 功能 | 现状 |
| --- | --- | --- |
| **F1** | 扫码录入：扫书背 ISBN 条码 → 查询 → 自动填表 | 已实现，缺异常态 |
| **F2** | 手动输入 ISBN → 查询 → **展示书目卡片** → 确认填入 | 未实现 |

F2 是 F1 的兜底：条码磨损、书在塑封里、用户手上只有 ISBN 时，仍能录入。

---

## 3. 距正式运营的核心缺口

| # | 缺口 | 影响 | 优先级 |
| --- | --- | --- | --- |
| 1 | 发布页无「成色」输入项（`condition` 字段在但无 UI） | 二手书最核心的信息缺失 | P0 |
| 2 | F2 未实现 | 无法扫码时只能手打全部字段 | P0 |
| 3 | 同 ISBN 重复发布无提示 | 首页/搜索出现大量重复书目 | P0 |
| 4 | `edition` 未进提交 payload | 教材版次丢失，新旧版混淆 | P0 |
| 5 | 查询无加载 / 空 / 异常态 | 用户以为卡死，重复点击 | P0 |
| 6 | 搜索不识别 ISBN | 买书无法按 ISBN 精确找版本 | P1 |
| 7 | 无内容安全校验（文字/图片） | 上线审核风险 | P1 |
| 8 | 发布成功后仅 `navigateBack` | 用户不知道书去哪了 | P1 |
| 9 | 拍照 OCR 兜底 | 有扫码 + 手输已够 | P2 |
| 10 | AI 推荐 / 地图面交 / 站内聊天 | 与核心交易无关 | 不做 |

---

## 4. MVP 范围

**做**：F1 完善 + F2 + 成色选择 + 同 ISBN 去重提示 + 三态处理 + 搜索页 ISBN 直查 + 发布后跳转
**不做**：拍照 OCR、AI 荐书、地图选点、站内聊天、支付改造、积分/评价体系

判断标准：只做「让一本二手教材能被挂出去、被搜到、被买下」必需的能力。

---

## 5. 页面 / 组件改动

| 类型 | 路径 | 改动 |
| --- | --- | --- |
| **新增组件** | `components/book-lookup-card/` | 书目卡：封面 + 书名/作者/出版社/版次/定价 + 来源标记 + 操作按钮。发布页与搜索页共用 |
| 修改 | `pages/publish/publish.wxml` | ISBN 行加「查询」按钮；接入书目卡；新增成色 picker |
| 修改 | `pages/publish/publish.js` | `lookupByInput()`、`applyLookup()`、成色选择、`edition` 写入、去重提示 |
| 修改 | `pages/publish/publish.wxss` | 书目卡容器、成色选择器、查询按钮 |
| 修改 | `pages/search/search.js` `.wxml` | 关键词为 10/13 位数字时按 ISBN 查询，展示书目卡 + 同款在售 |
| 修改 | `pages/bookDetail/bookDetail.wxml` | ISBN 做成可复制；缺版次时展示 `edition` |
| 已完成 | `utils/demoService.js` | `lookupBookByIsbn` 映射、`/assets/` 绝对化 |
| 修改 | 后端 `server/index.js` | lookup 响应补 `sellingCount`（同 ISBN 在售数） |

---

## 6. 接口与数据字段

### `GET /api/books/lookup?isbn={10|13位}`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `isbn` | string | 统一 13 位（ISBN-10 自动转换） |
| `title` | string | 书名 |
| `author` | string | 作者/主编，可能为空 |
| `publisher` | string | 出版社，可能为空 |
| `edition` | string | 版次，可能为空 |
| `price` | string | 定价，可能为空 |
| `coverUrl` | string | 封面，相对路径已由前端绝对化 |
| `summary` | string | 简介（可选，列表不展示） |
| `source` | string | `local` / `local+showapi` / `showapi` |
| `sellingCount` | number | **新增**：当前在售同款数量 |

错误码：`400` ISBN 格式/校验位错误；`404` 未收录；`500` 上游异常。

### `POST /api/books` 提交字段

现有字段不变，`formData` 增加 `edition`；`condition` 必须是后端 `CONDITIONS` 六档之一（全新 / 九成新 / 八五成新 / 八成新 / 七成新 / 六成新及以下）。

---

## 7. 主要交互流程

```mermaid
flowchart TD
    A[发布页 · 基础信息] --> B{录入方式}
    B -->|扫书背条码| C[wx.scanCode 取 ISBN]
    B -->|手动输入 ISBN| D[前端校验 10/13 位 + 校验位]
    C --> E[GET /api/books/lookup]
    D --> E
    E -->|命中| F[书目卡：封面/书名/作者/出版社/版次/定价]
    E -->|404 未收录| G[提示未收录，保留 ISBN，允许手填]
    E -->|超时/网络错| H[Toast + 重试按钮，不清空已填]
    F --> I[点「填入表单」]
    I --> J[回填 书名/作者/出版社/定价/ISBN/版次]
    J --> K[用户补：实拍图 + 成色 + 售价 + 专业 + 年级]
    K --> L[提交 POST /api/books]
    L -->|成功| M[跳转「我的发布」并刷新]
    L -->|失败| N[定位到出错字段并提示]
```

```mermaid
flowchart LR
    S[搜索页输入] --> T{10/13 位纯数字?}
    T -->|是| U[lookup 查书目]
    T -->|否| V[按关键词搜在售]
    U --> W[书目卡 + 同款在售列表]
    W --> X[点同款 → 书籍详情]
```

---

## 8. 加载 / 空 / 异常态

| 场景 | 表现 |
| --- | --- |
| 查询中 | 查询按钮转圈禁用，书目卡区域显示 2 行骨架；**禁止重复点击** |
| 首次进入 | 不显示书目卡，只显示「扫码录入」条 + ISBN 输入框 |
| 查询命中 | 书目卡展示；标注来源（本校教材 / 网络书目），让用户判断可信度 |
| 未收录（404） | 卡内提示「未收录这本书，可直接手填」；ISBN 保留；不弹失败 toast（避免误判为故障） |
| ISBN 格式错 | 输入框下方红字提示，不发请求 |
| 网络超时 | 卡内「查询失败，点此重试」；已填字段全部保留 |
| 同 ISBN 已有在售 | 书目卡下方提示「已有 N 本在售」，给「看看同款」入口；**不阻止发布** |
| 提交失败 | 保留表单与图片，定位到首个错误字段 |
| 提交中 | 按钮 loading + 禁用，防重复提交 |

---

## 9. 优先级与实现顺序

| 顺序 | 任务 | 优先级 | 预估 |
| --- | --- | --- | --- |
| 1 | 后端 lookup 补 `sellingCount` | P0 | 0.5h |
| 2 | `book-lookup-card` 组件 | P0 | 1.5h |
| 3 | 发布页：ISBN 查询按钮 + 书目卡 + 回填（含 `edition`） | P0 | 2h |
| 4 | 发布页：成色六档选择器 | P0 | 0.5h |
| 5 | 三态处理（加载/空/异常）+ 去重提示 | P0 | 1h |
| 6 | 搜索页 ISBN 直查 + 同款在售 | P1 | 1.5h |
| 7 | 发布成功跳「我的发布」 | P1 | 0.5h |
| 8 | 详情页 ISBN 可复制 + 版次展示 | P1 | 0.5h |
| 9 | 内容安全校验（`msgSecCheck`） | P1 | 2h |
| 10 | 联调 + 真机验收 | P0 | 1h |

P0 全部完成即可上线运营；P1 可在上线后一周内补。

---

## 10. 验收标准

- [ ] 扫真实教材条码，3 秒内回填书名/作者/出版社/定价，字段与实物一致
- [ ] 手动输入 13 位 ISBN（含连字符）能查到；输入 10 位 ISBN 自动转 13 位后能查到
- [ ] 输入错误校验位 → 立即红字提示，不发请求
- [ ] 查询未收录 → 明确提示可手填，ISBN 保留，不阻塞发布
- [ ] 断网查询 → 显示重试，已填内容不丢
- [ ] 同 ISBN 已有在售 → 提示数量并可跳转，仍可发布
- [ ] 成色六档必选，未选不可提交
- [ ] 发布后书籍出现在「我的发布」与首页列表，详情页 ISBN/版次正确
- [ ] 全流程无重复提交、无白屏、无未捕获报错
