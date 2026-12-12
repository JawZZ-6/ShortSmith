# SPDX-License-Identifier: GPL-3.0-or-later  (runs inside Blender, whose Python API is GPL)
#
# Static prep recipe (J's world design 2026-12-11, section 2) for sets, places, props, engines and gear: bakes the
# transforms, deletes logo parts named in the map (if any), stands the model on the ground (lowest point y = 0, or a
# set's floor top) with its footprint centred on the origin, paints branded labels plain, moves a set's spots with it
# (spots.json), and caps textures at the map's textureCap (2048 px by default; 1024 on onboard graphics). Never adds geometry. Writes model.glb and report.json.
#
# Run: blender --background --factory-startup --python static.py -- <input.glb> <map.json> <out dir>
import json
import os
import re
import sys

import bpy
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, MAP_FILE, OUT = argv[0], argv[1], argv[2]
MAP = json.load(open(MAP_FILE, encoding='utf-8'))
TEXTURE_CAP = int(MAP.get('textureCap') or 2048)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
if not meshes:
    print('RECIPE_ERROR: the file has no meshes')
    sys.exit(1)
world = {o.name: o.matrix_world.copy() for o in meshes}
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
for o in [o for o in meshes if any(re.search(p, o.name, re.IGNORECASE) for p in MAP.get('logos', []))]:
    meshes.remove(o)
    bpy.data.objects.remove(o, do_unlink=True)

# Sets (the garage) name their floor: its top goes to y 0 and its footprint's middle to the origin. Anything else stands
# on its lowest point with its whole footprint centred.
floor = [o for o in meshes if any(re.search(p, o.name, re.IGNORECASE) for p in MAP.get('floor', []))]
if MAP.get('floor') and not floor:
    print('RECIPE_ERROR: the map\'s floor patterns matched no part of the model')
    sys.exit(1)
base = floor or meshes
lo = Vector((min(v.co[i] for o in base for v in o.data.vertices) for i in range(3)))
hi = Vector((max(v.co[i] for o in base for v in o.data.vertices) for i in range(3)))
move = Vector((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -(hi.z if floor else lo.z)))  # Blender is Z-up
shift = Matrix.Translation(move)
for o in meshes:
    o.data.transform(shift)

# Printed labels and posters painted one plain colour: the base-colour image is unhooked and the colour set.
def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


for name, hexcol in (MAP.get('repaint') or {}).items():
    mat = bpy.data.materials.get(name)
    if mat is None:
        print(f'RECIPE_ERROR: repaint: the model has no material "{name}"')
        sys.exit(1)
    rgb = [srgb_to_linear(int(hexcol[i:i + 2], 16) / 255) for i in (1, 3, 5)]
    for n in mat.node_tree.nodes if mat.node_tree else []:
        if n.type == 'BSDF_PRINCIPLED':
            inp = n.inputs['Base Color']
            for link in list(inp.links):
                mat.node_tree.links.remove(link)
            inp.default_value = (*rgb, 1.0)

# Spots and views move with the model (glTF axes: Blender (x, y, z) is glTF (x, z, -y)).
gmove = (move.x, move.z, -move.y)


def moved(p):
    return [round(p[i] + gmove[i], 4) for i in range(3)]


if MAP.get('spots'):
    spots = {}
    for sid, sp in MAP['spots'].items():
        out = dict(sp)
        out['at'] = moved(sp['at'])
        out['views'] = {k: {'eye': moved(v['eye']), 'look': moved(v['look']), 'fovDeg': v['fovDeg']} for k, v in sp['views'].items()}
        spots[sid] = out
    json.dump(spots, open(os.path.join(OUT, 'spots.json'), 'w', encoding='utf-8'), indent=2)

for img in bpy.data.images:
    if img.size[0] and max(img.size) > TEXTURE_CAP:
        k = TEXTURE_CAP / max(img.size)
        img.scale(max(1, int(img.size[0] * k)), max(1, int(img.size[1] * k)))

for o in bpy.context.scene.objects:
    o.select_set(True)
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'model.glb'), export_format='GLB', export_yup=True,
                          export_apply=True, export_cameras=False, export_lights=False)
tris = sum(len(p.vertices) - 2 for o in meshes for p in o.data.polygons)
json.dump({'triangles': tris}, open(os.path.join(OUT, 'report.json'), 'w', encoding='utf-8'))
print('SHORTSMITH_EXPORTED')
