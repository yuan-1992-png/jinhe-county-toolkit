# 金河九号机补丁与扩展（支持 v1.6.4 ~ v4.3）

源自对金河县九号随身机的持续本地适配，现已支持 **`v1.6.4`、`v1.8.7`、`v1.9.3`、`v1.9.4`、`v2.0`、`v2.0-db`、`v3.3`、`v4.3`** 八个版本的模块补丁，并提供**零侵入跨端同步与酒馆代发修复扩展**、ComfyUI 工作流与合并预览工具。

## 版本支持一览

| 版本 | 补丁目录 | 说明 |
| --- | --- | --- |
| **v4.3（最新）** | [patches/v4.3/](patches/v4.3/) | 适配官方 **`v4.3`**（官方已合入 `宇宙内核` + `记忆与控制台`、`九号机记忆本与 GTA 战术地图`、`回合资料` Set 修复、`Zod` 暗线 5 轮防卡死清理及 `vibe_note`/`thread` 更新规则）：① 保留宿主侧 `phoneStorage` 异步互通与瑟瑟小手机 V1.308 双向同步（`phone-host.patch`）；② 在新版 `v4.3` `phoneHtml` 中恢复全转发模式通用「酒馆预设」UI、`pick` 测试分支与 `jinheApplySeseLines` 同步钩子（`phone-ui.patch`）；③ 保留状态栏折叠按钮、深浅色 `<select>` 适配及深灰磨砂 `灵动玻璃`（iOS 控制中心风格）/ 午夜蓝冷调 `夜幕玻璃` / `极简曜石` 3 套主题（`status-ui.patch`）；④ `[mvu_update]` 补充 `dating_count`/`partner_count`/`pregnancy_history`/`debt_status` 情史与债务字段更新提示（`worldbook-mvu.patch`）；⑤ `宇宙内核`与`记忆与控制台`支持自动复用九号随身机副 API、一键同步配置及自建/删除出行载具并同步至 GTA 地图（`universe.patch`、`memory-console.patch`）；⑥ 修复 `Zod` 在自定义地点内切换 `location_id` 时将中文 `location_name` 误覆写为英文 ID（`zod.patch`），附 `baseline.json` 校验摘要 |
| **v3.3** | [patches/v3.3/](patches/v3.3/) | 适配官方 **`v3.3`**（官方已内置应用商城 SDK v3、`县城生态引擎`、`[mvu_plot]` 深度 1 前缀缓存、状态栏 2 楼瘦身、人物删除、`sexual_history` 四分类及 `回合资料` 30s 世界书缓存读取）：① 移植适配新版 `phoneStorage` / `IndexedDB` 异步接口的瑟瑟小手机 & 九号机双向互通；② 恢复所有转发模式下可见通用「酒馆预设」下拉框及 `presetMode === 'pick'` 测试分支；③ 状态栏增强：工具栏新增「🔽 折叠角色 / ▶️ 展开角色」按钮、修复地图 `<select>` 对比度并新增「灵动玻璃（浅色 iOS 风）/ 夜幕玻璃 / 极简曜石」3 套全组件适配主题（`status-ui.patch`）；④ 修复官方 `回合资料` 中 `plotPlan.selectedPresets`（`Set`）直接调用 `.some()`/`.flatMap()` 导致的 `TypeError` 崩溃（`turn.patch`），附 `baseline.json` 校验摘要 |
| **v2.0-db** | [patches/v2.0-db/](patches/v2.0-db/) | 适配官方**九号机内置数据库版（`jinhe-phone-storage-v1` IndexedDB）**（官方已自带 `sexual_history` 修复）：① 将瑟瑟小手机 & 九号机双向互通重构适配为异步 `phoneStorage` / `IndexedDB` 接口与缓存变更通知；② 恢复所有转发模式下可见通用「酒馆预设」下拉框及 `presetMode === 'pick'` 测试分支；③ 为 `回合资料` 补充按需 `getWorldbook` 拉取 `人物档案` 条目，附 `baseline.json` 校验摘要 |
| **v2.0** | [patches/v2.0/](patches/v2.0/) | 修复 `body_profile.sexual_history`（基础/进阶/极限/情境经历）默认 `.optional()` 缺失导致 MVU `replace` 写入失败一直显示「未记录」的问题，并加固熟人重逢合并时的非空保护，附 `baseline.json` 校验摘要 |
| **v1.9.4** | [patches/v1.9.4/](patches/v1.9.4/) | 官方已合入 `scene.date` 日期追踪、`\u003c/script` 闭合转义与 `IndexedDB` 照片/主题本地存储；本补丁新增**自建地产删除联动撤回挂牌 + 钱包「撤回」按钮（修复删掉自建地产后钱包仍残留且占用重名的问题）**，并保留无限腰力与绿泡泡互通，附 `baseline.json` 校验摘要 |
| **v1.9.3** | [patches/v1.9.3/](patches/v1.9.3/) | 适配 `v1.9.3` 新版，新增自动 `YYYY-MM-DD` 日期追踪（`scene.date`），保留无限腰力、绿泡泡互通、熟人重登场与状态栏修复，附 `baseline.json` 校验摘要 |
| **v1.8.7** | [patches/v1.8.7/](patches/v1.8.7/) | 拆分可审阅的 `phone-host.patch`、`phone-ui.patch`、`zod.patch`、`turn.patch`、`status-ui.patch` 与 `baseline.json` |
| **v1.6.4** | [patches/](patches/) | 最初基线版本，配套 `scripts/apply.mjs` 一键生成合并预览 |

