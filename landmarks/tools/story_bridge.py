"""Builds Brisbane's Story Bridge in Blender and exports landmarks/story-bridge.glb.

    /Applications/Blender.app/Contents/MacOS/Blender --background \
        --python landmarks/tools/story_bridge.py -- [--blend FILE] [--glb FILE]

Written for Blender 5.2 (design plan §3.5). Run without options it rewrites the published
model, landmarks/story-bridge.glb. `--blend` also saves the editable scene, whose objects
are named after the bridge's parts. The meshes are built directly, with no modifiers, so
the result does not depend on Blender's defaults.

Axes: Blender's Z is up and its Y points along the bridge to the north; the glTF export
turns that into +Y up and north towards -Z, as in every model here. Metres. The origin is
the middle of the river span at water level.

Where the figures come from
---------------------------
Published (Queensland Heritage Register 600240, unless named):
  - two 82.1 m anchor spans; a 281.7 m main span made of two 93.9 m cantilevers and a
    93.9 m suspended span;
  - an 18.3 m deck between the trusses, with 3 m footways outside them on both sides;
  - to the south, 93 m of shallow steel Warren trusses under the deck, then 118 m of
    concrete spans and 72 m of walls (only the steel part is modelled: this scene's ground
    is flat, the real approach climbs onto the ridge of Kangaroo Point);
  - 30.4 m of clearance at mid-span and 74 m to the top (Wikipedia's infobox);
  - an anchor pier on the south bank only: the north end is held in the cliff (Wikipedia).
Derived: those spans are whole numbers of 38 ft 6 in (11.735 m) panels: 7 + 24 + 7. Photos
  show the same count.
Measured from a photo: the height of the top chord at each panel point (TOP_CHORD) and the
  depth of the floor, by fitting the photo's perspective to the known panel points (31
  points, 4 px rms in a 4,032 px wide image; the two halves of the bridge agree to about
  1 m). Wikimedia Commons, "Story Bridge, Brisbane, March 2020.jpg". The pattern of the
  verticals and diagonals comes from the same photo.
Estimated by eye: every pier's size, the arch, the number of approach spans, the bracing
  between the trusses, and the north abutment. Members are about twice as thick as the real
  ones, so that they stay visible at the follow camera's zoom (about 1 m per pixel).
"""

import argparse
import json
import math
import struct
import sys
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]

# ---------- dimensions (metres) ----------

PANEL = 38.5 * 0.3048  # 38 ft 6 in
PIER_AT = 12  # the main piers, in panels from mid-span
END_AT = 19  # the ends of the truss
HINGE_AT = 4  # the ends of the suspended span

SOFFIT = 30.4  # underside of the bottom chords
ROAD_LINE = 35.35  # the top of the footway's edge, from which TOP_CHORD was measured
RISE = 37.2  # from ROAD_LINE to the middle of the top chord over a main pier

# Height of the middle of the top chord above ROAD_LINE, as a fraction of RISE, at each
# panel point from mid-span (0) over the main pier (12) to the last post (18).
TOP_CHORD = [
    0.225, 0.2255, 0.227, 0.230, 0.236, 0.264, 0.319, 0.383, 0.467, 0.578,
    0.688, 0.830, 1.000, 0.820, 0.671, 0.545, 0.446, 0.379, 0.143,
]  # fmt: skip

TRUSS_X = 9.9  # truss centre lines
DECK_HALF = 13.5  # out to the footways' edges
ROAD_HALF = 9.0
ROAD_TOP = 34.7
SLAB_BOTTOM = 33.8
# Everything above the road ends here, inside the slab. Between the slab and the bottom chords
# there is a gap of over a metre, where members running on down to the chords would show as
# rows of loose pieces to anyone looking up from the river.
IN_SLAB = (SLAB_BOTTOM + ROAD_TOP) / 2

CHORD = 2.2  # width and depth of the chords
VERTICAL = (1.7, 1.4)  # across the bridge, along the bridge
DIAGONAL = (1.3, 1.1)
APPROACH = 93.0  # the steel approach spans south of the anchor pier
APPROACH_SPANS = 3

