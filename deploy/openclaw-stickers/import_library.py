"""Import a local Chinese reaction-image library from published catalogs."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
from html.parser import HTMLParser
import json
from io import BytesIO
from pathlib import Path
import re
from urllib.parse import quote, unquote, urljoin, urlsplit
from urllib.request import Request, urlopen

from PIL import Image


BQB = 'https://zhaoolee.com/ChineseBQB/'
EMOJI = 'https://github.com/getActivity/EmojiPackage'
CAPOO = 'https://cst-cat.github.io/capoo-gallery/'
TRENDS = 'https://www.fabiaoqing.com/'
MAX_BYTES = 8 * 1024 * 1024
FORMATS = {'PNG': 'png', 'JPEG': 'jpg', 'GIF': 'gif', 'WEBP': 'webp'}


def read(url, limit=MAX_BYTES):
    headers = {'User-Agent': 'Mozilla/5.0 (compatible; OpenClaw reaction library)'}
    if urlsplit(url).hostname == 'img.soutula.com':
        headers['Referer'] = TRENDS
    with urlopen(Request(url, headers=headers), timeout=12) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError('resource exceeds download limit')
    return data


def read_json(url):
    return json.loads(read(url, 16 * 1024 * 1024))


def clean_name(value):
    return re.sub(r'^[\d\s_.-]+|[a-fA-F0-9]{16,}', '', Path(unquote(value)).stem).strip(' _-')


def bqb_entries():
    packs = {
        '熊猫|金馆长': 85, '喵星人|猫猫|猫咪': 85, '企鹅': 30,
        '甄嬛|三国|同福客栈|还珠': 65, '滑稽|斗图之王|蘑菇头|柴犬|狗头': 65,
    }
    rows = read_json(urljoin(BQB, 'catalog/search.json'))
    for category, limit in packs.items():
        items = [item for item in rows if re.search(category, item['categoryTitle'])]
        # Keep varied and legible entries first, then fill with visual-only reactions.
        items.sort(key=lambda item: (not bool(re.search(r'[\u4e00-\u9fff]{2}', clean_name(item['name']))), item['id']))
        for item in items[:limit]:
            if not re.fullmatch(r'media/[0-9a-f]+\.(?:jpeg|jpg|png|gif|webp)', item['src'], re.I):
                continue
            title = item['categoryTitle']
            yield (urljoin(BQB, item['src']), 'ChineseBQB', clean_name(item['name']) or title, title, '')


def emoji_entries():
    url = 'https://api.github.com/repos/getActivity/EmojiPackage/git/trees/master?recursive=1'
    items = read_json(url)['tree']
    for category in ('反问', '敷衍', '夸奖', '背锅', '斗图', '回答', '操作', '动图'):
        paths = [x['path'] for x in items if x['type'] == 'blob' and x['path'].startswith(category + '/')]
        for path in paths[:9]:
            if Path(path).suffix.lower() in ('.jpg', '.jpeg', '.png', '.gif', '.webp'):
                yield ('https://raw.githubusercontent.com/getActivity/EmojiPackage/master/' + quote(path),
                       'EmojiPackage', clean_name(path) or category, category, '')


def capoo_entries():
    rows = read_json(urljoin(CAPOO, 'data/gallery.json'))
    if isinstance(rows, dict):
        rows = rows.get('items', rows.get('stickers', []))
    emotions = ('鼓掌', '大笑', '摇头', '点头', '白眼', '拍桌', '吃', '跑', '围观', '震惊')
    for emotion in emotions:
        items = [item for item in rows if emotion in (item.get('action', '') + item.get('description', ''))]
        for item in items[:4]:
            pack = item.get('folder', '')
            file = item.get('gif', '')
            if not pack or '/' in pack or not re.fullmatch(r'[\w.-]+\.gif', file):
                continue
            url = urljoin(CAPOO, 'gifs/' + quote(pack) + '/' + quote(file))
            yield (url, 'Capoo Vault', item.get('description', '') or '咖波', '咖波 GIF',
                   ' '.join([item.get('action', ''), item.get('emotion', ''), *item.get('tags', [])]))


class TrendImages(HTMLParser):
    def __init__(self):
        super().__init__()
        self.images = []

    def handle_starttag(self, tag, attributes):
        if tag != 'img':
            return
        attr = dict(attributes)
        source = attr.get('data-original') or attr.get('data-src') or attr.get('src') or ''
        url = urljoin(TRENDS, source)
        title = attr.get('alt') or attr.get('title') or ''
        if urlsplit(url).hostname == 'img.soutula.com' and len(title) >= 3:
            self.images.append((url, '发表情', title[:100], '热门反应图', ''))


def trend_entries():
    page = TrendImages()
    page.feed(read(TRENDS).decode())
    suitable = ('猫', '小狗', '企鹅', '仓鼠', '假动作', '发呆', '围观', '震惊', '同意', '鼓掌')
    return [item for item in page.images if any(key in item[2] for key in suitable)][:18]


def import_library(directory, trends_only=False, local_manifest=None):
    assets = directory / 'assets'
    assets.mkdir(parents=True, exist_ok=True)
    index = directory / 'index.json'
    rows = json.loads(index.read_text(encoding='utf-8')) if index.exists() else []
    known = {row['url'] for row in rows if (assets / row['file']).is_file()}
    rows = [row for row in rows if row['url'] in known]
    hashes = {row['id'] for row in rows}
    candidates = {}
    sources = (trend_entries,) if trends_only else (bqb_entries, emoji_entries, capoo_entries, trend_entries)
    local_files = {}
    if local_manifest:
        for item in json.loads(local_manifest.read_text(encoding='utf-8-sig')):
            file = local_manifest.parent / Path(item['file']).name
            if item['url'] not in known and file.is_file():
                candidates[item['url']] = (item['url'], item['origin'], item['title'], item['category'], item.get('tags', ''))
                local_files[item['url']] = file
    else:
        for source in sources:
            try:
                for item in source():
                    if item[0] not in known:
                        candidates[item[0]] = item
            except (ValueError, OSError, KeyError) as error:
                print(f'{source.__name__}: {type(error).__name__}', flush=True)

    def fetch(item):
        url, origin, title, category, tags = item
        try:
            local = local_files.get(url)
            if local and local.stat().st_size > MAX_BYTES:
                return None
            data = local.read_bytes() if local else read(url)
            with Image.open(BytesIO(data)) as image:
                ext = FORMATS.get(image.format)
                if not ext or min(image.size) < 48 or max(image.size) > 4096:
                    return None
                animated = bool(getattr(image, 'is_animated', False))
                if animated and ext != 'gif':
                    return None
                image.verify()
            ident = hashlib.sha256(data).hexdigest()
            return ({'id': ident, 'file': f'{ident}.{ext}', 'origin': origin, 'title': title,
                     'category': category, 'tags': tags, 'animated': animated, 'url': url}, data)
        except (OSError, ValueError, Image.DecompressionBombError):
            return None

    with ThreadPoolExecutor(max_workers=12) as pool:
        for result in pool.map(fetch, candidates.values()):
            if result is None:
                continue
            row, data = result
            if row['id'] not in hashes:
                (assets / row['file']).write_bytes(data)
                hashes.add(row['id'])
                rows.append(row)
    temporary = index.with_suffix('.tmp')
    temporary.write_text(json.dumps(rows, ensure_ascii=False), encoding='utf-8')
    temporary.replace(index)
    print(json.dumps({origin: sum(row['origin'] == origin for row in rows)
                      for origin in sorted({row['origin'] for row in rows})}, ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--trends-only', action='store_true')
    parser.add_argument('--local-manifest', type=Path, help='Import previously selected local assets with source metadata')
    args = parser.parse_args()
    import_library(args.directory, args.trends_only, args.local_manifest)
