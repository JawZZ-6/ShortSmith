# Builds the rider recipe's small fixtures under Blender (or the bpy module), from the Rocketbox body fixture:
#   toy-anim-idle.fbx (2 keys, arms lowered a little), toy-anim-walk.fbx (the root walks 1.4 m forward over 1 s),
#   toy-helmet.glb (a shell with a textured "Main" paint and a "Glass" visor), toy-boot.glb (a sole with a shaft at the heel).
# Run: blender --background --factory-startup --python scripts/make-toy-rider.py -- <fixtures/world dir>
import math
import os
import sys

import bpy

out = sys.argv[sys.argv.index('--') + 1]
BODY = os.path.join(out, 'rocketbox-male-07.fbx')


def clip(name, walk):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30
    bpy.ops.import_scene.fbx(filepath=BODY)
    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    arm.animation_data_clear()
    for o in list(bpy.data.objects):
        if o.type != 'ARMATURE':
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode='POSE')
    pel = arm.pose.bones['Bip01 Pelvis']
    ua = arm.pose.bones['Bip01 L UpperArm']
    for f, u in ((1, 0.0), (31, 1.0)):
        bpy.context.scene.frame_set(f)
        ua.rotation_mode = 'XYZ'
        ua.rotation_euler = (0, 0, math.radians(-20 * u))
        ua.keyframe_insert('rotation_euler', frame=f)
        if walk:
            # Forward is -Y in the file (the eyes' side); the root bone's local axes differ, so move it in world space.
            w = arm.matrix_world @ pel.bone.matrix_local
            w.translation.y -= 1.4 * u
            pel.matrix = arm.matrix_world.inverted() @ w
        pel.keyframe_insert('location', frame=f)
    bpy.ops.object.mode_set(mode='OBJECT')
    # A walk moves at an even pace: linear keys (the recipe removes the straight-line travel).
    for layer in arm.animation_data.action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                for fc in bag.fcurves:
                    for kp in fc.keyframe_points:
                        kp.interpolation = 'LINEAR'
    bpy.context.scene.frame_start, bpy.context.scene.frame_end = 1, 31
    bpy.ops.export_scene.fbx(filepath=os.path.join(out, name), use_selection=True, object_types={'ARMATURE'},
                             bake_anim=True, bake_anim_use_all_actions=False, bake_anim_use_nla_strips=False,
                             bake_anim_force_startend_keying=True, add_leaf_bones=False)


clip('toy-anim-idle.fbx', False)
clip('toy-anim-walk.fbx', True)

# Helmet: 0.24 x 0.30 x 0.28 m shell, visor on its -Y side (like the Alpinestars download).
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=0.14, location=(0, 0, 0.14))
shell = bpy.context.active_object
shell.scale = (0.86, 1.07, 1.0)
paint = bpy.data.materials.new('Main')
paint.use_nodes = True
img = bpy.data.images.new('logo', 8, 8)
img.pixels[:] = [1.0, 0.0, 0.0, 1.0] * 64
tex = paint.node_tree.nodes.new('ShaderNodeTexImage')
tex.image = img
paint.node_tree.links.new(tex.outputs['Color'], paint.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
shell.data.materials.append(paint)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -0.15, 0.15))
visor = bpy.context.active_object
visor.scale = (0.18, 0.01, 0.07)
glass = bpy.data.materials.new('Glass')
visor.data.materials.append(glass)
for o in (shell, visor):
    o.select_set(True)
bpy.ops.export_scene.gltf(filepath=os.path.join(out, 'toy-helmet.glb'), export_format='GLB', use_selection=True,
                          export_apply=True, export_image_format='AUTO')

# Boot: a sole 0.30 long with a 0.25 tall shaft at the heel (+Y end), toe at -Y, two materials-free parts.
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0.04))
sole = bpy.context.active_object
sole.scale = (0.10, 0.30, 0.08)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0.10, 0.20))
shaft = bpy.context.active_object
shaft.scale = (0.09, 0.10, 0.25)
for o in (sole, shaft):
    o.select_set(True)
bpy.ops.export_scene.gltf(filepath=os.path.join(out, 'toy-boot.glb'), export_format='GLB', use_selection=True, export_apply=True)
print('SHORTSMITH_EXPORTED')
