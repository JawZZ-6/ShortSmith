# Builds test/fixtures/world/toy-bike.glb under Blender (or the bpy module): a crude bike at twice real size whose parts
# carry Sketchfab-style names, facing glTF +X, lifted 0.5 m off the ground, with a logo plane the recipe must delete.
# With --fused it builds toy-fused.glb instead, shaped like a download grouped by material: both wheels, the frame and
# the swingarm in one mesh ('body_Paint_0'), the fork tubes named Object_N under a parent node 'Forks_9', and a tank
# texture with a red logo square at uv [0.25, 0.25, 0.5, 0.5] (from the image's top-left), the same square bright in
# its roughness map, a mirror-white 'Paint' material on body_Paint_0 and a badge cube inside it.
# Run: blender --background --factory-startup --python scripts/make-toy-bike.py -- <out.glb> [--fused]
import sys, math, bpy

args = sys.argv[sys.argv.index('--') + 1:]
out = args[0]
FUSED = '--fused' in args
bpy.ops.wm.read_factory_settings(use_empty=True)
LIFT = 0.5
R = 0.6  # wheel radius (toy scale 2x)
HALF = 1.43  # half the toy wheelbase: axles at x = +-1.43, so 2.86 m apart

def named(name):
    ob = bpy.context.active_object
    ob.name = name
    ob.data.name = name
    return ob

# Blender is Z-up; glTF +X = Blender +X; glTF lateral +Z = Blender -Y.
for side, x in (('front', HALF), ('rear', -HALF)):
    bpy.ops.mesh.primitive_torus_add(major_radius=R - 0.08, minor_radius=0.08, location=(x, 0, R + LIFT), rotation=(math.pi / 2, 0, 0))
    named(f'{side} tire surface_Rubber_0')
    bpy.ops.mesh.primitive_cylinder_add(radius=R - 0.16, depth=0.1, location=(x, 0, R + LIFT), rotation=(math.pi / 2, 0, 0))
    named(f'{side} rim_Aluminum_0')

# Fork tubes: from the front axle up and back at 25 degrees of rake.
rake = math.radians(25)
L = 1.4
cx = HALF - math.sin(rake) * L / 2
cz = R + LIFT + math.cos(rake) * L / 2
for name, y in (('fork_tube_L_Chrome_0', 0.18), ('fork_tube.002_Chrome_0', -0.18)):
    bpy.ops.mesh.primitive_cylinder_add(radius=0.05, depth=L, location=(cx, y, cz), rotation=(0, -rake, 0))
    named(name)
top_x = HALF - math.sin(rake) * L
top_z = R + LIFT + math.cos(rake) * L
bpy.ops.mesh.primitive_cylinder_add(radius=0.04, depth=1.4, location=(top_x - 0.1, 0, top_z + 0.05), rotation=(math.pi / 2, 0, 0))
named('handlebars_Black Metal_0')
# Rubber grips on both bar ends, one mesh like a real download (0.26 m long at toy scale: 13 cm real).
grips = []
for y in (0.57, -0.57):
    bpy.ops.mesh.primitive_cylinder_add(radius=0.065, depth=0.26, location=(top_x - 0.1, y, top_z + 0.05), rotation=(math.pi / 2, 0, 0))
    grips.append(bpy.context.active_object)
bpy.ops.object.select_all(action='DESELECT')
for g in grips:
    g.select_set(True)
bpy.context.view_layer.objects.active = grips[0]
bpy.ops.object.join()
named('grips_Black Rubber_0')
bpy.ops.mesh.primitive_cube_add(size=1, location=(top_x - 0.1, 0, top_z - 0.05))
bpy.ops.transform.resize(value=(0.12, 0.3, 0.06))
named('lower clamps_Aluminum_0')
# Frame, swingarm, seat, pegs, logo.
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, R + LIFT + 0.6))
bpy.ops.transform.resize(value=(1.6, 0.4, 0.6))
named('frame_Paint_0')
bpy.ops.mesh.primitive_cube_add(size=1, location=(-HALF / 2, 0, R + LIFT))
bpy.ops.transform.resize(value=(HALF, 0.3, 0.12))
named('swingarm_Aluminum_0')
bpy.ops.mesh.primitive_cube_add(size=1, location=(-0.4, 0, R + LIFT + 1.0))
bpy.ops.transform.resize(value=(0.9, 0.5, 0.1))
named('seat_Leather_0')
# A wide tank between the seat and the steering head, which a careless knee would go into.
bpy.ops.mesh.primitive_cube_add(size=1, location=(0.35, 0, R + LIFT + 1.05))
bpy.ops.transform.resize(value=(0.75, 0.76, 0.4))
named('tank_Paint_0')
for name, y in (('peg_Aluminum_0', 0.35), ('peg.001_Aluminum_0', -0.35)):
    bpy.ops.mesh.primitive_cylinder_add(radius=0.03, depth=0.15, location=(-0.3, y, R + LIFT + 0.1), rotation=(math.pi / 2, 0, 0))
    named(name)
