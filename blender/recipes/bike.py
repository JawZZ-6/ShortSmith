# SPDX-License-Identifier: GPL-3.0-or-later  (runs inside Blender, whose Python API is GPL)
#
# Bike prep recipe (J's world design 2026-12-11, section 2). Prep only: it imports a downloaded bike, bakes its
# transforms, deletes logo parts, turns it to face glTF -Z with +Y up, scales it to the real wheelbase, stands it on the
# ground with the contact midpoint at the origin, and groups the moving parts under pivot nodes named grp_<group>:
#   grp_steer > grp_forkSlider > grp_wheelFront,   grp_swingarm > grp_wheelRear,   levers under grp_steer.
# It never adds geometry. Writes model.glb, rig.json (what it measured) and report.json.
#
# Run: blender --background --factory-startup --python bike.py -- <input.glb> <map.json> <out dir>

import json
import math
import os
import re
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector


def fail(msg):
    print('RECIPE_ERROR: ' + msg)
    sys.exit(1)


argv = sys.argv[sys.argv.index('--') + 1:]
SRC, MAP_FILE, OUT = argv[0], argv[1], argv[2]
MAP = json.load(open(MAP_FILE, encoding='utf-8'))
FORK_TRAVEL_M = float((MAP.get('physics') or {}).get('forkTravelM', 0.12))
TEXTURE_CAP = 2048

# glTF (Y up) <-> Blender (Z up): glTF (x, y, z) is Blender (x, -z, y).
AXES = {'+X': (1, 0, 0), '-X': (-1, 0, 0), '+Y': (0, 1, 0), '-Y': (0, -1, 0), '+Z': (0, 0, 1), '-Z': (0, 0, -1)}


def gltf_to_bl(v):
    return Vector((v[0], -v[2], v[1]))


def bl_to_gltf(v):
    return [round(float(v[0]), 6), round(float(v[2]), 6), round(float(-v[1]), 6)]


bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)

# 1. Bake every mesh's world transform into its own (unshared) data and drop the hierarchy.
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
if not meshes:
    fail('the file has no meshes')
world = {o.name: o.matrix_world.copy() for o in meshes}
# The node each mesh hangs under in the download: some models name their parts on these (Wheel-F_40 > Object_128).
PARENT = {o.name: (o.parent.name if o.parent else '') for o in meshes}
for o in meshes:
    if o.data.users > 1:
        o.data = o.data.copy()
for o in meshes:
    o.parent = None
    o.matrix_world = Matrix.Identity(4)
    o.data.transform(world[o.name])
for o in list(bpy.context.scene.objects):
    if o.type != 'MESH':
        bpy.data.objects.remove(o, do_unlink=True)


def tris(objs):
    return sum(len(p.vertices) - 2 for o in objs for p in o.data.polygons)


def matches(o, pats):
    """A mesh matches a pattern by its own name or by the name of the node it hung under in the download."""
    names = [o.name, PARENT.get(o.name, '')]
    return any(re.search(p, n, re.IGNORECASE) for p in pats for n in names if n)


def islands(o):
    """The loose pieces of a mesh, as vertex index arrays. Vertices at the same place count as joined (downloads split
    them at every UV or normal seam)."""
    n = len(o.data.vertices)
    co = np.empty(n * 3)
    o.data.vertices.foreach_get('co', co)
    co = co.reshape(n, 3)
    parent = np.arange(n)

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb

    ed = np.empty(len(o.data.edges) * 2, dtype=np.int64)
    o.data.edges.foreach_get('vertices', ed)
    for a, b in ed.reshape(-1, 2):
        union(int(a), int(b))
    key = np.round(co / 1e-5).astype(np.int64)
    _, inv = np.unique(key, axis=0, return_inverse=True)
    first = {}
    for i, k in enumerate(inv.ravel()):
        if k in first:
            union(i, first[k])
        else:
            first[k] = i
    roots = np.array([find(i) for i in range(n)])
    return [np.nonzero(roots == r)[0] for r in np.unique(roots)], co


def keep_verts(o, keep, name):
    """A copy of mesh object o holding only the vertices in keep (and their faces), named name."""
    import bmesh
    c = o.copy()
    c.data = o.data.copy()
    c.name = name
    bpy.context.collection.objects.link(c)
    bm = bmesh.new()
    bm.from_mesh(c.data)
    bm.verts.ensure_lookup_table()
    ks = set(int(i) for i in keep)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.index not in ks], context='VERTS')
    bm.to_mesh(c.data)
    bm.free()
    PARENT[name] = PARENT.get(o.name, '')
    return c


