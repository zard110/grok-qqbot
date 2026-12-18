'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { plan, apply } = require('./install.cjs');
const { adaptGroupReply, replyFields } = require('./reply.cjs');

// Minimal transport fixture. No network, account, credentials or real group.
const source = [
  'class Bot {',
  '  async sendMessage(scope, targetId, content, creds, opts) {',
  '    const msgSeq = 3;',
  '    const body = this.buildMessageBody(content, opts?.msgId, msgSeq, opts?.messageReference, opts?.inlineKeyboard);',
  '    return body;',
  '  }',
  '  buildMessageBody(content, id, seq) {',
  '    return { msg_type: 2, markdown: { content }, msg_id: id, msg_seq: seq };',
  '  }',
  '}',
  'new Bot()'
].join('\n');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-markdown-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace'), plugin = path.join(root, 'plugin');
  fs.mkdirSync(workspace);
  fs.mkdirSync(path.join(plugin, 'dist'), { recursive: true });
  const bundle = path.join(plugin, 'dist', 'index.cjs');
  const pkg = path.join(plugin, 'package.json');
  const soul = path.join(workspace, 'SOUL.md');
  const skill = path.join(workspace, 'skills', 'qq-group-markdown', 'SKILL.md');
  fs.writeFileSync(pkg, JSON.stringify({ name: '@tencent-connect/openclaw-qqbot', version: '2.0.4' }));
  fs.writeFileSync(bundle, source);
  return { workspace, plugin, bundle, pkg, soul, skill };
}

const read = file => fs.readFileSync(file, 'utf8');
const report = '近七天有 **8 次提交**。\n\n- **小林** 优化导出\n- **小陈** 修复搜索';

test('dry run, idempotent installation, exact rollback and preserved personality', t => {
  const f = fixture(t), original = '# 角色\r\n\r\n只回应提到自己的消息。';
  fs.writeFileSync(f.soul, original);
  const run = (...args) => spawnSync(process.execPath, [
    path.join(__dirname, 'install.cjs'), '--workspace', f.workspace, '--plugin', f.plugin, ...args
  ], { encoding: 'utf8' }).status;
  assert.equal(run(), 0);
  assert.equal(run('--check'), 1);
  assert.equal(read(f.soul), original);
  assert.equal(read(f.bundle), source);
  assert(!fs.existsSync(f.skill));
  assert.equal(run('--apply'), 0);
  assert.equal(run('--apply'), 0);
  assert.equal(run('--check'), 0);
  assert(read(f.soul).startsWith(original));
  assert(read(f.skill).includes('## 排版示例'));
  fs.appendFileSync(f.soul, '\n用户添加的偏好');
  assert.equal(run('--remove'), 0);
  assert.equal(read(f.soul), original + '\n用户添加的偏好');
  assert(!fs.existsSync(f.skill));
  assert.equal(read(f.bundle), source);
  assert.equal(run('--remove'), 0);
});

test('standalone prompt installation works without a plugin and respects edits', t => {
  const f = fixture(t), target = { workspace: f.workspace };
  apply(plan(target));
  assert.equal(read(f.bundle), source);
  assert.equal(plan(target).length, 0);
  fs.appendFileSync(f.skill, 'manual change');
  assert.throws(() => plan({ ...target, remove: true }), /No overwrite/);
  assert(read(f.soul).includes('QQ 群消息排版'));
  assert(read(f.skill).endsWith('manual change'));
});

test('reject a mismatched package, changed anchor, edited section or concurrent modification', t => {
  const f = fixture(t);
  fs.writeFileSync(f.bundle, 'unknown');
  assert.throws(() => plan(f), /Unknown/);
  assert(!fs.existsSync(f.soul));
  fs.writeFileSync(f.bundle, source);
  const pending = plan(f);
  fs.appendFileSync(f.bundle, '\n// concurrent changes');
  assert.throws(() => apply(pending), /changed/);
  assert(!fs.existsSync(f.skill) && !fs.existsSync(f.soul));
  assert(read(f.bundle).endsWith('concurrent changes'));
  apply(plan(f));
  fs.writeFileSync(f.soul, read(f.soul).replace('QQ 群消息排版', '自定义排版'));
  assert.throws(() => plan({ ...f, remove: true }), /changed/);
  fs.writeFileSync(f.pkg, read(f.pkg).replace('2.0.4', '0.0.0'));
  fs.unlinkSync(f.soul);
  assert.throws(() => plan(f), /2\.0\.4/);
});

test('patched SDK selects one payload and keeps the source, sequence and native reference', async t => {
  const f = fixture(t);
  apply(plan(f));
  const bot = vm.runInNewContext(read(f.bundle));
  bot.markdownSupport = true;
  const send = (text, scope = 'group', opts = { msgId: 'event', messageReference: 'REFIDX_sample' }) =>
    bot.sendMessage(scope, 'room', text, null, opts);
  const md = await send(report);
  assert.equal(md.msg_type, 2);
  assert.equal(md.markdown.content, report);
  assert(!('content' in md));
  assert.equal(md.message_reference.message_id, 'REFIDX_sample');
  assert.equal(md.msg_seq, 3);
  assert.equal(md.msg_id, 'event');
  const plain = await send('收到。');
  assert.equal(plain.msg_type, 0);
  assert.equal(plain.message_reference.message_id, 'REFIDX_sample');
  assert(!('markdown' in plain));
  assert.equal((await send('收到。', 'c2c')).msg_type, 2);
  assert.equal((await send('收到。', 'group', {})).msg_type, 2);
  bot.markdownSupport = false;
  assert.equal((await send(report)).msg_type, 0);
});

test('explicit bot.send fields, exact text, special payloads and active markup', () => {
  const enabled = { markdownSupport: true };
  for (const text of [report, '## 结果', '1. 打开\n2. 保存', '> 引文', '[帮助](https://example.com)']) {
    assert.deepEqual(replyFields(text, enabled), { msgType: 2, markdown: { content: text } });
  }
  for (const text of ['好。', '--- a\n+++ b\n- old\n+ new', '## 代码\n~~~\nx\n~~~',
    '## 表格\n|A|B|\n|---|---|', '**图** ![图](https://example.com)', '**点按** <qqbot-cmd />']) {
    assert.deepEqual(replyFields(text, enabled), { msgType: 0, content: text });
  }
  assert.deepEqual(replyFields(report, { ...enabled, exact: true }), { msgType: 0, content: report });
  assert.deepEqual(replyFields('摘要', { markdown: report }), { msgType: 0, content: '摘要' });
  assert.deepEqual(replyFields('摘要', { ...enabled, markdown: report }), { msgType: 2, markdown: { content: report } });
  for (const body of [
    { msg_type: 7, media: {} }, { msg_type: 8, card: {} },
    { msg_type: 2, markdown: { content: '按钮' }, keyboard: {} },
    { msg_type: 2, markdown: { content: '<qqbot-at-user />' } },
    { msg_type: 2, markdown: { content: '![图](https://example.com)' } }
  ]) {
    const before = structuredClone(body);
    assert.deepEqual(adaptGroupReply(body, enabled), before);
  }
  const raw = { msg_type: 0, content: report, msg_seq: 1, msg_id: 'event' };
  assert(!adaptGroupReply(raw, { ...enabled, reference: 'event' }).message_reference);
  assert.equal(raw.msg_type, 2);
  assert(!('content' in raw));
});