## 零侵入扩展（全版本通用，推荐安装）

- **[integrations/jinhe-phone-settings-sync/](integrations/jinhe-phone-settings-sync/README.md)**（SillyTavern 用户扩展，无需改动角色卡）：
  - **显式白名单 & 方案 A 凭据隔离（v2）**：仅同步外观、主题、壁纸、画风预设、TTS 元数据、自建地点、商城与接口配置（排除聊天归档与敏感凭据）；上传前及启动迁移自动剥离 `key`/`apiKey`/`token` 及 URL 内嵌凭据，仅在本地与服务端端点一致时保留本机设备密钥，并为删除操作写入 tombstone 版本标记防止旧设备上线复活已删数据。
  - **跨浏览器 / 跨设备同步（含 v4.3 IndexedDB）**：同时监听 `localStorage` 与 `v4.3` `IndexedDB`（`jinhe-phone-storage-v1`）配置变更，自动同步至酒馆服务端。
  - **本机 / 远程 API 自动分档**：`jinhe-phone-api-settings-v1` 按访问来源自动分离为 `local`（本机 `127.0.0.1`/`localhost`）与 `remote`（Tailscale/局域网远程）两套档案，互不覆盖。
  - **悬浮球位置本地隔离**：`jinhe-phone-launch-position-v1` 保留在各设备本地，避免不同屏幕分辨率错位。
  - **自动修复 `v1.8.7+` 酒馆代发报错**：自动向 `iframe[title="金河九号随身机"]` 注入父窗口 `SillyTavern` 与同步钩子，彻底解决「手机自填，由酒馆代发」报“要在酒馆里打开九号机才能用”的问题。

## 核心改动