bpy.ops.mesh.primitive_plane_add(size=0.3, location=(0.5, -0.21, R + LIFT + 0.6), rotation=(math.pi / 2, 0, 0))
named('logo_Decal_0')
# A kickstand on the rider's left (Blender +Y), folded back under the frame: hinge end near the middle of the bike.
bpy.ops.mesh.primitive_cylinder_add(radius=0.025, depth=0.5, location=(-0.35, 0.28, R + LIFT - 0.1), rotation=(0, math.pi / 2, 0))
named('kickstand_Black_0')

if FUSED:
    objs = bpy.data.objects
    bpy.ops.object.select_all(action='DESELECT')
    # A badge moulded into the frame mesh (its own loose piece, glTF centre (0.2, 1.6, 0.25)): split out as a logo.
    bpy.ops.mesh.primitive_cube_add(size=0.05, location=(0.2, -0.25, 1.6))
    named('badge')
    for n in ('front tire surface_Rubber_0', 'front rim_Aluminum_0', 'rear tire surface_Rubber_0', 'rear rim_Aluminum_0', 'frame_Paint_0', 'swingarm_Aluminum_0', 'badge'):
        objs[n].select_set(True)
    bpy.context.view_layer.objects.active = objs['frame_Paint_0']
    bpy.ops.object.join()
    named('body_Paint_0')
    # Its paint came out as a white mirror (as the Gixxer's did): the map repaints it.
    paint = bpy.data.materials.new('Paint')
    paint.use_nodes = True
    bsdf = paint.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (1, 1, 1, 1)
    bsdf.inputs['Metallic'].default_value = 1.0
    bsdf.inputs['Roughness'].default_value = 0.0
    objs['body_Paint_0'].data.materials.clear()
    objs['body_Paint_0'].data.materials.append(paint)
    forks = bpy.data.objects.new('Forks_9', None)
    bpy.context.collection.objects.link(forks)
    for i, n in enumerate(('fork_tube_L_Chrome_0', 'fork_tube.002_Chrome_0')):
        o = objs[n]
        o.name = f'Object_{24 + i}'
        o.parent = forks
    # A 64 px base-colour image: grey with a red square (the logo) at uv [0.25, 0.25, 0.5, 0.5] from the top-left.
    img = bpy.data.images.new('tank_print', 64, 64)
    px = []
    for row in range(64):  # Blender rows start at the bottom
        for col in range(64):
            top = 63 - row
            red = 16 <= col < 32 and 16 <= top < 32
            px += [0.8, 0.05, 0.05, 1.0] if red else [0.35, 0.35, 0.35, 1.0]
    img.pixels = px
    img.pack()
    mat = bpy.data.materials.new('Tank')
    mat.use_nodes = True
    tex = mat.node_tree.nodes.new('ShaderNodeTexImage')
    tex.image = img
    mat.node_tree.links.new(tex.outputs['Color'], mat.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
    # The same logo again in its gloss (roughness) map, as the Stark Varg has its signature in two maps.
    gloss = bpy.data.images.new('tank_gloss', 64, 64)
    gp = []
    for row in range(64):
        for col in range(64):
            top = 63 - row
            gp += [1.0, 1.0, 1.0, 1.0] if (16 <= col < 32 and 16 <= top < 32) else [0.5, 0.5, 0.5, 1.0]
    gloss.pixels = gp
    gloss.colorspace_settings.name = 'Non-Color'
    gloss.pack()
    gt = mat.node_tree.nodes.new('ShaderNodeTexImage')
    gt.image = gloss
    mat.node_tree.links.new(gt.outputs['Color'], mat.node_tree.nodes['Principled BSDF'].inputs['Roughness'])
    objs['tank_Paint_0'].data.materials.clear()
    objs['tank_Paint_0'].data.materials.append(mat)

for ob in bpy.context.scene.objects:
    ob.select_set(True)
bpy.context.scene['source'] = 'toy'
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_yup=True, export_apply=True)
print('SHORTSMITH_EXPORTED')
