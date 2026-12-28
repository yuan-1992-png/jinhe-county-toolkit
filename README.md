# 金河宇宙零侵入增强套件与分版本补丁工具集（`jinhe-universe-toolkit`）

为 SillyTavern 中的「金河宇宙 / 金河县」角色卡提供**零侵入增强套件**（`jinhe-universe-toolkit`，适配官方 [jinhe-universe](https://github.com/jinheos/jinhe-universe) OS 7.5 与 v6.1 统一经济版）以及 v1.6.4–v6.1 共十个版本的模块补丁、设置同步和小手机联动工具。

> 仓库已由原 `jinhe-county-toolkit`（早期 `jinhe-nine-phone-patches`）正式更名为 **`jinhe-universe-toolkit`**，功能已从单纯的九号随身机补丁扩展为完整的金河宇宙零侵入增强套件与全版本兼容工具集。

## 2026-12-28 更新说明

- **新增零侵入用户扩展 [`integrations/jinhe-universe-toolkit/`](integrations/jinhe-universe-toolkit/README.md)（「金河宇宙 · 零侵入增强套件」）**：完全不修改官方 `jinhe-universe` 仓库（官方任意更新零冲突），一次集成五大能力：
  1. **九号随身机 ↔ 米米小手机双向微聊记录 & 好友同步**：游戏分钟 ↔ Unix 毫秒 + `storyTime` 双向换算，复用官方 `jinhe-phone:` Web Lock 串行互斥，双前缀 + 30,000 项限容日志 + 游标防死循环与删除复活，250 条分页写入，严格过滤群聊 / 撤回 / 6.1 隐藏与拉黑人物，分叉共用米米 `storageId` 时主动暂停防串档。
  2. **原生酒馆界面直达快捷入口**：在金河伴侣顶栏与酒馆魔法棒菜单挂载 `📱 随身机` 与 `🎛️ 调卡变量`（修改器）入口，独立浮层不撞 DOM ID，进入沉浸模式自动收起让位，支持 `Esc` / 切聊关闭与地图回退打开官方大中枢。
  3. **♾️ 无限腰力锁（默认开启）**：仅对金河县城单人存档生效，注入防扣减提示词并在安全空闲期将有限 `player.stamina < 100` 自动补满至合法整数 `100`（不炸 Zod、写盘失败退避 60 秒），伴侣栏与魔法棒一键开关。
  4. **🔌 状态栏 API 接管路由（默认开启）**：只读复用「色色灵感状态栏 V4.027」已配置的自定义 API 预设（`usb_global_preferences_*.json` + 密钥影子，绝不回写、不露明文密钥），默认跟随状态栏当前激活预设，**按住 Shift 点击**可固定指定预设；严格按调用栈仅接管 `jinhe-universe/` 发起的文本请求（覆盖 6.1 微信私聊 / 群聊 / 朋友圈评论 / 刷帖 / 听风及未手配副手槽，优先经酒馆助手后端转发防 CORS、自动剥离 `<think>`，失败不回退主模型），**绝不拦截主聊天、其他插件或本地画图 / ComfyUI**。
  5. **只读权威场景时钟暴露**：向 `globalThis.__jinheToolkitApi.getConfirmedSceneClock()` 暴露已核验的 MVU 场景时间，供米米台账时间同步补丁协同使用。
- **全仓回归验证**：新增 [tests/jinhe-universe-toolkit.test.mjs](tests/jinhe-universe-toolkit.test.mjs)，全仓 `node --test` 共 **166 项测试全部通过**（0 失败、0 跳过）。

角色卡可下载至 **v5.0**，模块补丁最新适配到 **v6.1**，共收录十个版本的补丁。应用补丁前请准备对应版本的原版角色卡。

## v6.1 适配

准备原版「金河县的精神小妹们v6.1 · 统一经济」和 Node.js 22 或更高版本。该版本已移除卡内九号随身机与记忆控制台，手机与记忆由 [jinhe-universe](https://github.com/jinheos/jinhe-universe)（`os7.5` 及以上）接管；世界书与状态栏已原生对齐，仅需移植 `Zod` 自定义地名修复：

```sh
node scripts/apply.mjs original.png patched.png --version v6.1
```

| v4.3 / v5.5 补丁 | v6.1 现状 | 适配处理 |
| --- | --- | --- |
| `phone-host` / `phone-ui` / `memory-console` | 卡内已移除九号机与记忆控制台（`legacyPhoneRemoved: true`） | 无需旧版补丁或设置同步扩展。可选装[金河宇宙 · 零侵入增强套件](integrations/jinhe-universe-toolkit/README.md)，米米互通需配套 `sese-phone-1308.js` |
| `zod` | 仍存在跨自定义地点移动时清空自定义 `location_name` 的问题 | 已迁移 `prevPlace` / `staleName` 修复至 [`patches/v6.1/zod.patch`](patches/v6.1/zod.patch) |
| `worldbook-mvu` / `status-ui` | 原生已含完整 MVU 规则，状态栏按 `runtimeV4` 交由外部壳层处理 | **无需补丁** |
| `universe` | 原生已接入 `os7` / `countyPhone` / `JinheUniverse` | 优先使用 `jinhe-universe` `os7.5` 原生联动 |

可选扩展 `jinhe-universe-toolkit` 与官方 `jinhe-universe` 分目录安装，不改动官方文件。它提供原生界面的随身机与调卡变量入口、**状态栏 API 接管路由**（让金河文本请求改走状态栏自定义预设、不烧主模型且不碰画图）、只读 MVU 场景时钟桥、**默认开启的无限腰力锁**（仅对金河县城单人存档生效），接入米米 V1.308 维护版后还可双向同步好友和微聊私信。所有开关均可在伴侣栏或魔法棒菜单一键切换。

## v5.5 适配

准备原版「金河县的精神小妹们v5.5 · 九号随身机」和 Node.js 22 或更高版本。在仓库根目录运行下面任一命令，输出文件需尚未创建。仓库不提供 v5.5 原卡。

```sh
node scripts/apply.mjs original.png patched.png --version v5.5
node scripts/apply.mjs original.json patched.card.json --version v5.5
```

[合并脚本](scripts/apply.mjs) 按输入格式输出，先将换行统一为 LF，再核对[原卡基线](patches/v5.5/baseline.json)中六个脚本、状态栏正则和两条世界书规则的 SHA256。PNG 中的 `chara` 和 `ccv3` 会分别校验、打补丁和重算 CRC，其他数据块保持原样。原卡不匹配、补丁行号偏移或脚本语法错误都会中止写入。

| v4.3 补丁 | v5.5 原生功能 | 本次迁移 |
| --- | --- | --- |
| `phone-host` | 预设解析、酒馆代发、IndexedDB 和副 API 桥接 | 补齐同步扩展通知、缓存刷新、删除标记、迁移及并发校验。接入瑟瑟小手机双向消息和好友同步，恢复页面可见时补发积压消息 |
| `phone-ui` | 通用酒馆预设选择和按实际渠道测试连接 | 显示预设提示词是否实际注入，刷新跨端设置，保护编辑中的表单，接收联动消息 |
| `universe` | 自建载具、按存档加锁的小报、请求结束后的版本检查 | 在请求前后核对聊天、楼层和存档版本，统一代发地址、模型参数和错误反馈 |
| `memory-console` | 自建载具增删、独立接口配置、通过宿主复用九号机接口 | 复用前由宿主重读 IndexedDB。可将手机配置填入独立草稿，切换模式或编辑地址会清除临时密钥 |
| `zod` | 已支持登记地点与自建地产 | 修复在自定义地点间移动时中文名被 ID 覆盖的问题，保留登记地名和地产名的优先级 |
| `status-ui` | `iosglass`、`glass3d`、`obsidian`、角色折叠和下拉框配色 | 仅在没有新版折叠偏好时读取 v4.3 的 `jinhe-hud-girls-collapsed`，沿用新版主题样式 |
| `worldbook-mvu` | 两条规则均包含 `dating_count`、`partner_count`、`pregnancy_history`、`debt_status`。已有字段用 `replace`，缺失字段用 `insert` | 保留新版证据要求和计数范围，无需世界书补丁 |

手工合并时，先将九号机脚本中整行 `const phoneHtml="…";` 替换为 `const phoneHtml=__JINHE_EMBEDDED_HTML__;`，对宿主应用 `phone-host.patch`。原字符串经 `JSON.parse` 解包后，对 HTML 应用 `phone-ui.patch`，最后用 `JSON.stringify` 重新编码并将 `<` 转义为 `\u003c` 后嵌回宿主。其余补丁路径见各文件头。

副 API 复用沿用 v5.5 的显式开关。在「设置与诊断」勾选复用后，摘要和早报使用九号机保存的 OpenAI 兼容接口。跨端同步和消息联动还需安装对应的[独立扩展与配套文件](#独立扩展与配套文件)。

## v4.3 适配与近期更新

- **宇宙内核与记忆与控制台**：可整套复用九号机副 API，也可独立配置。更新或删除接口设置后，相关模块会刷新或清空旧缓存。
- **地图与县城小报**：支持在控制台新增、删除自建出行载具并同步到 GTA 战术地图，修复角色在自定义地点移动后中文地名被 ID 覆盖的问题。小报生成期间会防止重复请求，并在会话、楼层或相关存档变化后丢弃过期结果。
- **MVU 世界书与楼层状态栏**：补充情史与债务字段的更新规则。状态栏增加角色区折叠、深浅色下拉框适配，并提供「灵动玻璃」「夜幕玻璃」「极简曜石」三套主题。
- **九号随身机与酒馆代发**：恢复通用「酒馆预设」选择，让连接测试沿用实际发送的转发链路。九号机、宇宙内核和记忆与控制台统一处理代发请求的接口路径和错误反馈。
- **设置同步与消息联动**：同步扩展处理 IndexedDB 与本地存储的并发更新，保留设置删除标记，仅在端点匹配时沿用设备密钥。瑟瑟小手机 V1.308 维护版可在同一份金河聊天内双向同步匹配好友的绿泡泡消息，并隔离同卡双存档。

## 选择版本

| 版本 | 获取方式 | 主要内容 |
| --- | --- | --- |
| **v6.1** | [补丁目录](patches/v6.1/) · [基线](patches/v6.1/baseline.json) · [拆卡分支](https://github.com/yuan-1992-png/jinhe-universe-toolkit/tree/archive/card-v6.1) | 配合 `jinhe-universe os7.5` 的无九号机统一经济版，`Zod` 自定义地名修复与零侵入增强套件 |
| **v5.5** | [补丁目录](patches/v5.5/) · [基线](patches/v5.5/baseline.json) | PNG / JSON 一键合并，九号机同步与消息联动、副 API、小报、地名和状态栏兼容修复 |
| **v5.0** | [下载角色卡 JSON](https://raw.githubusercontent.com/yuan-1992-png/jinhe-universe-toolkit/refs/heads/archive/card-v5.0/cards/jinhe-county-v5.0.json) · [原始压缩包](https://github.com/yuan-1992-png/jinhe-universe-toolkit/tree/archive/card-v5.0/cards) | 从原卡图片提取的 CCv3 角色卡，可直接导入 SillyTavern |
| **v4.3** | [补丁目录](patches/v4.3/) · [基线](patches/v4.3/baseline.json) | 宇宙内核、记忆与控制台、Zod、MVU 世界书、楼层状态栏、九号机宿主与界面 |
| v3.3 | [补丁目录](patches/v3.3/) | 异步消息联动、酒馆预设、状态栏主题与折叠、回合资料的 `Set` 兼容修复 |
| v2.0-db | [补丁目录](patches/v2.0-db/) | IndexedDB 版消息联动、酒馆预设、人物档案按需读取 |
| v2.0 | [补丁目录](patches/v2.0/) | MVU 经历字段初始化、熟人重逢档案合并修复 |
| v1.9.4 | [补丁目录](patches/v1.9.4/) | 删除自建地产时联动撤回挂牌，钱包可清理残留挂牌 |
| v1.9.3 | [补丁目录](patches/v1.9.3/) | 剧情日期追踪、绿泡泡联动、熟人重逢与状态栏修复 |
| v1.8.7 | [补丁目录](patches/v1.8.7/) | 九号机宿主与界面、Zod、回合资料、状态栏 |
| v1.6.4 | [补丁目录](patches/) | 初版模块补丁、一键合并预览及[旧版资料归档](https://github.com/yuan-1992-png/jinhe-universe-toolkit/tree/archive/v1.6.4-assets) |

**v1.8.7 至 v4.3** 使用对应目录的补丁。先备份原版导出并按 `baseline.json` 核对原始模块摘要，再逐个合并角色脚本、内嵌页面、状态栏正则或世界书条目。补丁按各自版本的原始模块生成，请为手头的角色卡选择同版本目录。

**v1.6.4** 可用 [合并脚本](scripts/apply.mjs) 生成新的角色卡 JSON。需要 Node.js、Git 和原版角色卡 JSON，输出目录 `preview` 需尚未创建。

```sh
node scripts/apply.mjs original-card.json preview
```

可选参数包括 `--world original-world.json`（单独加载的世界书）、`--task-prompts own-templates.json`（[自定义生图提示词模板](integrations/task-prompts.json)）、`--sese-phone original-sese.script.json`（V1.308 维护版脚本）和 `--sese-ledger original-ledger.script.json`（V1.165 台账生日保护）。

## 独立扩展与配套文件

- **[金河宇宙 · 零侵入增强套件](integrations/jinhe-universe-toolkit/README.md)** 适用于 v6.1 统一经济版与金河宇宙 OS 7.5。支持随身机和调卡变量直达、无限腰力锁、状态栏 API 接管路由（不走主模型不碰画图）、只读 MVU 场景时钟桥，以及九号机与米米的双向好友和私聊同步。仅同步功能需要 V1.308 维护版适配器，分叉聊天请使用独立的米米存档。
- **[九号机设置跨端同步](integrations/jinhe-phone-settings-sync/README.md)** 可单独安装到 SillyTavern，无需改动角色卡。它把白名单内的主题、壁纸、自建地点及部分接口配置同步到酒馆服务端，区分本机与远程 API 档案。设备密钥、聊天归档和悬浮球位置留在设备侧。扩展也修复 v1.8.7 起部分 iframe 中「手机自填，由酒馆代发」无法识别宿主的问题。
- **[瑟瑟小手机适配脚本](integrations/sese-phone-1308.js)** 用于 V1.308 维护版与受支持的九号机版本联动。与跨设备设置同步独立使用。
- **[其他配套文件](integrations/)** 包括状态栏挂载脚本、台账生日保护和六类生图任务的提示词模板。

## 运行回归测试

使用 Node.js 22 或更高版本和 Git，在仓库根目录运行 `node --test`。缺少原卡时，依赖该版本的用例会明确跳过，独立扩展测试照常执行。发现原卡但基线不符时测试失败。

[v6.1 实卡回归](tests/v61.test.mjs) 可通过 `JINHE_V61_CARD` 指定原卡 PNG。[增强套件测试](tests/jinhe-universe-toolkit.test.mjs) 直接运行仓库中的米米适配器，使用模拟酒馆与官方接口验证并发保护、存档隔离、消息同步、腰力锁和界面行为。

[通用回归测试](tests/regression.test.mjs) 默认读取 `D:/Download/金河县的精神小妹们v4.3.json`。[v5.5 测试](tests/v55.test.mjs) 优先读取 `JINHE_V55_CARD`，未指定时依次查找仓库内的 `.tmp_v55/v5.5.png` 和本机下载目录。测试对比 `git apply --unidiff-zero` 与严格逐行应用的输出，检查脚本语法和卡片回读，并覆盖设置同步、代发、小报并发、消息联动与自定义地名。

在 PowerShell 中可显式指定两张原卡。

```powershell
$env:JINHE_V43_CARD = 'C:\path\to\original-v4.3.json'
$env:JINHE_V55_CARD = 'C:\path\to\original-v5.5.png'
node --test
```
