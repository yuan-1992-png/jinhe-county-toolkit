# 九号机设置跨端同步扩展（零侵入 v2）

独立 SillyTavern 用户扩展，无需修改金河九号随身机角色卡（兼容 `v1.6.4 ~ v4.3`）。

## 功能

1. **显式白名单跨端同步（`localStorage` + `v4.3 IndexedDB` ↔ `extensionSettings.jinhe_phone_sync_v1`）**
   - **双引擎单事务原子同步**：同时监听 `localStorage` 与 `v4.3` `IndexedDB`（`jinhe-phone-storage-v1`）配置变更；启动时在单次 `readwrite` 事务内原子读取、校验时间戳并同步，消除并发写覆盖窗口。
   - **全端统一白名单（12 项）**：仅同步外观（`jinhe-phone-appearance-v1`）、主题（`jinhe-phone-themes-v1` / `jinhe-phone-theme`）、壁纸（`jinhe-phone-wallpaper`）、画风预设（`jinhe-phone-image-presets-v1`）、TTS 元数据（`jinhe-phone-tts-voice-v1`）、自建地点（`jinhe-phone-custom-places-v1`）、朋友圈数（`jinhe-phone-moment-count-v1`）、窗体尺寸（`jinhe-phone-window-size-v1`）、商城及 AI 配置（`jinhe-phone-app-market-v1` / `v2`、`jinhe-phone-market-ai-settings-v1`）。
   - **本机 / 远程分档同步**：`jinhe-phone-api-settings-v1` 按访问来源自动分离为 `local`（`127.0.0.1` / `localhost` / `::1`）与 `remote`（Tailscale / 局域网 IP），互不覆盖。
   - **仅留当前设备本地**：聊天归档、`jinhe-phone-launch-position-v1`（悬浮球坐标）等未列入白名单的键均不同步，也不占用服务端存储。

2. **方案 A 凭据隔离 & 删除 Tombstone 防复活**
   - **密钥与 URL 凭据脱敏**：写入服务端前及启动迁移阶段，自动清洗服务端历史遗留的非白名单键与敏感字段（`key` / `apiKey` / `api_key` / `token` / `accessToken` / `secret` / `password` / `authorization` / `remember` / `rememberKey`），并剥离 `base` / `url` / `endpoint` 中的 `user:pass@`、`#hash` 及含凭据查询参数。
   - **同端点保留本机密钥**：从服务端拉取恢复配置时，仅当远端与本机有效端点地址一致（或双方同为内置 `provider` 默认端点）才保留当前浏览器保存的密钥；一旦服务端换了地址，旧密钥不会带给新地址。
   - **删除防复活**：本地删除白名单键时记录 `{ deleted: true, updatedAt }` tombstone（本机同时维护 `jinhe_phone_sync_meta_v2` 时间戳），离线旧设备重新上线后会自动同步清理本地副本，不会把已删配置写回服务端。
   - **页面副 API 缓存联动**：拉取或删除 `jinhe-phone-api-settings-v1` 后立即更新 `globalThis.__jinhePhoneChatApi` 并递增 `__jinhePhoneChatApiExtVer`，保证「记忆与控制台」和「宇宙内核」实时拿到最新配置或立即清空旧缓存。

3. **修复 `v1.8.7+` 独立 `iframe` 内「手机自填，由酒馆代发」报错**
   - 自动监听并向 `iframe[title="金河九号随身机"]` 注入父窗口 `SillyTavern` 与 `Storage` 同步钩子，解决 `phoneSt()` 返回 `null` 导致的「要在酒馆里打开九号机才能用」错误。

## 安装

将本目录复制到 `SillyTavern/data/default-user/extensions/jinhe-phone-settings-sync/`，重启酒馆或强刷页面（`F5`）即可生效。