# ---------- colours (sRGB), as the stand-in's ----------

STEEL = "#66737d"
STEEL_LIGHT = "#7b8790"
FLOOR = "#59646c"
FOOTWAY = "#a3a9ac"
ROAD = "#70787e"
PARAPET = "#5d7a6d"  # the footways' green balustrades
PIER = "#cfcabd"
PIER_CAP = "#dbd7cc"
ROCK = "#a89a88"

ACROSS = Vector((1, 0, 0))
ALONG = Vector((0, 1, 0))
UP = Vector((0, 0, 1))


def y_of(k: float) -> float:
    return k * PANEL


def top_of(k: int) -> float:
    """Height of the middle of the top chord at panel point k."""
    if abs(k) == END_AT:
        return SOFFIT + CHORD / 2  # the end post runs into the bottom chord
    return ROAD_LINE + RISE * TOP_CHORD[abs(k)]


BOTTOM = SOFFIT + CHORD / 2


def in_slab(p: Vector) -> bool:
    south, north = y_of(-END_AT) - APPROACH, y_of(END_AT) + 4
    return abs(p.x) < DECK_HALF and south < p.y < north and SLAB_BOTTOM < p.z < ROAD_TOP


# ---------- mesh building ----------


class Part:
    """One named object: flat faces with a colour each, wound outwards."""

    def __init__(self, name: str):
        self.name = name
        self.vertices: list[Vector] = []
        self.faces: list[tuple[int, ...]] = []
        self.colours: list[str] = []

    def face(self, points, outward: Vector, colour: str) -> None:
        points = [Vector(p) for p in points]
        if all(in_slab(p) for p in points):
            return  # nobody can see it
        normal = (points[1] - points[0]).cross(points[2] - points[0])
        if normal.dot(outward) < 0:
            points.reverse()
        base = len(self.vertices)
        self.vertices.extend(points)
        self.faces.append(tuple(range(base, base + len(points))))
        self.colours.append(colour)

    def loft(self, rings, colour: str, caps=(True, True)) -> None:
        """Joins convex rings of the same number of points; caps close the two ends."""
        rings = [[Vector(p) for p in ring] for ring in rings]
        centres = [sum(ring, Vector()) / len(ring) for ring in rings]
        for a, b, ca, cb in zip(rings, rings[1:], centres, centres[1:]):
            middle = (ca + cb) / 2
            for i in range(len(a)):
                j = (i + 1) % len(a)
                quad = (a[i], a[j], b[j], b[i])
                self.face(quad, sum(quad, Vector()) / 4 - middle, colour)
        if caps[0]:
            self.face(rings[0], centres[0] - centres[1], colour)
        if caps[1]:
            self.face(rings[-1], centres[-1] - centres[-2], colour)

    def beam(self, p, q, w: float, h: float, colour: str, side=ACROSS, caps=False, end_at=None) -> None:
        """A bar from p to q, w wide along `side` and h deep. Its ends are left open when
        they are buried in other members, which saves triangles nobody can see. `end_at` cuts
        the q end off level at that height."""
        p, q = Vector(p), Vector(q)
        d = (q - p).normalized()
        s = (side - d * side.dot(d)).normalized()
        u = s.cross(d)
        ring = [s * (i * w / 2) + u * (j * h / 2) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        end = [q + o for o in ring]
        if end_at is not None:
            end = [e - d * ((e.z - end_at) / d.z) for e in end]
        self.loft([[p + o for o in ring], end], colour, (caps, caps))

    def sweep(self, points, w: float, h: float, colour: str, end_at: float) -> None:
        """A bar along a bent line in a plane of constant x, mitred at every bend. Both ends
        are cut off level at the height `end_at`, buried in another member, and left open."""
        points = [Vector(p) for p in points]
        directions = [(b - a).normalized() for a, b in zip(points, points[1:])]
        rings = []
        for i, p in enumerate(points):
            before = directions[max(i - 1, 0)]
            after = directions[min(i, len(directions) - 1)]
            normal = ACROSS.cross((before + after).normalized())
            depth = h / 2 / normal.dot(ACROSS.cross(after))
            rings.append(
                [p + ACROSS * (i * w / 2) + normal * (j * depth) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            )
        for ring, d in ((rings[0], directions[0]), (rings[-1], directions[-1])):
            ring[:] = [e - d * ((e.z - end_at) / d.z) for e in ring]
        self.loft(rings, colour, caps=(False, False))

    def block(self, x, y, z, colour: str, x_top=None, y_top=None, caps=(True, True)) -> None:
        """A box between (low, high) limits; x_top and y_top taper it."""

        def ring(xs, ys, height):
            return [(xs[0], ys[0], height), (xs[1], ys[0], height), (xs[1], ys[1], height), (xs[0], ys[1], height)]

        self.loft([ring(x, y, z[0]), ring(x_top or x, y_top or y, z[1])], colour, caps)

    def build(self, material, collection):
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata([tuple(v) for v in self.vertices], [], self.faces)
        mesh.materials.append(material)
        colours = mesh.color_attributes.new("Colour", "BYTE_COLOR", "CORNER")
        for polygon, colour in zip(mesh.polygons, self.colours):
            polygon.use_smooth = False
            rgb = [int(colour[i : i + 2], 16) / 255 for i in (1, 3, 5)]
            for corner in polygon.loop_indices:
                colours.data[corner].color_srgb = (*rgb, 1.0)
        mesh.color_attributes.active_color = colours
        mesh.validate()
        obj = bpy.data.objects.new(self.name, mesh)
        collection.objects.link(obj)
        return obj


# ---------- the trusses ----------


def trusses() -> list[Part]:
    top, bottom, verticals, diagonals = (
        Part("Top chords"),
        Part("Bottom chords"),
        Part("Verticals"),
        Part("Diagonals"),
    )

    for x in (-TRUSS_X, TRUSS_X):

        def at(k, z):
            return (x, y_of(k), z)

        def web(p, q, end_at=None):
            diagonals.beam(p, q, *DIAGONAL, STEEL_LIGHT, end_at=end_at)

        top.sweep([at(k, top_of(k)) for k in range(-END_AT, END_AT + 1)], CHORD, CHORD * 0.9, STEEL, IN_SLAB)
        bottom.beam(at(-END_AT - 0.1, BOTTOM), at(END_AT + 0.1, BOTTOM), CHORD + 0.3, CHORD, STEEL, caps=True)

        for k in range(-END_AT + 1, END_AT):
            tower = abs(k) == PIER_AT
            size = (2.0, 2.6) if tower else VERTICAL
            verticals.beam(at(k, IN_SLAB), at(k, top_of(k)), *size, STEEL if tower else STEEL_LIGHT)

        for side in (-1, 1):
            # The gusset where the chord turns over the main pier.
            peak = top_of(PIER_AT)
            y = y_of(side * PIER_AT)
            top.block(
                (x - 1.35, x + 1.35), (y - 2.6, y + 2.6), (peak - 2.2, peak + 1.45), STEEL, y_top=(y - 1.3, y + 1.3)
            )

            def node(k):
                """The middle of a vertical, where a K's two arms meet."""
                return at(side * k, BOTTOM + 0.45 * (top_of(k) - BOTTOM))

            # K panels either side of the main pier. The arms start half-way up the vertical
            # further from the pier and end at the top and bottom of the nearer one (every foot
            # points at the bottom chord, but stops inside the slab).
            for far, near in [(k, k + 1) for k in range(6, 12)] + [(k, k - 1) for k in range(13, 18)]:
                web(node(far), at(side * near, top_of(near)))
                web(node(far), at(side * near, BOTTOM), IN_SLAB)
            # Single diagonals: (panel point of the top end, panel point of the foot).
            for head, foot in ((1, 0), (2, 1), (3, 2), (3, 4), (4, 5), (5, 6), (18, 17)):
                web(at(side * head, top_of(head)), at(side * foot, BOTTOM), IN_SLAB)
            # The struts that steady the tall posts over the pier.
            for k in (11, 13):
                diagonals.beam(node(k), at(side * PIER_AT, node(k)[2]), 1.0, 0.8, STEEL_LIGHT)
    return [top, bottom, verticals, diagonals]


def bracing() -> Part:
    """What ties the two trusses together above the traffic."""
    part = Part("Bracing")
    inner = TRUSS_X
    for k in range(-END_AT + 2, END_AT - 1):
        y, top = y_of(k), top_of(k)
        strut = 1.8 if abs(k) == PIER_AT else 1.0
        part.beam((-inner, y, top - 0.1), (inner, y, top - 0.1), 1.0, strut, STEEL_LIGHT, side=ALONG)
        # Zigzag in the plane of the top chords.
        if k < END_AT - 2:
            sign = 1 if k % 2 else -1
            part.beam(
                (-sign * inner, y, top), (sign * inner, y_of(k + 1), top_of(k + 1)), 0.9, 0.7, STEEL_LIGHT, side=ALONG
            )
        # Sway frames: an inverted V over a cross-beam, as at the portals. The real bridge has
        # one at every tall panel point; every second one keeps the truss legible from afar.
        if abs(k) in (8, 10, 12, 14, 16):
            beam_at = ROAD_LINE + max(6.5, (top - ROAD_LINE) * 0.45)
            part.beam((-inner, y, beam_at), (inner, y, beam_at), 0.9, 1.0, STEEL_LIGHT, side=ALONG)
            for x in (-inner, inner):
                part.beam((x, y, beam_at), (0, y, top - 0.3), 0.8, 0.8, STEEL_LIGHT, side=ALONG)
    return part


# ---------- the roadway ----------


def deck() -> list[Part]:
    south, north = y_of(-END_AT) - APPROACH, y_of(END_AT) + 4  # as in in_slab()
    slab = Part("Deck")
    edge = [(-DECK_HALF, SLAB_BOTTOM), (DECK_HALF, SLAB_BOTTOM), (DECK_HALF, ROAD_TOP), (-DECK_HALF, ROAD_TOP)]
    ends = [[(x, y, z) for x, z in edge] for y in (south, north)]
    slab.face([ends[0][0], ends[0][1], ends[1][1], ends[1][0]], -UP, FLOOR)
    for a, b, out in ((1, 2, ACROSS), (3, 0, -ACROSS)):
        slab.face([ends[0][a], ends[0][b], ends[1][b], ends[1][a]], out, FOOTWAY)
    slab.face(ends[0], -ALONG, FOOTWAY)
    slab.face(ends[1], ALONG, FOOTWAY)
    # The top is three strips side by side, so nothing lies on top of anything else.
    for x0, x1, colour in (
        (-DECK_HALF, -ROAD_HALF, FOOTWAY),
        (-ROAD_HALF, ROAD_HALF, ROAD),
        (ROAD_HALF, DECK_HALF, FOOTWAY),
    ):
        slab.face([(x0, south, ROAD_TOP), (x1, south, ROAD_TOP), (x1, north, ROAD_TOP), (x0, north, ROAD_TOP)], UP, colour)

    parapets = Part("Parapets")
    for x in (-DECK_HALF, DECK_HALF):
        parapets.block((x - 0.3, x + 0.3), (south + 0.4, north - 0.4), (ROAD_TOP - 0.6, ROAD_TOP + 1.3), PARAPET)

    floor = Part("Floor beams")
    for k in range(-END_AT, END_AT + 1):
        # Cross-beams reach out under the footways, which hang outside the trusses.
        y = y_of(k)
        foot = [(-10.8, 32.3), (10.8, 32.3)]
        head = [(13.1, SLAB_BOTTOM + 0.1), (-13.1, SLAB_BOTTOM + 0.1)]
        south_face, north_face = ([(x, y + dy, z) for x, z in foot + head] for dy in (-0.55, 0.55))
        floor.face(south_face, -ALONG, FLOOR)
        floor.face(north_face, ALONG, FLOOR)
        for i, j, out in ((0, 1, -UP), (1, 2, ACROSS), (3, 0, -ACROSS)):
            floor.face([south_face[i], south_face[j], north_face[j], north_face[i]], out, FLOOR)
    for x in (-5.0, 0.0, 5.0):
        floor.beam((x, y_of(-END_AT), 33.4), (x, y_of(END_AT), 33.4), 0.9, 1.2, FLOOR)
    return [slab, parapets, floor]


def approach() -> Part:
    """The shallow Warren trusses that carry the southern approach under its deck."""
    part = Part("Approach trusses")
    span = APPROACH / APPROACH_SPANS
    start = y_of(-END_AT) - 1.5
    end = y_of(-END_AT) - APPROACH + 0.8
    for x in (-7.5, 7.5):
        for z in (30.9, 33.6):
            # A little longer than the diagonals, whose open ends would stick out otherwise.
            part.beam((x, start + 0.2, z), (x, end - 0.2, z), 1.3, 0.9, STEEL, caps=True)
        count = 4 * APPROACH_SPANS
        step = (start - end) / count
        for i in range(count):
            low, high = (30.9, 33.6) if i % 2 == 0 else (33.6, 30.9)
            part.beam((x, start - i * step, low), (x, start - (i + 1) * step, high), 0.9, 0.7, STEEL_LIGHT)
    for i in range(APPROACH_SPANS + 1):
        y = min(start, y_of(-END_AT) - i * span + (0.8 if i == APPROACH_SPANS else 0))
        part.beam((-7.5, y, 32.2), (7.5, y, 32.2), 1.0, 1.6, STEEL_LIGHT, side=ALONG, caps=True)
    return part


# ---------- concrete ----------


def arched_wall(part: Part, y, half: float, z_top: float, opening: float, spring: float) -> None:
    """The wall between a pier's two shafts, with a round-headed opening down to the ground."""
    steps = 10
    arc = [
        (opening * math.cos(math.pi * i / steps), spring + opening * math.sin(math.pi * i / steps))
        for i in range(steps + 1)
    ]
    for face_y, out in ((y[0], -ALONG), (y[1], ALONG)):
        for sign in (-1, 1):
            xs = (sign * opening, sign * half)
            jamb = [(xs[0], 0), (xs[1], 0), (xs[1], z_top), (xs[0], z_top), (xs[0], spring)]
            part.face([(x, face_y, z) for x, z in jamb], out, PIER)
        for (x0, z0), (x1, z1) in zip(arc, arc[1:]):
            part.face([(x0, face_y, z0), (x1, face_y, z1), (x1, face_y, z_top), (x0, face_y, z_top)], out, PIER)
    centre = Vector((0, 0, spring))
    inside = [(opening, 0), *arc, (-opening, 0)]
    for (x0, z0), (x1, z1) in zip(inside, inside[1:]):
        middle = Vector(((x0 + x1) / 2, 0, (z0 + z1) / 2))
        inward = Vector((-middle.x, 0, 0)) if min(z0, z1) == 0 else centre - middle
        part.face([(x0, y[0], z0), (x1, y[0], z1), (x1, y[1], z1), (x0, y[1], z0)], inward, PIER)
    part.face([(-half, y[0], z_top), (half, y[0], z_top), (half, y[1], z_top), (-half, y[1], z_top)], UP, PIER)


def pier(name: str, y: float, half_top: float, half_base: float, arch: bool, shaft: float = 3.1) -> Part:
    """Two tapering shafts under the trusses, joined by a wall."""
    part = Part(name)
    cap = 28.0
    for x in (-TRUSS_X, TRUSS_X):
        base, top = shaft + 0.8, shaft
        part.block(
            (x - base, x + base), (y - half_base, y + half_base), (0, cap), PIER,
            x_top=(x - top, x + top), y_top=(y - half_top, y + half_top), caps=(False, False),
        )  # fmt: skip
        part.block(
            (x - top - 0.5, x + top + 0.5), (y - half_top - 0.5, y + half_top + 0.5), (cap - 0.4, cap + 1.7), PIER_CAP
        )
        # The steel bearing between the pier and the bottom chord.
        part.block((x - 1.6, x + 1.6), (y - 1.5, y + 1.5), (cap + 1.5, SOFFIT + 0.4), STEEL)
    if arch:
        arched_wall(part, (y - half_top * 0.55, y + half_top * 0.55), TRUSS_X - 2, cap - 1.0, 4.9, 15.5)
    else:
        part.block((-TRUSS_X, TRUSS_X), (y - half_top * 0.6, y + half_top * 0.6), (cap - 3.5, cap - 0.9), PIER)
    return part


def abutment() -> Part:
    """The north end, held in the cliff behind Howard Smith Wharves: a stub of rock here,
    because the scene has no terrain yet."""
    part = Part("North abutment")
    y = y_of(END_AT)
    for x, south, north, z, x_top, south_top, north_top in (
        (17.0, 9.0, 13.0, (0, 17.0), 15.6, 6.5, 11.0),
        (14.8, 5.0, 10.0, (16.5, 30.0), 14.2, 3.4, 8.0),
    ):
        part.block(
            (-x, x), (y - south, y + north), z, ROCK,
            x_top=(-x_top, x_top), y_top=(y - south_top, y + north_top), caps=(False, True),
        )  # fmt: skip
    part.block((-13.0, 13.0), (y - 2, y + 6.5), (29.5, 34.2), PIER, caps=(False, True))
    return part


def concrete() -> list[Part]:
    main, anchor = y_of(PIER_AT), y_of(END_AT)
    parts = [
        pier("Main pier south", -main, 4.0, 4.9, arch=True),
        pier("Main pier north", main, 4.0, 4.9, arch=True),
        pier("Anchor pier", -anchor, 2.8, 3.5, arch=True),
        abutment(),
    ]
    piers = Part("Approach piers")
    for i in range(1, APPROACH_SPANS + 1):
        y = -anchor - APPROACH * i / APPROACH_SPANS + (1.6 if i == APPROACH_SPANS else 0)
        # The last one is a solid wall: the model stops here, and the deck should not look cut.
        shafts = ((-9.3, 9.3),) if i == APPROACH_SPANS else ((-9.2, -5.8), (5.8, 9.2))
        for west, east in shafts:
            piers.block(
                (west, east), (y - 1.6, y + 1.6), (0, 29.0), PIER,
                x_top=(west + 0.3, east - 0.3), y_top=(y - 1.2, y + 1.2), caps=(False, False),
            )  # fmt: skip
        piers.block((-9.8, 9.8), (y - 1.5, y + 1.5), (28.6, 30.6), PIER_CAP)
    return [*parts, piers]


# ---------- scene, files and checks ----------


def colours_to_bytes(path: Path) -> None:
    """Rewrites the vertex colours as 8-bit (the exporter always writes 16-bit), which takes
    4 bytes off every vertex. Both are plain glTF 2.0, with no extension needed."""
    data = path.read_bytes()
    json_length = struct.unpack_from("<I", data, 12)[0]
    gltf = json.loads(data[20 : 20 + json_length])
    binary = data[28 + json_length :]
    colours = {p["attributes"]["COLOR_0"] for mesh in gltf["meshes"] for p in mesh["primitives"]}
    views = {gltf["accessors"][i]["bufferView"]: gltf["accessors"][i] for i in colours}
    out = bytearray()
    for index, view in enumerate(gltf["bufferViews"]):
        start = view.get("byteOffset", 0)
        chunk = binary[start : start + view["byteLength"]]
        if index in views:
            if views[index]["componentType"] != 5123:
                raise SystemExit("the exporter's colours are no longer 16-bit: check colours_to_bytes")
            chunk = bytes(round(value / 257) for (value,) in struct.iter_unpack("<H", chunk))
            views[index]["componentType"] = 5121
        view.update(byteOffset=len(out), byteLength=len(chunk))
        out += chunk + bytes(-len(chunk) % 4)
    gltf["buffers"][0]["byteLength"] = len(out)
    text = json.dumps(gltf, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    header = struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(out))
    path.write_bytes(
        header + struct.pack("<I4s", len(text), b"JSON") + text + struct.pack("<I4s", len(out), b"BIN\0") + out
    )


def main() -> None:
    parser = argparse.ArgumentParser(prog="story_bridge.py")
    parser.add_argument("--glb", type=Path, default=ROOT / "landmarks" / "story-bridge.glb")
    parser.add_argument("--blend", type=Path, help="also save the editable Blender file here")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"

    material = bpy.data.materials.new("story-bridge")
    material.use_nodes = True
    material.use_backface_culling = True  # exported as single-sided
    nodes, links = material.node_tree.nodes, material.node_tree.links
    shader = nodes["Principled BSDF"]
    shader.inputs["Roughness"].default_value = 1.0
    shader.inputs["Metallic"].default_value = 0.0
    colour = nodes.new("ShaderNodeVertexColor")
    colour.layer_name = "Colour"
    links.new(colour.outputs["Color"], shader.inputs["Base Color"])

    collection = bpy.data.collections.new("Story Bridge")
    scene.collection.children.link(collection)
    parts = [*trusses(), bracing(), *deck(), approach(), *concrete()]
    objects = [part.build(material, collection) for part in parts]

    corners = [v.co for obj in objects for v in obj.data.vertices]
    triangles = sum(len(p.vertices) - 2 for obj in objects for p in obj.data.polygons)
    # Whole faces, not just corners: a long beam has no corner in the channel it crosses.
    bank = y_of(PIER_AT) - 6
    channel = math.inf
    for obj in objects:
        for polygon in obj.data.polygons:
            points = [obj.data.vertices[i].co for i in polygon.vertices]
            if min(p.y for p in points) < bank and max(p.y for p in points) > -bank:
                channel = min(channel, *(p.z for p in points))
    if channel < 30:
        raise SystemExit(f"the river channel is not clear: something is {channel:.2f} m above the water")
    for obj in objects:
        if obj.name in ("Top chords", "Verticals", "Diagonals", "Bracing"):
            low = min(v.co.z for v in obj.data.vertices)
            if low < SLAB_BOTTOM:
                raise SystemExit(f"{obj.name} show under the deck: down to {low:.2f} m")
    if min(v.z for v in corners) != 0:
        raise SystemExit("the piers must stand at the water level")

    if args.blend:
        # Show the vertex colours, and the whole bridge, as soon as the file is opened.
        scene.render.engine = "BLENDER_WORKBENCH"
        scene.display.shading.color_type = "VERTEX"
        for screen in bpy.data.screens:
            for space in (area.spaces.active for area in screen.areas if area.type == "VIEW_3D"):
                space.shading.color_type = "VERTEX"
                space.clip_end = 5000
                space.region_3d.view_location = (0, 0, 35)
                space.region_3d.view_distance = 600
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=str(args.blend.resolve()), check_existing=False)

    bpy.ops.export_scene.gltf(
        filepath=str(args.glb.resolve()),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=False,
        export_vertex_color="ACTIVE",
        export_all_vertex_colors=False,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_draco_mesh_compression_enable=False,
    )
    colours_to_bytes(args.glb)
    low = [min(v[i] for v in corners) for i in range(3)]
    high = [max(v[i] for v in corners) for i in range(3)]
    print(
        f"story-bridge.glb: {triangles} triangles in {len(objects)} parts, {args.glb.stat().st_size} bytes; "
        f"east-west {low[0]:.1f}..{high[0]:.1f}, north-south {low[1]:.1f}..{high[1]:.1f}, "
        f"height {low[2]:.1f}..{high[2]:.1f} m; river channel clear to {channel:.2f} m"
    )


main()