# 1b. Split nodes that hold several parts (models grouped by material): each loose piece whose centre is inside a box
# becomes <node>@<label>; the rest keeps the node's name.
for entry in MAP.get('split') or []:
    targets = [o for o in meshes if matches(o, [entry['node']])]
    if not targets:
        fail(f'the split node "{entry["node"]}" matched no part of the model')
    caught = {label: 0 for label in entry['boxes']}
    for o in targets:
        pieces, co = islands(o)
        to = {}
        for ids in pieces:
            p = co[ids]
            c = (p.min(0) + p.max(0)) / 2
            g = (c[0], c[2], -c[1])  # Blender -> glTF axes
            hit = [label for label, boxes in entry['boxes'].items()
                   if any(all(b[0][i] <= g[i] <= b[1][i] for i in range(3)) for b in boxes)]
            if len(hit) > 1:
                fail(f'a piece of {o.name} at ({g[0]:.3f}, {g[1]:.3f}, {g[2]:.3f}) is in the boxes of both {hit[0]} and {hit[1]}: make the boxes not overlap there')
            if hit:
                to.setdefault(hit[0], []).append(ids)
                caught[hit[0]] += 1
        if not to:
            continue
        taken = np.concatenate([np.concatenate(v) for v in to.values()])
        for label, parts in to.items():
            meshes.append(keep_verts(o, np.concatenate(parts), f'{o.name}@{label}'))
        rest = np.setdiff1d(np.arange(len(o.data.vertices)), taken)
        if len(rest):
            meshes.append(keep_verts(o, rest, o.name + '@rest'))
            # The remainder keeps the node's own name.
        meshes.remove(o)
        name = o.name
        bpy.data.objects.remove(o, do_unlink=True)
        if len(rest):
            meshes[-1].name = name
    for label, n in caught.items():
        if n == 0:
            fail(f'the split box "{label}" on "{entry["node"]}" caught no piece: check its corners (glTF axes of the download)')


# 1c. Logos printed in textures: fill the rectangle with the colour around it, in every image the material uses (the
# Stark Varg's signature is in its base colour and again in its gloss map).
def material_images(mat):
    if not mat or not mat.node_tree:
        return []
    return list({n.image.name: n.image for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image}.values())


def paint_rect(img, lp):
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)[::-1]  # rows from the top, like the map's uv
    u0, v0, u1, v1 = lp['uv']
    x0, x1 = int(math.floor(u0 * w)), int(math.ceil(u1 * w))
    y0, y1 = int(math.floor(v0 * h)), int(math.ceil(v1 * h))
    ring = 4
    outer = px[max(0, y0 - ring):min(h, y1 + ring), max(0, x0 - ring):min(w, x1 + ring)]
    mask = np.ones(outer.shape[:2], bool)
    mask[(y0 - max(0, y0 - ring)):(y0 - max(0, y0 - ring)) + (y1 - y0), (x0 - max(0, x0 - ring)):(x0 - max(0, x0 - ring)) + (x1 - x0)] = False
    fill = np.median(outer[mask], axis=0) if mask.any() else np.array([0.5, 0.5, 0.5, 1.0])
    px[y0:y1, x0:x1] = fill
    img.pixels.foreach_set(px[::-1].ravel())
    img.update()
    img.pack()


for lp in MAP.get('logoPaint') or []:
    imgs = material_images(bpy.data.materials.get(lp['material']))
    if not imgs:
        fail(f'logoPaint: the material "{lp["material"]}" has no image')
    for img in imgs:
        paint_rect(img, lp)


# 1d. Faces inside a box take another material of the model (letter-shaped holes in a panel get the panel's material).
for fm in MAP.get('faceMaterial') or []:
    mat = bpy.data.materials.get(fm['material'])
    if mat is None:
        fail(f'faceMaterial: the model has no material "{fm["material"]}"')
    hit = 0
    for o in [o for o in meshes if matches(o, [fm['node']])]:
        if not o.data.materials:
            o.data.materials.append(None)  # the faces outside the boxes keep having no material
        if mat.name not in [m.name for m in o.data.materials if m]:
            o.data.materials.append(mat)
        idx = [m.name if m else '' for m in o.data.materials].index(mat.name)
        for poly in o.data.polygons:
            c = poly.center
            g = (c.x, c.z, -c.y)  # Blender -> glTF axes (the transforms are baked)
            if any(all(b[0][i] <= g[i] <= b[1][i] for i in range(3)) for b in fm['boxes']):
                poly.material_index = idx
                hit += 1
    if hit == 0:
        fail(f'faceMaterial: no face of "{fm["node"]}" is inside its boxes: check their corners (glTF axes of the download)')


