# Builds test/fixtures/world/toy-bike.glb under Blender (or the bpy module): a crude bike at twice real size whose parts
# carry Sketchfab-style names, facing glTF +X, lifted 0.5 m off the ground, with a logo plane the recipe must delete.
# Run: blender --background --factory-startup --python scripts/make-toy-bike.py -- <out.glb>
import sys, math, bpy

out = sys.argv[sys.argv.index('--') + 1]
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

for ob in bpy.context.scene.objects:
    ob.select_set(True)
bpy.context.scene['source'] = 'toy'
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_yup=True, export_apply=True)
print('SHORTSMITH_EXPORTED')