| 模块 | 改动 |
| --- | --- |
| `v4.3` 适配要点 | 官方 `v4.3` 已正式将 `县城生态引擎` 升级为 `宇宙内核` + `记忆与控制台`，并在 `九号随身机` 内置「记忆本」与 GTA 战术地图，同时合入了 `selectedPresets` `Set` 修复、`Zod` 暗线 5 轮防卡死清理以及 `[mvu_update]` 的 `vibe_note`/`thread` 规则。本版适配保留 `phoneStorage` 异步小手机互通与全部 `v4.3` 新功能，重放通用酒馆预设 UI 并使「连接测试」与实际四条转发链路严格一致（仅真实注入预设提示词时显示已使用预设），保留状态栏深灰磨砂 `灵动玻璃` / 午夜蓝冷调 `夜幕玻璃` 等三套主题与折叠按钮，修复 `Zod` 自定义地点移动时英文 ID 覆盖中文地名（`zod.patch`），补充 `[mvu_update]` 情史/债务字段更新规则（`worldbook-mvu.patch`），在控制台与`宇宙内核`实现**整套式副 API 切换与换址/删配置缓存失效**、**自建出行载具（同步 GTA 地图）**（`universe.patch`、`memory-console.patch`），并将配套 [sese-phone-1308.js](integrations/sese-phone-1308.js) 升级为支持 `v1.6.4 ~ v4.3` 与同卡双存档隔离。 |
| `v3.3` 适配要点 | 官方 `v3.3` 已正式内置 `sexual_history` 四分类、`回合资料` `getCachedCountyWorldbook(world)` 缓存、`[mvu_plot]` 深度 1 前缀缓存、`县城生态引擎` 及状态栏 2 楼瘦身（`zod.patch` 不再需要）。本版修复官方 `回合资料` 里 `plotPlan.selectedPresets`（`Set`）直接调 `.some()`/`.flatMap()` 报错的 Bug（`turn.patch`），保留宿主侧 `phoneStorage` 异步互通适配、内嵌页通用「酒馆预设」UI 与测试分支，并在状态栏新增「🔽 折叠角色 / ▶️ 展开角色」开关、地图下拉框对比度修复以及「灵动玻璃（浅色 iOS 风）/ 夜幕玻璃 / 极简曜石」3 套主题。 |
| 九号机数据库版适配（`v2.0-db`） | 官方新版将小手机存储从 `localStorage` 全量迁入 `IndexedDB`（`jinhe-phone-storage-v1`）：① 宿主侧瑟瑟小手机互通改用 `phoneStorage.getItem` / `setItem`、切换聊天自动 `preparePhoneStorage` 预加载，并在 `updateCache` 写入时递增 `syncArchiveVersion`；② 内嵌页 `importJinheSeseLines` 适配异步 `await save()`；③ 恢复非 `host` 模式下通用「酒馆预设」下拉框；④ `回合资料` 通过 `getWorldbook` 按需读取预设人物 `SFW`/`NSFW` 档案。 |
| 分类性经历修复（`v2.0`） | 修复 `BodyProfileSchema.sexual_history`（`basic` / `advanced` / `extreme` / `special`）因 `.optional()` 在新角色出场时不存在，导致 AI 输出 `op: "replace"` 被 MVU 静默丢弃、长期显示「未记录」的问题：① 在 `Zod` 中移除 `.optional()`，默认初始化为空字符串字段；② 熟人重逢合并时仅用非空字符串覆盖旧值，防止空串冲掉已有经历。 |
| 自建地产删除与挂牌撤回（`v1.9.4`） | 修复地图删除自建地点时未清理 MVU `state.player.custom_property_offers[id]` 导致钱包残留及新建同名报「同名物业已登记」的问题：① `Zod` 新增 `unregister-property` action（仅撤回未买断挂牌，已买断自有物业受保护）；② 宿主层 `savedPhoneActions` 加入 `'unregister-property'` 确保同步落盘；③ 地图 `removeCustomPlace` 删除前自动调用撤回并加防连点保护；④ 钱包「可买断物业」列表为 `custom_*` 挂牌新增「撤回」按钮，支持一键清理历史残留并同步刷新背景地图页。 |
| 自动日期追踪（`v1.9.3` / `v1.9.4` 官方已合入） | 以 `2026-01-02`（第 1 天，周五）为基准，在 `Zod` 回合结算时自动计算并推进 `scene.date`（`YYYY-MM-DD`），即使跨越多周也不会重复；同步注入回合资料提示词（方便台账直接读取，无需依赖正文时间锚点），并在同楼层状态栏、九号机主页/顶栏与金手指日期选择器中完整显示和联动修改。 |
| 聊天模型 | 九号机单独配置 OpenAI 兼容地址、密钥和模型，可经酒馆后端转发。所选酒馆预设的已启用提示词会加入请求。 |
| 绿泡泡 | 私聊记录支持逐条删除和清空。可选适配瑟瑟小手机 V1.308，在同一份金河聊天内同步唯一匹配的好友和每个会话最近 250 条文字或语音转写。 |
| 消息时间与性能 | 绿泡泡按剧情时间显示。双端已有对应记录时按消息 ID 补时间。空闲时只检查变化，滚出屏幕的金河县状态栏暂停定时扫描。 |
| 熟人重新登场 | 保留新写入的心声、穿搭、姿势和反应，工作、收入、日常、可约按字段更新，缺省时沿用档案。 |
| 台账生日（可选） | 限这张卡，AI 填表保留已登记的生日。首次入表时有剧情日期及 MVU 年龄就校准年份，手动编辑仍可用。 |
| 钱包 | 普通付款即时保存，保存失败后用同一请求重试时防止重复扣款。付款可识别唯一匹配的收款人姓名，拒绝原因显示在钱包。已加微信的好友可收异地私聊红包。 |
| 腰力 | 九号机显示 `∞`，MVU 存储用固定整数 `100`，正文指令和世界书规则同步调整。 |
| 楼层状态栏 | `<StatusPlaceHolderImpl/>` 标出状态栏位置，角色脚本挂载面板。状态栏读取当前楼层、当前回答版本的 MVU 变量，变更后自动刷新；`v3.3` 支持一键折叠角色区、深浅色下拉框适配及 7 套主题切换（含深灰石墨磨砂「灵动玻璃」、「夜幕玻璃」、「极简曜石」）。 |
| 生图渠道 | 接柏宝绘公开接口，也可独立配置 ComfyUI。按工作流加载节点筛选模型，快速测试使用小图和最多四步。 |
| 生图用途 | 衣柜和自拍可用各自独立的剑侠 Krea2 工作流。衣柜生成无模特平铺图，自拍和试穿保留人物工作流。 |
| 任务提示词 | 六类用途覆盖角色立绘、正文插图、衣柜单品、衣柜套装、地图场景和物品总览。可选中文自然语言、英文自然语言或英文标签。 |