# 1e. Plain paint and finish for named materials.
def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


for name, fin in (MAP.get('materials') or {}).items():
    mat = bpy.data.materials.get(name)
    if mat is None or not mat.node_tree:
        fail(f'materials: the model has no material "{name}"')
    bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if bsdf is None:
        fail(f'materials: "{name}" is not a plain (principled) material')
    if 'color' in fin:
        inp = bsdf.inputs['Base Color']
        for link in list(inp.links):
            mat.node_tree.links.remove(link)
        h = fin['color']
        inp.default_value = [srgb_to_linear(int(h[i:i + 2], 16) / 255) for i in (1, 3, 5)] + [1.0]
    for key, socket in (('metallic', 'Metallic'), ('roughness', 'Roughness')):
        if key in fin:
            inp = bsdf.inputs[socket]
            for link in list(inp.links):
                mat.node_tree.links.remove(link)
            inp.default_value = fin[key]


# 2. Logos go first (with the badges split out of bigger parts as <node>@logo).
for o in [o for o in meshes if matches(o, MAP.get('logos', []) + ['@logo$'])]:
    meshes.remove(o)
    bpy.data.objects.remove(o, do_unlink=True)

# 3. Each mesh joins the first group whose patterns match it (order matters: wheels before the fork, and so on).
ORDER = ['wheelFront', 'wheelRear', 'forkSlider', 'steer', 'swingarm', 'leverBrake', 'leverClutch', 'kickstand', 'chain']
REQUIRED = ORDER[:5]
groups = {g: [] for g in ORDER}
for o in meshes:
    for g in ORDER:
        pats = MAP['parts'].get(g)
        if pats and matches(o, pats):
            groups[g].append(o)
            break
for g in REQUIRED:
    if not groups[g]:
        fail(f'the map group "{g}" matched no part of the model: check its patterns against the node names')


def verts(objs):
    arrs = []
    for o in objs:
        n = len(o.data.vertices)
        a = np.empty(n * 3, dtype=np.float64)
        o.data.vertices.foreach_get('co', a)
        arrs.append(a.reshape(n, 3))
    return np.concatenate(arrs) if arrs else np.zeros((0, 3))


def centre(objs):
    v = verts(objs)
    return Vector(((v.min(0) + v.max(0)) / 2).tolist())


# 4. Orientation from the wheels, checked against the map.
front, rear = centre(groups['wheelFront']), centre(groups['wheelRear'])
span = front - rear
if span.length < 1e-6:
    fail('the front and rear wheels are in the same place')
up = gltf_to_bl(AXES[MAP['up']])
declared = gltf_to_bl(AXES[MAP['forward']])
fwd = (span - span.dot(up) * up).normalized()
if math.degrees(fwd.angle(declared)) > 15:
    fail(f'the map says forward is {MAP["forward"]}, but the front wheel is not that way from the rear wheel: fix "forward" in the map')
side = fwd.cross(up)
src = Matrix((fwd, up, side)).transposed()  # columns: forward, up, side
dst = Matrix((Vector((0, 1, 0)), Vector((0, 0, 1)), Vector((0, 1, 0)).cross(Vector((0, 0, 1))))).transposed()
rot = (dst @ src.transposed()).to_4x4()
scale = MAP['wheelbaseM'] / span.length
T = Matrix.Scale(scale, 4) @ rot
for o in meshes:
    o.data.transform(T)

# 5. Ground and centre: lowest tyre point at z = 0, contact midpoint at the origin.
wheels = groups['wheelFront'] + groups['wheelRear']
front, rear = centre(groups['wheelFront']), centre(groups['wheelRear'])
ground = float(verts(wheels)[:, 2].min())
shift = Matrix.Translation(Vector((-(front.x + rear.x) / 2, -(front.y + rear.y) / 2, -ground)))
for o in meshes:
    o.data.transform(shift)
front, rear = centre(groups['wheelFront']), centre(groups['wheelRear'])


def radius(objs, c):
    v = verts(objs)
    return float(np.sqrt((v[:, 1] - c.y) ** 2 + (v[:, 2] - c.z) ** 2).max())


# 6. Pivots.
axis_objs = [o for o in meshes if matches(o, MAP['axis'])] if MAP.get('axis') else groups['forkSlider']
if not axis_objs:
    fail('the map "axis" patterns matched no part of the model')
