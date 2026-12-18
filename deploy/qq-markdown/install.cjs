#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { parseArgs } = require('node:util');
const { Script } = require('node:vm');
const { adaptGroupReply } = require('./reply.cjs');

const usage = 'node deploy/qq-markdown/install.cjs --workspace DIR [--plugin DIR] [--apply | --check | --remove]';
const promptFile = path.resolve(__dirname, '../../official-bot/QQ_MARKDOWN_PROMPT.md');
const anchor = '    const body = this.buildMessageBody(content, opts?.msgId, msgSeq, opts?.messageReference, opts?.inlineKeyboard);';

function stat(file) {
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (info?.isSymbolicLink()) throw Error('Refusing a symbolic link: ' + file);
  return info;
}

function read(file) {
  const info = stat(file);
  if (!info) return null;
  if (!info.isFile()) throw Error('Expected a regular file: ' + file);
  const bytes = fs.readFileSync(file);
  const text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes)) throw Error('Expected UTF-8: ' + file);
  return text;
}

function uniqueBlock(source, block, marker, remove, insert) {
  if (!source.includes(marker)) return remove ? source : insert();
  const start = source.indexOf(block);
  if (start < 0 || source.slice(0, start).includes(marker) || source.slice(start + block.length).includes(marker))
    throw Error('Managed section changed or duplicated: ' + marker + '. Review before updating.');
  return remove ? source.slice(0, start) + source.slice(start + block.length) : source;
}

function adaptPlugin(source, remove) {
  if (!source || source.split(anchor).length !== 2 ||
      !source.includes('async sendMessage(scope, targetId, content, creds, opts) {'))
    throw Error('Unknown QQBot sendMessage implementation');
  const marker = 'qq-group-markdown:wire';
  const block = [
    '', '    // ' + marker + ' begin',
    '    if (scope === "group" && opts?.msgId) {',
    '      (' + adaptGroupReply.toString().replace(/\r\n/g, '\n') + ')(body, {',
    '        markdownSupport: this.markdownSupport, reference: opts.messageReference',
    '      });',
    '    }',
    '    // ' + marker + ' end'
  ].join('\n');
  const result = uniqueBlock(source, block, marker, remove, () => source.replace(anchor, () => anchor + block));
  new Script(result, { filename: 'qqbot/dist/index.cjs' }); // syntax only
  return result;
}

function plan({ workspace, plugin, remove }) {
  if (!workspace) throw Error(usage);
  const root = fs.realpathSync(workspace);
  if (!fs.statSync(root).isDirectory()) throw Error('Not an OpenClaw workspace');
  const skill = path.join(root, 'skills', 'qq-group-markdown');
  for (const dir of [path.dirname(skill), skill]) {
    const info = stat(dir);
    if (info && !info.isDirectory()) throw Error('Expected directory: ' + dir);
  }
  const prompt = read(promptFile).replace(/\r\n/g, '\n');
  const rules = prompt.split('## 可直接使用的提示词\n')[1]?.split('\n## 排版示例')[0]?.trim();
  if (!rules || !prompt.includes('\n## 排版示例')) throw Error('Missing Markdown prompt');
  const trigger = '仅在准备 QQ 群聊正文时使用。保留当前群的发言条件、隐私和交付规则。';
  const skillText = [
    '---', 'name: qq-group-markdown',
    'description: 排版 QQ 群聊的解释、总结、排障、项目报告、对比和操作步骤。', '---',
    '', trigger, '', prompt.trimEnd(), ''
  ].join('\n');
  const marker = 'qq-group-markdown:prompt';
  const section = '<!-- ' + marker + ' begin -->\n## QQ 群消息排版\n\n' + trigger + '\n\n' +
    rules + '\n<!-- ' + marker + ' end -->\n';
  const changes = [];
  function edit(file, transform) {
    const before = read(file);
    const after = transform(before);
    if (before !== after) changes.push({ file, before, after });
  }
  edit(path.join(root, 'SOUL.md'), old => {
    if (old === null) return remove ? null : section;
    if (old.startsWith(section)) {
      return uniqueBlock(old, section, marker, remove, () => old) || null;
    }
    const block = '\n\n' + section;
    return uniqueBlock(old, block, marker, remove, () => old + block);
  });
  edit(path.join(skill, 'SKILL.md'), old => {
    if (old !== null && old !== skillText) throw Error('Existing or edited qq-group-markdown skill. No overwrite.');
    return remove ? null : skillText;
  });
  if (plugin) {
    const dir = fs.realpathSync(plugin);
    const pkg = JSON.parse(read(path.join(dir, 'package.json')));
    if (pkg?.name !== '@tencent-connect/openclaw-qqbot' || pkg.version !== '2.0.4')
      throw Error('Only @tencent-connect/openclaw-qqbot 2.0.4 is supported');
    stat(path.join(dir, 'dist'));
    edit(path.join(dir, 'dist', 'index.cjs'), old => adaptPlugin(old, remove));
  }
  return changes;
}

function replace(file, expected, next) {
  if (read(file) !== expected) throw Error('File changed during install: ' + file);
  if (next === null) return fs.unlinkSync(file);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + randomUUID() + '.tmp';
  const mode = stat(file)?.mode & 0o777;
  try {
    fs.writeFileSync(tmp, next, { flag: 'wx', mode: 0o600 });
    if (mode) fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function apply(changes) {
  const done = [];
  try {
    for (const item of changes) {
      replace(item.file, item.before, item.after);
      done.push(item);
    }
  } catch (error) {
    for (const item of done.reverse()) replace(item.file, item.after, item.before);
    throw error;
  }
}

function main() {
  const { values } = parseArgs({ options: {
    workspace: { type: 'string' }, plugin: { type: 'string' },
    apply: { type: 'boolean' }, check: { type: 'boolean' }, remove: { type: 'boolean' },
    help: { type: 'boolean' }
  } });
  if (values.help) return console.log(usage);
  if ([values.apply, values.check, values.remove].filter(Boolean).length > 1) throw Error(usage);
  const changes = plan(values);
  if (!changes.length) return console.log(values.remove ? 'Already removed.' : 'Already installed.');
  for (const { file, after } of changes) console.log(after === null ? 'Remove' : 'Update', file);
  if (values.check) { process.exitCode = 1; return; }
  if (!values.apply && !values.remove) return console.log('Preview only. Use --apply to install.');
  apply(changes);
  console.log('Done. Restart the target OpenClaw gateway to load changes.');
}

if (require.main === module) {
  try { main(); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
module.exports = { plan, apply, adaptPlugin };
