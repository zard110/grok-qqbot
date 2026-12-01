# OpenClaw QQ 斗图与静默收藏

此目录用于云上 OpenClaw 和腾讯 QQBot 2.0.4。Node.js 24 提供 SQLite，Python 3 和 Pillow 负责读取原图及生成视觉预览。`import_library.py` 只在库更新时联网，群聊选图从本地文件读取。

## 部署

1. 把 `stickers.cjs`、`preview.py`、`manage.cjs` 放到 OpenClaw 用户的 `~/.openclaw/stickers`，目录设为 `0700`。
2. 导入公共库 `python3 import_library.py ~/.openclaw/stickers/public`。`public/index.json` 保留标题、标签、来源和文件校验 ID。素材原件保存在同目录的 `assets` 下。
3. 在 `~/.openclaw/stickers/config.json` 配置 `groups` 对象。键为小写的 `<账户ID>:<群OpenID>`，值中 `reply` 与 `collect` 分别控制自然接图和静默收藏。可用 `selfIds` 和 `selfNames` 帮助识别自己的回声。配置和群 OpenID 仅保存在 VM。
4. 执行 `python3 patch_qqbot.py <QQBot安装目录>` 核验适配点，再加 `--apply` 应用。程序备份原始 `dist/index.cjs` 到同目录的 `index.pre-local-stickers.cjs`。重启服务后检查日志里的 QQ READY。

```
node --test stickers.test.cjs
node replay.cjs first.png second.png screenshot.png
```

回放使用配置中的聊天与视觉模型，使用独立临时库和模拟发送器。`search_stickers` 的结果只可用于当前群、当前回复。发送端用现有 QQ 图片接口，同一群消息最多领取一次发送资格。发送结果不明确时保留记录以防重复出图。

## 管理

```
node ~/.openclaw/stickers/manage.cjs status
node ~/.openclaw/stickers/manage.cjs list
node ~/.openclaw/stickers/manage.cjs remove <图片ID>
node ~/.openclaw/stickers/manage.cjs collect off
node ~/.openclaw/stickers/manage.cjs reply off
```

开关在下一条相关消息时生效。删除群藏后，图库会记住该图片 ID，避免重新收藏。平台未投递给机器人的消息不进入本地记录。日常上下文按群保留最近 40 条，当前模型最多看到其中 20 条。图库和运行记录不随源码提交。

回滚时先关对应开关。需要撤销适配时，恢复 `dist/index.cjs` 和 `openclaw.plugin.json` 的 `pre-local-stickers` 备份后重启网关。升级 QQBot 时重新核对安装版本与适配点。