fv = verts(axis_objs)
fc = fv.mean(0)
w, vecs = np.linalg.eigh(np.cov((fv - fc).T))
axis = Vector(vecs[:, int(np.argmax(w))].tolist()).normalized()
if axis.z < 0:
    axis = -axis
fc = Vector(fc.tolist())


def on_axis(p):
    return fc + axis * (p - fc).dot(axis)


steer_pivot = on_axis(Vector(verts(groups['steer']).mean(0).tolist()))
slider_pivot = on_axis(front)
sv = verts(groups['swingarm'])
ymax = sv[:, 1].max()
near = sv[sv[:, 1] > ymax - 0.05 * (ymax - sv[:, 1].min())]
swing_pivot = Vector((0.0, float(ymax), float(near[:, 2].mean())))

pivots = {'steer': steer_pivot, 'forkSlider': slider_pivot, 'wheelFront': front, 'wheelRear': rear, 'swingarm': swing_pivot}
for g in ORDER[5:]:
    if groups[g]:
        pivots[g] = centre(groups[g])

# The kickstand folds about its end nearest the middle of the bike (the bracket end); its foot is the far end. As drawn
# (folded or down), its leg swings down and out to the ground about the hinge that turns the leg's direction towards
# down-and-outward on its side: the runtime turns it until the foot touches the ground with the bike leaned onto it.
kick = None
if groups['kickstand']:
    kv = verts(groups['kickstand'])
    c = kv.mean(0)
    _, _, vt = np.linalg.svd(kv - c, full_matrices=False)
    d = vt[0]
    t = (kv - c) @ d
    ends = [Vector((c + d * t.min()).tolist()), Vector((c + d * t.max()).tolist())]
    k_pivot, k_foot = sorted(ends, key=lambda e: abs(e.y))  # Blender y is along the bike: nearer the middle hinges
    side = -1.0 if k_pivot.x < 0 else 1.0
    leg = (k_foot - k_pivot).normalized()
    down_out = Vector((0.35 * side, 0.0, -1.0)).normalized()
    hinge = leg.cross(down_out)
    if hinge.length < 1e-3:  # drawn already pointing down and out: hinge across the bike
        hinge = Vector((0.0, 1.0, 0.0)).cross(leg)
    kick = {'pivot': k_pivot, 'foot': k_foot, 'hinge': hinge.normalized()}
    pivots['kickstand'] = k_pivot
parents = {'forkSlider': 'steer', 'wheelFront': 'forkSlider', 'wheelRear': 'swingarm', 'leverBrake': 'steer', 'leverClutch': 'steer'}

empties = {}
for g in ['steer', 'forkSlider', 'wheelFront', 'swingarm', 'wheelRear'] + ORDER[5:]:
    if g not in pivots:
        continue
    e = bpy.data.objects.new('grp_' + g, None)
    bpy.context.scene.collection.objects.link(e)
    e.location = pivots[g]
    empties[g] = e
bpy.context.view_layer.update()
for g, e in empties.items():
    p = parents.get(g)
    if p:
        e.parent = empties[p]
        e.matrix_parent_inverse = empties[p].matrix_world.inverted()
bpy.context.view_layer.update()
for g, objs in groups.items():
    for o in objs:
        o.parent = empties[g]
        o.matrix_parent_inverse = empties[g].matrix_world.inverted()

# 7. Rider points (right is glTF +X, which is Blender +X).
def side_verts(name):
    """The matched nodes' vertices on the point's side of the bike (left is -X); seat: all of them."""
    objs = [o for o in meshes if matches(o, MAP['points'][name])]
    if not objs:
        fail(f'the map point "{name}" matched no part of the model')
    v = np.concatenate([world_verts(o) for o in objs])
    if name.endswith('Left'):
        v = v[v[:, 0] < 0]
    elif name.endswith('Right'):
        v = v[v[:, 0] > 0]
    if len(v) < 3:
        fail(f'the map point "{name}" matched nothing on that side of the bike')
    return v, objs


def world_verts(o):
    return np.array([(o.matrix_world @ v.co)[:] for v in o.data.vertices], dtype=np.float64)


def grip(name):
    """The middle of that side's grip and its long axis (pointing outwards): where the palm goes, not the bar end."""
    v, _ = side_verts(name)
    lo, hi = v.min(0), v.max(0)
    c = (lo + hi) / 2
    w, vecs = np.linalg.eigh(np.cov((v - v.mean(0)).T))
    a = Vector(vecs[:, int(np.argmax(w))].tolist()).normalized()
    if a.x * (1 if name.endswith('Right') else -1) < 0:
        a = -a
    return Vector(c.tolist()), a


