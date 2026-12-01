const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { stickers } = require('./stickers.cjs');

const [action = 'status', value, explicitGroup] = process.argv.slice(2);
const directory = process.env.OPENCLAW_STICKER_DIR || path.join(os.homedir(), '.openclaw', 'stickers');
const file = path.join(directory, 'config.json');
const config = JSON.parse(fs.readFileSync(file, 'utf8'));
const groups = Object.keys(config.groups);
const group = explicitGroup ?? (groups.length === 1 ? groups[0] : null);
if (!group || !Object.hasOwn(config.groups, group)) {
  throw new Error('Specify a configured group scope as the third argument');
}

if (action === 'status') {
  const db = stickers.store();
  const media = stickers.catalog();
  const counts = {};
  for (const entry of media) counts[entry.origin] = (counts[entry.origin] ?? 0) + 1;
  console.log(JSON.stringify({ ...config.groups[group], selfIds: undefined, selfNames: undefined,
    public: counts, animated: media.filter((entry) => entry.animated).length,
    collected: db.prepare('SELECT count(*) AS count FROM collection WHERE scope=?').get(group).count }, null, 2));
} else if (action === 'list') {
  const entries = stickers.store().prepare('SELECT id,caption,visual,animated FROM collection WHERE scope=?').all(group);
  console.log(JSON.stringify(entries, null, 2));
} else if (action === 'remove') {
  console.log(stickers.remove(group, value) ? 'Removed' : 'Suppressed for this group');
} else if (action === 'collect' || action === 'reply') {
  if (value !== 'on' && value !== 'off') throw new Error('Choose on or off');
  config.groups[group][action] = value === 'on';
  const temp = `${file}.${process.pid}`;
  fs.writeFileSync(temp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(temp, file);
  console.log(`${action} ${value}`);
} else {
  throw new Error('Use status, list, remove ID, collect on|off, or reply on|off');
}
