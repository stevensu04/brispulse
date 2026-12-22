"""Make the web app's logo and icon files from the owner's artwork, brand/dolphin.webp.

The artwork is ink on a transparent background, and the body is transparent too, so on a
dark surface the face would disappear. This fills the body (not the splashes beside it)
with white and writes the sizes the pages use.

Run from the repository root, only when the artwork changes:

    uv run --no-project --with pillow --with numpy --with scipy python brand/make_icons.py
"""

from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "frontend" / "public"
ASSETS = ROOT / "frontend" / "src" / "assets"
HOME_SCREEN_BACKGROUND = "#f4f9ff"
GAP = 80  # half the widest opening in the body's outline, in pixels of the cropped artwork


def square_artwork() -> Image.Image:
    """The artwork, cropped to its ink with a 10 px margin and centred on a square."""
    image = Image.open(Path(__file__).with_name("dolphin.webp")).convert("RGBA")
    left, top, right, bottom = image.getchannel("A").point(lambda a: 255 if a > 10 else 0).getbbox()
    image = image.crop((left - 10, top - 10, right + 10, bottom + 10))
    side = max(image.size)
    square = Image.new("RGBA", (side, side))
    square.paste(image, ((side - image.width) // 2, (side - image.height) // 2))
    return square


def body_mask(image: Image.Image) -> np.ndarray:
    """Where the body is: the largest connected piece of ink, its gaps bridged, filled in."""
    ink = np.asarray(image)[..., 3] > 60
    labels, count = ndimage.label(ink)
    outline = labels == 1 + int(np.argmax(ndimage.sum(ink, labels, range(1, count + 1))))
    outline = np.pad(outline, 2 * GAP)
    # Thicken the outline until its gaps close, take the holes, and grow them back.
    thick = ndimage.distance_transform_edt(~outline) <= GAP
    holes = ndimage.binary_fill_holes(thick) & ~thick
    body = (ndimage.distance_transform_edt(~holes) <= GAP) | ndimage.binary_fill_holes(outline)
    # The tail opens between the last wave and the outline: bridge that gap as well.
    closed = ndimage.distance_transform_edt(ndimage.binary_fill_holes(thick)) > GAP
    rows, columns = np.indices(body.shape)
    side = image.width
    tail = (rows - 2 * GAP > 0.82 * side) & (np.abs(columns - 2 * GAP - side / 2) < 0.2 * side)
    body |= closed & tail
    # Stay under the ink, so no white edge shows around it.
    return (ndimage.distance_transform_edt(body) > 3)[2 * GAP : -2 * GAP, 2 * GAP : -2 * GAP]


def main() -> None:
    artwork = square_artwork()
    white = np.full((*artwork.size[::-1], 4), 255, dtype=np.uint8)
    white[..., 3] = body_mask(artwork) * np.uint8(255)
    logo = Image.fromarray(white)
    logo.alpha_composite(artwork)

    def at(size: int) -> Image.Image:
        return logo.resize((size, size), Image.Resampling.LANCZOS)

    ASSETS.mkdir(exist_ok=True)
    at(120).save(ASSETS / "logo.webp", quality=90, method=6)  # 40 px, up to 3x screens
    at(48).save(PUBLIC / "favicon.png", optimize=True)
    # iOS draws transparent icons on black and rounds the corners itself.
    home = Image.new("RGBA", (180, 180), HOME_SCREEN_BACKGROUND)
    home.alpha_composite(at(152), (14, 14))
    home.convert("RGB").save(PUBLIC / "apple-touch-icon.png", optimize=True)


if __name__ == "__main__":
    main()
