# 金河县角色卡补丁与扩展工具集

为 SillyTavern 中的「金河县」角色卡提供分版本补丁、联动扩展和配套工具。补丁涉及宇宙内核、记忆与控制台、地图与县城小报、MVU 变量和世界书、回合资料、楼层状态栏及九号随身机。仓库也提供九号机设置跨端同步和瑟瑟小手机联动。

角色卡可下载至 **v5.0**，模块补丁最新适配到 **v4.3**，共收录八个版本的补丁。应用补丁前请准备对应版本的原版角色卡。

## v4.3 适配与近期更新

- **宇宙内核与记忆与控制台**：可整套复用九号机副 API，也可独立配置。更新或删除接口设置后，相关模块会刷新或清空旧缓存。
- **地图与县城小报**：支持在控制台新增、删除自建出行载具并同步到 GTA 战术地图，修复角色在自定义地点移动后中文地名被 ID 覆盖的问题。小报生成期间会防止重复请求，并在会话、楼层或相关存档变化后丢弃过期结果。
- **MVU 世界书与楼层状态栏**：补充情史与债务字段的更新规则。状态栏增加角色区折叠、深浅色下拉框适配，并提供「灵动玻璃」「夜幕玻璃」「极简曜石」三套主题。
- **九号随身机与酒馆代发**：恢复通用「酒馆预设」选择，让连接测试沿用实际发送的转发链路。九号机、宇宙内核和记忆与控制台统一处理代发请求的接口路径和错误反馈。
- **设置同步与消息联动**：同步扩展处理 IndexedDB 与本地存储的并发更新，保留设置删除标记，仅在端点匹配时沿用设备密钥。瑟瑟小手机 V1.308 维护版可在同一份金河聊天内双向同步匹配好友的绿泡泡消息，并隔离同卡双存档。

## 选择版本

| 版本 | 获取方式 | 主要内容 |
| --- | --- | --- |
| **v5.0** | [下载角色卡 JSON](https://raw.githubusercontent.com/yuan-1992-png/jinhe-county-toolkit/refs/heads/archive/card-v5.0/cards/jinhe-county-v5.0.json) · [原始压缩包](https://github.com/yuan-1992-png/jinhe-county-toolkit/tree/archive/card-v5.0/cards) | 从原卡图片提取的 CCv3 角色卡，可直接导入 SillyTavern |
| **v4.3** | [补丁目录](patches/v4.3/) · [基线](patches/v4.3/baseline.json) | 宇宙内核、记忆与控制台、Zod、MVU 世界书、楼层状态栏、九号机宿主与界面 |
| v3.3 | [补丁目录](patches/v3.3/) | 异步消息联动、酒馆预设、状态栏主题与折叠、回合资料的 `Set` 兼容修复 |
| v2.0-db | [补丁目录](patches/v2.0-db/) | IndexedDB 版消息联动、酒馆预设、人物档案按需读取 |
| v2.0 | [补丁目录](patches/v2.0/) | MVU 经历字段初始化、熟人重逢档案合并修复 |
| v1.9.4 | [补丁目录](patches/v1.9.4/) | 删除自建地产时联动撤回挂牌，钱包可清理残留挂牌 |
| v1.9.3 | [补丁目录](patches/v1.9.3/) | 剧情日期追踪、绿泡泡联动、熟人重逢与状态栏修复 |
| v1.8.7 | [补丁目录](patches/v1.8.7/) | 九号机宿主与界面、Zod、回合资料、状态栏 |
| v1.6.4 | [补丁目录](patches/) | 初版模块补丁、一键合并预览及[旧版资料归档](https://github.com/yuan-1992-png/jinhe-county-toolkit/tree/archive/v1.6.4-assets) |

**v1.8.7 至 v4.3** 使用对应目录的补丁。先备份原版导出并按 `baseline.json` 核对原始模块摘要，再逐个合并角色脚本、内嵌页面、状态栏正则或世界书条目。补丁按各自版本的原始模块生成，请为手头的角色卡选择同版本目录。

**v1.6.4** 可用 [合并脚本](scripts/apply.mjs) 生成新的角色卡 JSON。需要 Node.js、Git 和原版角色卡 JSON，输出目录 `preview` 需尚未创建。

```sh
node scripts/apply.mjs original-card.json preview
```

可选参数包括 `--world original-world.json`（单独加载的世界书）、`--task-prompts own-templates.json`（[自定义生图提示词模板](integrations/task-prompts.json)）、`--sese-phone original-sese.script.json`（V1.308 维护版脚本）和 `--sese-ledger original-ledger.script.json`（V1.165 台账生日保护）。

## 独立扩展与配套文件

- **[九号机设置跨端同步](integrations/jinhe-phone-settings-sync/README.md)** 可单独安装到 SillyTavern，无需改动角色卡。它把白名单内的主题、壁纸、自建地点及部分接口配置同步到酒馆服务端，区分本机与远程 API 档案。设备密钥、聊天归档和悬浮球位置留在设备侧。扩展也修复 v1.8.7 起部分 iframe 中「手机自填，由酒馆代发」无法识别宿主的问题。
- **[瑟瑟小手机适配脚本](integrations/sese-phone-1308.js)** 用于 V1.308 维护版与受支持的九号机版本联动。与跨设备设置同步独立使用。
- **[其他配套文件](integrations/)** 包括状态栏挂载脚本、台账生日保护和六类生图任务的提示词模板。

## 运行回归测试

[回归测试](tests/regression.test.mjs) 需要原版 v4.3 角色卡 JSON。测试会校验原始脚本的基线摘要，并覆盖补丁应用、跨端设置同步、副 API 代发、县城小报并发、消息联动和台账保护。

```sh
JINHE_V43_CARD="/path/to/original-v4.3.json" node --test tests/regression.test.mjs
```

在 PowerShell 中运行：

```powershell
$env:JINHE_V43_CARD = 'C:\path\to\original-v4.3.json'
node --test tests/regression.test.mjs
```