def peg(name):
    """The middle of that side's peg, on its top surface: where the ball of the boot rests."""
    v, _ = side_verts(name)
    lo, hi = v.min(0), v.max(0)
    c = (lo + hi) / 2
    return Vector((c[0], c[1], hi[2]))


def seat_surface():
    """The seat's highest point (older rigs' seat point) and its height along the centreline every 2 cm (front to back),
    found by casting rays straight down onto the seat."""
    from mathutils.bvhtree import BVHTree
    v, objs = side_verts('seat')
    lo, hi = v.min(0), v.max(0)
    c = (lo + hi) / 2
    tree = BVHTree.FromPolygons([tuple(p) for o in objs for p in [(o.matrix_world @ x.co) for x in o.data.vertices]],
                                [tuple(i + sum(len(q.data.vertices) for q in objs[:k]) for i in poly.vertices)
                                 for k, o in enumerate(objs) for poly in o.data.polygons])
    prof = []
    y = float(lo[1])
    while y <= hi[1] + 1e-9:
        hit = tree.ray_cast(Vector((0.0, y, float(hi[2]) + 0.5)), Vector((0, 0, -1)))
        if hit[0] is not None:
            prof.append([round(-y, 4), round(float(hit[0].z), 4)])
        y += 0.02
    if len(prof) < 3:
        fail('the seat has no surface along the bike\'s centreline: check the map\'s seat patterns')
    prof.sort()
    return Vector((c[0], c[1], hi[2])), prof


grips = {s: grip('grip' + s) for s in ('Left', 'Right')}
seat_top, seat_profile = seat_surface()
points = {
    'seat': bl_to_gltf(seat_top),
    'gripLeft': bl_to_gltf(grips['Left'][0]),
    'gripRight': bl_to_gltf(grips['Right'][0]),
    'pegLeft': bl_to_gltf(peg('pegLeft')),
    'pegRight': bl_to_gltf(peg('pegRight')),
}

# 8. Textures no larger than the cap.
for img in bpy.data.images:
    if img.size[0] and max(img.size) > TEXTURE_CAP:
        k = TEXTURE_CAP / max(img.size)
        img.scale(max(1, int(img.size[0] * k)), max(1, int(img.size[1] * k)))

out_glb = os.path.join(OUT, 'model.glb')
for o in bpy.context.scene.objects:
    o.select_set(True)
bpy.ops.export_scene.gltf(filepath=out_glb, export_format='GLB', export_yup=True, export_apply=True,
                          export_cameras=False, export_lights=False)

rig = {
    'wheelbaseM': round((front - rear).length, 6),
    'wheelRadiusFront': round(radius(groups['wheelFront'], front), 6),
    'wheelRadiusRear': round(radius(groups['wheelRear'], rear), 6),
    'axleFront': bl_to_gltf(front),
    'axleRear': bl_to_gltf(rear),
    'steerAxis': {'origin': bl_to_gltf(steer_pivot), 'dir': bl_to_gltf(axis)},
    'swingarmPivot': bl_to_gltf(swing_pivot),
    'forkTravelM': FORK_TRAVEL_M,
    'points': points,
    'gripAxisLeft': [round(x, 4) for x in bl_to_gltf(grips['Left'][1])],
    'gripAxisRight': [round(x, 4) for x in bl_to_gltf(grips['Right'][1])],
    'seatProfile': seat_profile,
    'groups': sorted(empties.keys()),
    'maxLeanDeg': MAP.get('maxLeanDeg', 50),
}
if MAP.get('steerLockDeg'):
    rig['steerLockDeg'] = MAP['steerLockDeg']
if kick:
    rig['kickstand'] = {'pivot': bl_to_gltf(kick['pivot']), 'foot': bl_to_gltf(kick['foot']),
                        'hinge': [round(x, 5) for x in bl_to_gltf(kick['hinge'])]}
if MAP.get('physics'):
    rig['physics'] = MAP['physics']
json.dump(rig, open(os.path.join(OUT, 'rig.json'), 'w', encoding='utf-8'), indent=2)
json.dump({'triangles': tris(meshes)}, open(os.path.join(OUT, 'report.json'), 'w', encoding='utf-8'))
print('SHORTSMITH_EXPORTED')
