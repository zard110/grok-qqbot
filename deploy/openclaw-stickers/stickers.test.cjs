const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { test } = require('node:test');
const { Stickers } = require('./stickers.cjs');

test('collects silently, preserves context and scopes, selects and delivers only once', async () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'qq-sticker-test-'));
  try {
    writeFileSync(path.join(directory, 'config.json'), JSON.stringify({ groups: {
      'default:first': { reply: true, collect: true, selfIds: ['our-bot'] },
      'default:second': { reply: true, collect: true },
    } }));
    const makeImage = (name) => {
      const file = path.join(directory, name);
      writeFileSync(file, name);
      return file;
    };
    const image = makeImage('reaction.gif');
    const photo = makeImage('private-photo.jpg');
    const other = makeImage('other-bot.png');
    const own = makeImage('own.png');
    const publicId = '1'.repeat(64);
    const assets = path.join(directory, 'public', 'assets');
    mkdirSync(assets, { recursive: true });
    writeFileSync(path.join(assets, `${publicId}.gif`), 'stub GIF');
    writeFileSync(path.join(assets, '..', 'index.json'), JSON.stringify([{ id: publicId,
      file: `${publicId}.gif`, title: '回头看戏 突然返场', tags: '回头看戏', origin: 'ChineseBQB', animated: true }]));
    let calls = 0;
    const stickers = new Stickers(directory, async (file) => {
      calls++;
      return { collect: file !== photo, caption: file === other ? '专用鼓掌' : '假装散场', visual: '转身回头看戏',
        usage: '反转返场', animated: file === image, ext: file === image ? 'gif' : 'png', fingerprint: '1234567890abcdef' };
    });
    const account = { accountId: 'default', appId: 'appId' };
    const makeContext = (id, sender, file, group = 'first', ref) => ({ state: {}, message: {
      kind: 'group', messageId: id, msgIdx: id, refMsgIdx: ref, groupOpenid: group, content: file ? '' : '又回来了',
      senderId: sender, senderName: sender, senderIsBot: sender.endsWith('bot'),
      attachments: file ? [{ content_type: file.endsWith('gif') ? 'image/gif' : 'image/png',
        url: `https://example.com/${path.basename(file)}`, filename: path.basename(file) }] : [],
    } });
    const download = (_url, name) => Promise.resolve(path.join(directory, name));
    for (const [id, sender, file] of [['one', 'member', image], ['two', 'little-bot', other],
      ['three', 'member', photo], ['four', 'our-bot', own], ['five', 'member', image]]) {
      const input = makeContext(id, sender, file);
      stickers.observe(input, account, download);
      await stickers.prepare(input, input.message, account, download);
    }
    assert.equal(calls, 3);
    const db = stickers.store();
    assert.equal(db.prepare('SELECT count(*) AS n FROM collection WHERE scope=?').get('default:first').n, 2);
    assert.equal(db.prepare('SELECT count(*) AS n FROM delivery').get().n, 0);
    const current = makeContext('six', 'member', null, 'first', 'one');
    stickers.observe(current, account, download);
    assert.match(stickers.context(current, current.message, account, download), /little-bot.*引用.*假装散场/);
    assert.deepEqual(stickers.search('default', 'qqbot:group:second', 'six', '专用鼓掌'), []);
    assert.deepEqual(stickers.search('default', 'qqbot:c2c:first', 'six', '专用鼓掌'), []);
    const ownSticker = db.prepare("SELECT id FROM collection WHERE caption='专用鼓掌'").get().id;
    const [saved] = stickers.search('default', 'qqbot:group:first', 'static', '专用鼓掌');
    assert.equal(saved.来源, '本群收藏');
    let staticSends = 0;
    const still = { accountId: 'default', qualifiedTarget: 'qqbot:group:first', replyToId: 'static',
      async sendMedia(_to, file, opts) {
        assert.equal(path.extname(file), '.png');
        assert.equal(opts.text, '行吧');
        staticSends++;
        return { messageId: 'static-reply' };
      } };
    await stickers.deliver({ text: `${saved.reply}\n行吧` }, { kind: 'final' }, still);
    assert.equal(staticSends, 1);
    assert.equal(db.prepare("SELECT state FROM delivery WHERE event='static'").get().state, 'sent');
    stickers.remove('default:first', ownSticker);
    assert.deepEqual(stickers.search('default', 'qqbot:group:first', 'six', '专用鼓掌'), []);
    const [selected] = stickers.search('default', 'qqbot:group:first', 'six', '回头看戏');
    assert.equal(selected.动图, true);
    assert.match(selected.reply, /^\[\[STICKER:[a-f0-9]+\]\]$/);
    let sends = 0;
    const ctx = { accountId: 'default', qualifiedTarget: 'qqbot:group:first', replyToId: 'six',
      async sendMedia(to, file, opts) {
        sends++;
        assert.equal(to, 'qqbot:group:first');
        assert.equal(path.basename(file), `${publicId}.gif`);
        assert.equal(opts.text, '');
        throw new Error('response lost');
      } };
    const payload = { text: selected.reply };
    assert.equal(await stickers.deliver(payload, { kind: 'final' }, { ...ctx, qualifiedTarget: 'qqbot:group:second' }), true);
    await Promise.all([stickers.deliver(payload, { kind: 'block' }, ctx), stickers.deliver(payload, { kind: 'final' }, ctx)]);
    assert.equal(sends, 1);
    assert.equal(db.prepare("SELECT state FROM delivery WHERE event='six'").get().state, 'unknown');
    assert.equal(await stickers.deliver({ text: '普通回复' }, { kind: 'final' }, ctx), false);
    db.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
