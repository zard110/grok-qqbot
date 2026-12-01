// Replay real image fixtures with the configured providers and a captured QQ transport.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { stickers, Stickers, describeImage } = require('./stickers.cjs');

async function replay(firstImage, secondImage, screenshot) {
  const home = os.homedir();
  const state = path.join(home, '.openclaw');
  const config = JSON.parse(fs.readFileSync(path.join(state, 'openclaw.json'), 'utf8'));
  const authSdk = path.join(home, '.npm-global/lib/node_modules/openclaw/dist/plugin-sdk/provider-auth-runtime.js');
  const { resolveApiKeyForProvider } = await import(pathToFileURL(authSdk));
  const resolve = async (cfg, provider) => (await resolveApiKeyForProvider({ cfg, provider })).apiKey;
  const key = await resolve(config, 'google');
  stickers.configureVision(() => config, async () => key);
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'sticker-replay-'));
  const started = Date.now();
  const renderer = new Stickers(sandbox, describeImage);
  try {
    fs.symlinkSync(path.join(state, 'stickers', 'public'), path.join(sandbox, 'public'));
    fs.writeFileSync(path.join(sandbox, 'config.json'), JSON.stringify({ groups: { 'default:replay': { reply: true, collect: true } } }));
    const account = { accountId: 'default', appId: 'mock-bot' };
    const fixtures = new Map([['first.png', firstImage], ['second.png', secondImage], ['screenshot.png', screenshot]]);
    const download = async (_url, name) => fixtures.get(name);
    const make = (id, sender, text, image, ref, bot = false) => ({ state: {}, message: {
      kind: 'group', groupOpenid: 'replay', messageId: id, msgIdx: id, refMsgIdx: ref,
      senderName: sender, senderId: sender, senderIsBot: bot, content: text,
      attachments: image ? [{ content_type: 'image/png', url: `https://example.com/${image}`, filename: image }] : [],
    } });
    const first = make('first', '小锯鳄', '', 'first.png', undefined, true);
    const talk = make('talk', '小锯鳄', 'MaxShenBi 回放——五道你早认了全对，散了，不接。😎', undefined, 'ourQuestion', true);
    const second = make('second', '小锯鳄', '', 'second.png', undefined, true);
    for (const input of [first, make('ourQuestion', 'MaxShenBi', '图又来两张，五道题的答案呢？'), talk, second]) {
      renderer.observe(input, account, download);
    }
    await Promise.all([first, second].map((input) => renderer.prepare(input, input.message, account, download)));
    const rows = renderer.recent('default:replay');
    assert.ok(rows.find((entry) => entry.id === 'first').images[0].description, 'first real sticker was read');
    assert.ok(rows.find((entry) => entry.id === 'second').images[0].description, 'second real sticker was read');
    console.log(JSON.stringify({ vision_ms: Date.now() - started, images: rows.filter((row) => row.images.length)
      .map((row) => ({ text: row.images[0].description.caption, collect: row.images[0].description.collect })) }));
    const context = renderer.context(second, second.message, account, download);
    const about = fs.readFileSync(path.join(config.agents.defaults.workspace, 'SOUL.md'), 'utf8');
    const [provider, model] = config.agents.defaults.model.primary.split('/');
    const endpoint = config.models.providers[provider];
    const tool = { type: 'function', function: { name: 'search_stickers',
      description: '查本地中文反应图。query 写动作、语气、要接的话。工具只返回候选，选图时把 reply 原样放进最终答复。',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } };
    const ask = async (useStickers) => {
      const messages = [{ role: 'system', content: about + '\n这是历史 QQ 消息的离线回放。自然回应当前事件，可静默。' },
        { role: 'user', content: useStickers ? context : '小锯鳄：MaxShenBi 回放——五道你早认了全对，散了，不接。😎\n小锯鳄：[图片，内容未知]' }];
      const start = Date.now();
      let tokens = [];
      for (let step = 0; step < 3; step++) {
        const url = `${endpoint.baseUrl.replace(/\/$/, '')}/chat/completions`;
        const request = {
          method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${endpoint.apiKey}` },
          body: JSON.stringify({ model, messages, max_tokens: 1100, ...(useStickers ? { tools: [tool] } : {}) }),
        };
        let response;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            response = await fetch(url, { ...request, signal: AbortSignal.timeout(25_000) });
            break;
          } catch (error) {
            if (attempt) throw new Error(`Replay language model network ${error.cause?.code ?? error.name}`);
          }
        }
        if (!response.ok) throw new Error(`Replay language model HTTP ${response.status}`);
        const reply = (await response.json()).choices?.[0]?.message;
        if (!reply?.tool_calls?.length) return { ms: Date.now() - start, text: reply?.content?.trim(), candidates: tokens };
        messages.push({ role: 'assistant', content: reply.content, tool_calls: reply.tool_calls,
          ...(reply.reasoning_content ? { reasoning_content: reply.reasoning_content } : {}) });
        for (const call of reply.tool_calls) {
          const { query } = JSON.parse(call.function.arguments);
          const candidates = renderer.search('default', 'group:replay', 'second', query);
          tokens = [...tokens, ...candidates];
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(candidates) });
        }
      }
      return { ms: Date.now() - start, text: '', candidates: tokens };
    };
    const photo = make('screenshot', 'FTP', '', 'screenshot.png');
    renderer.observe(photo, account, download);
    const photoResult = renderer.prepare(photo, photo.message, account, download);
    const [baseline] = await Promise.allSettled([ask(false)]);
    const results = [baseline, ...await Promise.allSettled([ask(true), photoResult])];
    for (let i = 0; i < 2; i++) {
      const outcome = results[i];
      if (outcome.status === 'rejected') { console.error(outcome.reason.message); continue; }
      const result = outcome.value;
      const selected = result.candidates.find((candidate) => result.text?.includes(candidate.reply));
      console.log(JSON.stringify({ mode: i ? 'new' : 'baseline', ms: result.ms, text: result.text,
        candidates: result.candidates.length, selected: selected?.内容 }));
      if (selected) {
        let delivered = 0;
        const ctx = { accountId: 'default', qualifiedTarget: 'group:replay', replyToId: 'second',
          async sendMedia(_to, file) {
            assert.ok(fs.existsSync(file));
            delivered++;
            return { messageId: 'mock-delivery' };
          } };
        await renderer.deliver({ text: result.text }, { kind: 'final' }, ctx);
        await renderer.deliver({ text: result.text }, { kind: 'final' }, ctx);
        assert.equal(delivered, 1);
        console.log('mock media deliveries', delivered);
      }
    }
    const screenshotRecord = renderer.recent('default:replay').find((entry) => entry.id === 'screenshot').images[0];
    assert.ok(screenshotRecord.description, 'screenshot was classified');
    assert.equal(screenshotRecord.description.collect, false);
    assert.equal(renderer.store().prepare('SELECT count(*) AS n FROM collection').get().n, 2);
    console.log('screenshot skipped; two bot memes collected in isolated state');
    if (results.some((outcome) => outcome.status === 'rejected')) process.exitCode = 1;
  } finally {
    renderer.db?.close();
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
}

replay(...process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