## 审阅位置

- **v4.3（最新）**：`patches/v4.3/`（`phone-host.patch`、`phone-ui.patch`、`status-ui.patch`、`zod.patch`、`worldbook-mvu.patch`、`universe.patch`、`memory-console.patch`、`baseline.json`）
- **v3.3**：`patches/v3.3/`（`phone-host.patch`、`phone-ui.patch`、`status-ui.patch`、`turn.patch`、`baseline.json`）
- **v2.0-db**：`patches/v2.0-db/`（`phone-host.patch`、`phone-ui.patch`、`turn.patch`、`baseline.json`）
- **v2.0**：`patches/v2.0/`（`zod.patch`、`baseline.json`）
- **v1.9.4**：`patches/v1.9.4/`（`phone-host.patch`、`phone-ui.patch`、`zod.patch`、`turn.patch`、`baseline.json`）
- **v1.9.3**：`patches/v1.9.3/`（`phone-host.patch`、`phone-ui.patch`、`zod.patch`、`turn.patch`、`status-ui.patch`、`baseline.json`）
- **v1.8.7**：`patches/v1.8.7/`（同上结构）
- **v1.6.4**：[手机宿主](patches/phone-host.patch)、[手机页面](patches/phone-ui.patch)、[MVU Zod](patches/zod.patch)、[回合脚本](patches/turn.patch)、[状态栏刷新补丁](patches/status-ui.patch)与[世界书改动](docs/worldbook.md)
- **扩展与联动组件**：
  - [九号机设置跨端同步扩展](integrations/jinhe-phone-settings-sync/README.md)（零侵入，全版本通用）
  - [状态栏挂载脚本](integrations/status-host.js)
  - [瑟瑟小手机适配器](integrations/sese-phone-1308.js)（依赖 V1.308 维护版）
  - [衣柜工作流](workflows/jianxia-wardrobe-api.json)与[自拍工作流](workflows/jianxia-selfie-api.json)（ComfyUI API 格式，沿用剑侠整合包布局）

## 生成合并预览（v1.6.4 自动化脚本）

