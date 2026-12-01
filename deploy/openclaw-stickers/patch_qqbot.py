"""Wire the local sticker feature into the installed QQBot 2.0.4 adapter."""

import argparse
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import NamedTemporaryFile


MARKER = '// openclaw-local-stickers-v1'
REPLACEMENTS = [
    (
        'function setupMiddlewares(bot, account, opts) {',
        '''// openclaw-local-stickers-v1
const { stickers: localStickers, targetKey: stickerTargetKey } = require(require("node:path").join(
  require("node:os").homedir(), ".openclaw", "stickers", "stickers.cjs"));
const stickerDownload = (url, fileName) => downloadMediaFile(url, fileName);
function setupMiddlewares(bot, account, opts) {''',
    ),
    (
        '  bot.use(mentionGate());',
        '''  bot.use(async (ctx, next) => {
    try { localStickers.observe(ctx, account, stickerDownload); }
    catch (error) { ctx.log?.warn?.(`[qqbot-stickers] ingress unavailable (${error.name})`); }
    return next();
  });
  bot.use(mentionGate());''',
    ),
    (
        '  const localPath = await downloadMediaFile(url, att.filename, log4);\n      return { type: "image",',
        '  const localPath = await localStickers.download(url, () => downloadMediaFile(url, att.filename, log4));\n      return { type: "image",',
    ),
    (
        '  return { webBody, agentBody, rawBody, systemPrompt };',
        '''  let stickerContext = "";
  try { stickerContext = localStickers.context(ctx, msg, account, stickerDownload); }
  catch {}
  return { webBody, agentBody: agentBody + stickerContext, rawBody, systemPrompt };''',
    ),
    (
        '  const assembled = ctx.state.assembledBody ?? assembleBody(ctx, msg, account);',
        '''  let refreshStickerContext = false;
  try { refreshStickerContext = await localStickers.prepare(ctx, msg, account, stickerDownload); }
  catch {}
  const assembled = refreshStickerContext ? assembleBody(ctx, msg, account, () => runtime2) :
    (ctx.state.assembledBody ?? assembleBody(ctx, msg, account));''',
    ),
    (
        'async function deliverDispatchPayload(payload, info, state) {',
        '''async function deliverDispatchPayload(payload, info, state) {
  if (await localStickers.deliver(payload, info, state.ctx)) return;''',
    ),
    (
        '  const debounceConfig = account.config?.deliverDebounce;',
        '''  const sendObservedText = async (to, text) => {
      const result = await sendText({ to, text, accountId: account.accountId, replyToId: envelope.messageId, account });
      if (result?.messageId && !result?.error) {
        try { localStickers.recordReply(stickerTargetKey(account.accountId, to), result.messageId, text); }
        catch {}
      }
      return result;
  };
  const debounceConfig = account.config?.deliverDebounce;''',
    ),
    (
        '(targetId, mergedText) => sendText({ to: targetId, text: mergedText, accountId: account.accountId, replyToId: envelope.messageId, account }).then(() => {',
        '(targetId, mergedText) => sendObservedText(targetId, mergedText).then(() => {',
    ),
    (
        '    sendText: (to, text) => sendText({ to, text, accountId: account.accountId, replyToId: envelope.messageId, account }),',
        '    sendText: sendObservedText,',
    ),
    (
        '    registerRemindTool(api);',
        '''    registerRemindTool(api);
    localStickers.configureVision(() => getAdapters(api.runtime).getConfig?.() ?? api.config,
      async (cfg, provider) => {
        const { resolveApiKeyForProvider } = await import("openclaw/plugin-sdk/provider-auth-runtime");
        return (await resolveApiKeyForProvider({ provider, cfg }))?.apiKey;
      });
    localStickers.register(api, getRequestContext);''',
    ),
]


def patch(package, apply):
    manifest = json.loads((package / 'package.json').read_text())
    if (manifest['name'], manifest['version']) != ('@tencent-connect/openclaw-qqbot', '2.0.4'):
        raise ValueError('This bridge was verified for QQBot 2.0.4 only')
    bundle = package / 'dist/index.cjs'
    plugin_manifest = package / 'openclaw.plugin.json'
    plugin_metadata = json.loads(plugin_manifest.read_text(encoding='utf-8'))
    tools = plugin_metadata['contracts']['tools']
    if 'search_stickers' not in tools:
        tools.append('search_stickers')
    original = bundle.read_text(encoding='utf-8')
    if MARKER in original:
        subprocess.run(['node', '--check', bundle], check=True)
        if apply:
            update_manifest(plugin_manifest, plugin_metadata)
        print('Sticker bridge already present')
        return
    modified = original
    for before, after in REPLACEMENTS:
        if modified.count(before) != 1:
            raise ValueError(f'QQBot adapter does not match expected anchor: {before!r}')
        modified = modified.replace(before, after, 1)
    with NamedTemporaryFile(mode='w', encoding='utf-8', suffix='.cjs', dir=bundle.parent, delete=False) as candidate:
        candidate.write(modified)
        checked = Path(candidate.name)
    try:
        subprocess.run(['node', '--check', checked], check=True)
        if apply:
            backup = bundle.with_name('index.pre-local-stickers.cjs')
            if not backup.exists():
                shutil.copy2(bundle, backup)
            update_manifest(plugin_manifest, plugin_metadata)
            checked.chmod(bundle.stat().st_mode & 0o777)
            checked.replace(bundle)
        print('Sticker bridge applied' if apply else 'All QQBot bridge anchors and syntax verified')
    finally:
        checked.unlink(missing_ok=True)


def update_manifest(file, metadata):
    text = json.dumps(metadata, ensure_ascii=False, indent=2) + '\n'
    backup = file.with_name('openclaw.plugin.pre-local-stickers.json')
    if not backup.exists():
        shutil.copy2(file, backup)
    with NamedTemporaryFile(mode='w', encoding='utf-8', dir=file.parent, delete=False) as staged:
        staged.write(text)
        temporary = Path(staged.name)
    try:
        temporary.chmod(file.stat().st_mode & 0o777)
        temporary.replace(file)
    finally:
        temporary.unlink(missing_ok=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    patch(args.package, args.apply)
