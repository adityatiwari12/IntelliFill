from pathlib import Path
from PIL import Image, ImageDraw

output = Path(__file__).resolve().parents[1] / 'public' / 'icon'
output.mkdir(parents=True, exist_ok=True)
for size in (16, 32, 48, 128):
    scale = 8
    image = Image.new('RGBA', (size * scale, size * scale), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    def point(x, y):
        return (round(x * size * scale / 32), round(y * size * scale / 32))
    draw.rounded_rectangle([point(0, 0), point(31.8, 31.8)], radius=round(size * scale * .23), fill='#161622')
    width = max(8, round(size * scale * .07))
    for path in (((7, 13), (7, 7), (13, 7)), ((19, 7), (25, 7), (25, 13)), ((25, 19), (25, 25), (19, 25)), ((13, 25), (7, 25), (7, 19)), ((11, 16), (15, 20), (22, 12))):
        draw.line([point(x, y) for x, y in path], fill='#a5b4fc', width=width, joint='curve')
    image.resize((size, size), Image.Resampling.LANCZOS).save(output / f'{size}.png')