需要 Node.js 和 Git。输入原版 v1.6.4 的 JSON 格式角色卡：

```sh
node scripts/apply.mjs original-card.json preview
```

若有单独加载的世界书，可同时生成改后的世界书：

```sh
node scripts/apply.mjs original-card.json preview --world original-world.json
```

输出为新的 JSON 角色卡。工具校验原版三个脚本和状态栏规则的摘要，再应用补丁。`v1.8.7` / `v1.9.3` / `v1.9.4` / `v2.0` / `v2.0-db` / `v3.3` / `v4.3` 可直接按 `patches/<版本>/` 对应补丁审阅并合并。

仓库的六类生图任务使用同一用途和输出协议的兼容模板。通过 `--task-prompts own-templates.json` 可传入自有模板，结构见[模板样例](integrations/task-prompts.json)。

可选参数 `--sese-phone original-sese.script.json` 可为 V1.308 维护版的单脚本 JSON 导出生成适配副本；`--sese-ledger original-ledger.script.json` 可生成带生日保护的台账脚本。

## 验证

- `v4.3` 适配脚本与正则（`MVU`、`Zod`、`回合资料`、`九号随身机`、`宇宙内核`、`记忆与控制台`、`phoneHtml` 内嵌 `<script>`、`同楼层状态栏` 内嵌 `<script>`）已全部通过 `node --check` 与 Playwright 无头 Edge 冒烟验证（`iosglass` / `glass3d` 主题在深浅双底板 161 项文本 WCAG AA 4.5 零警告），并通过副 API 整套凭据隔离、预设测试链一致性、`sese-phone-1308` 多版本/双存档隔离自动化测试与 Codex 复审；确认九号机新版「记忆本」、GTA 地图、通用预设 UI、自建载具、自定义地点中文名保留及瑟瑟小手机异步互通均正常就位。
- `v3.3` 补丁脚本与正则（`回合资料`、`九号随身机`、`phoneHtml` 内嵌 `<script>`、`同楼层状态栏` 内嵌 `<script>`）已通过 `node --check` 语法校验，确认在保留官方 `县城生态引擎`、深度 1 `[mvu_plot]`、`回合资料` 缓存与状态栏瘦身的基础上，`selectedPresets` `Set` 转换修复、`phoneStorage` 异步互通、通用「酒馆预设」UI、状态栏折叠角色按钮、深浅色 `<select>` 适配及 3 套新主题（灵动玻璃 / 夜幕玻璃 / 极简曜石）均正常闭环。
- `v2.0-db` 补丁脚本（`回合资料`、`九号随身机` 及 `phoneHtml` 内嵌 `<script>`）已全部通过 `node --check` 语法校验，确认 `phoneStorage` 异步互通、通用酒馆预设 UI 与 `getWorldbook` 人物档案按需加载闭环正常。
- `v2.0` 补丁脚本（`MVU`、`Zod`、`回合资料`、`九号随身机`）已全部通过 `node --check` 语法与 PNG CRC32 校验，确认 `sexual_history` 默认结构初始化及熟人重逢非空合并保护正常。
- `v1.9.4` 补丁脚本（`zod.js`、`turn.js`、`phone.js` 及 `phoneHtml` 内嵌 `<script>`）已全部通过 `node --check` 语法与 `\u003c/script` 闭合转义校验，确认 `unregister-property` 联动撤回、防连点与钱包撤回后背景地图刷新均正常闭环。
- `v1.9.3` 移植脚本（`zod.js`、`turn.js`、`phone.js` 及内嵌 HTML/JSON 块）与 `scene.date` 跨周日期计算已通过 Node.js 语法与断言测试。
- `jinhe-phone-settings-sync` 已通过白名单过滤、方案 A 密钥字段与 URL 凭据剥离及历史清洗、同端点本地密钥保留、删除 tombstone 防复活、IndexedDB 原子同步与本机/远程 API 分档隔离测试。
- 合并预览、ComfyUI 生图工作流、选定预设注入、收款失败重试、无限腰力、消息互通与任务提示词输出均已完成验证。
