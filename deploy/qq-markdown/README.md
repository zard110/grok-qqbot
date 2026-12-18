# QQ 群回复的 Markdown 排版

已有 QQ 机器人的话，可以直接用[通用提示和示例](../../official-bot/QQ_MARKDOWN_PROMPT.md)。解释、统计和步骤优先用标题、重点和列表。简短确认用普通文字。工具不会登录 QQ、调用模型、发送消息、启动服务或读取账号配置。

## OpenClaw 快速安装

在仓库根目录运行，使用 Node.js 24，无需安装额外依赖。把目录换成目标机器人的实际工作区。多实例环境中只选需要修改的实例。

```bash
node deploy/qq-markdown/install.cjs --workspace "$HOME/.openclaw/workspace" --apply
```

这条命令给 `SOUL.md` 追加仅用于 QQ 群聊的排版提示，并写入 `skills/qq-group-markdown/SKILL.md`。已有的人设、群权限和其他技能保持原样。发送器已能根据内容选择 Markdown 的实例只需这一步。

### 可选的自动选型

腾讯 `@tencent-connect/openclaw-qqbot` **2.0.4** 可额外安装发送适配。先确认目标插件目录内有对应的 `package.json` 和 `dist/index.cjs`。插件目录若由多个实例共用，改动会影响共用实例，请先分开安装或只装提示。工作区与插件都是本机路径。

```bash
ws="$HOME/.openclaw/workspace"
plugin="$HOME/.openclaw/extensions/openclaw-qqbot"
node deploy/qq-markdown/install.cjs --workspace "$ws" --plugin "$plugin"
node deploy/qq-markdown/install.cjs --workspace "$ws" --plugin "$plugin" --apply
node deploy/qq-markdown/install.cjs --workspace "$ws" --plugin "$plugin" --check
```

第一行安装命令只预览。第二行写入，重复执行不会重复追加。第三行核对目标文件，退出码 0 表示已安装。安装或卸载后，重启对应网关，让机器人重新加载提示和插件。升级前用同一版本的工具卸载，升级后重新检查兼容性。不同版本、找不到预期代码或检测到已编辑的受管内容时停止写入。

适配仅处理有来源消息的群文字回复，沿用插件的 Markdown 开关。标题、加粗、短引文、列表和普通 HTTPS 链接可选 Markdown。保留来源、回复序号和原生引用。原生图片、按钮、卡片、特殊提及和文件继续走现有通道。不会自行重试，也不修改发送次数、私聊或主动推送。

### 卸载

使用安装时相同的路径。仅安装提示的实例省略 `--plugin`。只移除本工具管理的内容。

```bash
node deploy/qq-markdown/install.cjs --workspace "$ws" --plugin "$plugin" --remove
```

## 自定义发送器

直接调用 `bot.send()` 的工具可使用 [replyFields](reply.cjs) 选择互斥的消息字段。由原发送器处理授权、目标、原生引用、序号、去重和回执。

```js
const { replyFields } = require('./deploy/qq-markdown/reply.cjs');
const fields = replyFields('本周完成 8 项任务。', {
  markdownSupport: account.markdownSupport === true,
  markdown: '本周完成 **8 项任务**。'
});
await bot.send({ target, ...fields });
```

原样交付的命令、编号和差异使用 `replyFields(text, { exact: true })`。动态输入先做隐私过滤和必要的转义，再交给排版函数。不要把未核验的外部内容当成可信 Markdown。

## 本仓库的 Python 机器人

新群使用[默认提示](../../official-bot/groups/_default/prompt.md)。已有群可摘取通用提示加到本地群人设中。使用 `--text` 和 `--format auto` 时沿用本群验证结果，尚未验证 Markdown 的群继续使用可读纯文本。安装工具不会把群标记为已验证。

## 验证

```bash
node --test deploy/qq-markdown/markdown.test.cjs
```

离线测试覆盖安装、卸载、异常回滚、消息字段和引用。实际显示需在目标群用一条短确认、一段带列表的总结和一次引用回复分别检查手机与桌面端。平台能力见 [QQ Markdown 文档](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/type/markdown.html)和[群消息接口](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_messages.post.html)。
