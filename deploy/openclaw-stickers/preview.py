"""Generate bounded vision previews while retaining the original sticker bytes."""

import base64
import json
from io import BytesIO
from pathlib import Path
import sys

from PIL import Image


FORMATS = {'PNG': 'png', 'JPEG': 'jpg', 'GIF': 'gif', 'WEBP': 'webp', 'BMP': 'bmp'}
Image.MAX_IMAGE_PIXELS = 20_000_000


def prepare(path):
    if path.stat().st_size > 8 * 1024 * 1024:
        raise ValueError('image too large for sticker review')
    with Image.open(path) as source:
        ext = FORMATS[source.format]
        if min(source.size) < 32 or source.width * source.height > Image.MAX_IMAGE_PIXELS:
            raise ValueError('unsupported dimensions')
        frames = min(getattr(source, 'n_frames', 1), 120)
        samples = sorted({0, frames // 2, frames - 1})
        images = []
        for i in samples:
            source.seek(i)
            frame = source.convert('RGBA')
            frame.thumbnail((768, 768))
            preview = Image.new('RGB', frame.size, '#f0f0f0')
            preview.paste(frame, mask=frame.getchannel('A'))
            output = BytesIO()
            preview.save(output, format='JPEG', quality=82)
            images.append(base64.b64encode(output.getvalue()).decode())
            if i == 0:
                gray = list(preview.convert('L').resize((9, 8)).getdata())
                diff = [gray[y * 9 + x] > gray[y * 9 + x + 1] for y in range(8) for x in range(8)]
                fingerprint = f'{sum(int(bit) << index for index, bit in enumerate(diff)):016x}'
        return {'ext': ext, 'animated': frames > 1, 'fingerprint': fingerprint, 'images': images}


if __name__ == '__main__':
    print(json.dumps(prepare(Path(sys.argv[1]))))
