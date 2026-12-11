# SPDX-License-Identifier: GPL-3.0-or-later  (runs inside Blender, whose Python API is GPL)
#
# Static prep recipe (J's world design 2026-12-11, section 2) for sets, places, props, engines and gear: bakes the
# transforms, deletes logo parts named in the map (if any), stands the model on the ground (lowest point y = 0) with its
# footprint centred on the origin, and caps textures at 2048 px. Never adds geometry. Writes model.glb and report.json.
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
TEXTURE_CAP = 2048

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

lo = Vector((min(v.co[i] for o in meshes for v in o.data.vertices) for i in range(3)))
hi = Vector((max(v.co[i] for o in meshes for v in o.data.vertices) for i in range(3)))
shift = Matrix.Translation(Vector((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z)))  # Blender is Z-up
for o in meshes:
    o.data.transform(shift)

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
