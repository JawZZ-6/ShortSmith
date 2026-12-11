# SPDX-License-Identifier: GPL-3.0-or-later  (runs inside Blender, whose Python API is GPL)
#
# Rider prep recipe (J's world design 2026-12-11, section 4). Prep only: it imports a Microsoft Rocketbox man, turns him
# to face glTF -Z, scales him to J's height, darkens his clothes into a riding suit (hands become gloves, head and neck
# a balaclava), puts the downloaded helmet on his head bone (repainted one solid colour, which removes its logos) and the
# downloaded boot on each foot bone (the second boot is a mirrored copy), deletes the faces those pieces hide, moves
# Rocketbox clips onto him (idle, and walk in place with its stride measured) and solves a riding pose per installed bike
# with IK onto the bike's seat, grip and peg points (neutral, tuck, foot down), baked so his origin is the bike's origin.
# It never adds geometry. Writes model.glb and report.json.
#
# Run: blender --background --factory-startup --python rider.py -- <body.fbx> <input.json> <out dir>

import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector


def fail(msg):
    print('RECIPE_ERROR: ' + msg)
    sys.exit(1)


argv = sys.argv[sys.argv.index('--') + 1:]
BODY, CFG_FILE, OUT = argv[0], argv[1], argv[2]
CFG = json.load(open(CFG_FILE, encoding='utf-8'))
OFF = CFG['offsets']
TEXTURE_CAP = 2048
REACH_TOL = 0.03
NEED = ['Pelvis', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'L UpperArm', 'L Forearm', 'L Hand', 'R UpperArm', 'R Forearm',
        'R Hand', 'L Thigh', 'L Calf', 'L Foot', 'L Toe0', 'R Thigh', 'R Calf', 'R Foot', 'R Toe0', 'LEye', 'REye']


def gltf_to_bl(v):
    return Vector((v[0], -v[2], v[1]))


def bl_to_gltf(v):
    return [v[0], v[2], -v[1]]


def update():
    bpy.context.view_layer.update()


bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.scene.render.fps = 30
bpy.ops.import_scene.fbx(filepath=BODY, automatic_bone_orientation=True)
arms = [o for o in bpy.data.objects if o.type == 'ARMATURE']
if len(arms) != 1:
    fail(f'expected one skeleton in {os.path.basename(BODY)}, found {len(arms)}')
ARM = arms[0]
PRE = ARM.name + ' '  # Rocketbox bones are "Bip01 Pelvis", ...
missing = [n for n in NEED if (PRE + n) not in ARM.data.bones]
if missing:
    fail('not a Rocketbox skeleton: missing bones ' + ', '.join(missing))
# The avatar file carries its own take that keys the skeleton object's place: drop it, or every frame change would put
# the object back where the file had it.
ARM.animation_data_clear()
for a in list(bpy.data.actions):
    bpy.data.actions.remove(a)
BASE = ARM.matrix_world.copy()
BODY_MESHES = [o for o in bpy.data.objects if o.type == 'MESH']
for o in list(bpy.data.objects):
    if o.type not in ('ARMATURE', 'MESH'):
        bpy.data.objects.remove(o, do_unlink=True)


def bone_w(name, tail=False):
    b = ARM.data.bones[PRE + name]
    return ARM.matrix_world @ (b.tail_local if tail else b.head_local)


def posed_w(name):
    return ARM.matrix_world @ ARM.pose.bones[PRE + name].head


# --- Facing and height -----------------------------------------------------------------------------------------------
eyes = (bone_w('LEye') + bone_w('REye')) / 2
fwd = eyes - bone_w('Head')
fwd.z = 0
if fwd.length < 1e-6:
    fail('cannot tell which way the body faces (eye bones on the head bone)')
yaw = math.atan2(fwd.x, fwd.y)  # angle from +Y (glTF -Z, the plugin's forward)
ARM.matrix_world = Matrix.Rotation(yaw, 4, 'Z') @ ARM.matrix_world
update()


def mat_verts(o, names):
    idx = [i for i, m in enumerate(o.data.materials) if m and any(n in m.name.lower() for n in names)]
    vs = set()
    for p in o.data.polygons:
        if p.material_index in idx:
            vs.update(p.vertices)
    return [o.matrix_world @ o.data.vertices[v].co for v in vs]


head_pts = [p for o in BODY_MESHES for p in mat_verts(o, ['head'])]
if not head_pts:
    fail('no head material found on the body')
top = max(p.z for p in head_pts)
k = CFG['heightM'] / top
ARM.matrix_world = Matrix.Scale(k, 4) @ ARM.matrix_world
update()
HEIGHT = max(p.z for o in BODY_MESHES for p in mat_verts(o, ['head']))

# Hair and lashes (alpha cards) would poke through the helmet: delete those faces.
import bmesh  # noqa: E402


def delete_faces(o, pred):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    mw = o.matrix_world
    kill = [f for f in bm.faces if pred(f, mw)]
    bmesh.ops.delete(bm, geom=kill, context='FACES')
    bm.to_mesh(o.data)
    bm.free()
    o.data.update()
    return len(kill)


for o in BODY_MESHES:
    alpha = [i for i, m in enumerate(o.data.materials) if m and 'opacity' in m.name.lower()]
    delete_faces(o, lambda f, mw: f.material_index in alpha)
    for i in sorted(alpha, reverse=True):
        o.data.materials.pop(index=i)

# --- Textures and the suit -------------------------------------------------------------------------------------------
TEX = CFG.get('textures', {})


def load_image(path):
    if not path:
        return None
    img = bpy.data.images.load(path)
    if max(img.size) > TEXTURE_CAP:
        s = TEXTURE_CAP / max(img.size)
        img.scale(int(img.size[0] * s), int(img.size[1] * s))
    return img


def suit(img):
    """Desaturate and darken: jacket and jeans become a dark riding suit, hands dark gloves."""
    px = np.array(img.pixels[:], dtype=np.float32).reshape(-1, 4)
    lum = px[:, 0] * 0.2126 + px[:, 1] * 0.7152 + px[:, 2] * 0.0722
    v = 0.035 + 0.22 * lum
    px[:, 0] = v * 0.95
    px[:, 1] = v * 0.97
    px[:, 2] = v * 1.05
    img.pixels[:] = px.ravel()
    img.pack()


def pbr(mat, color_img, normal_img, base=None, rough=0.6):
    mat.use_nodes = True
    nt = mat.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    bsdf.inputs['Roughness'].default_value = rough
    if base:
        bsdf.inputs['Base Color'].default_value = (*base, 1)
    if color_img:
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = color_img
        nt.links.new(t.outputs['Color'], bsdf.inputs['Base Color'])
    if normal_img:
        normal_img.colorspace_settings.name = 'Non-Color'
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = normal_img
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(t.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    return bsdf


body_color = load_image(TEX.get('bodyColor'))
if body_color:
    suit(body_color)
for o in BODY_MESHES:
    for m in o.data.materials:
        if not m:
            continue
        if 'head' in m.name.lower():
            # J's face is never shown: what the helmet leaves (chin, neck) is a dark balaclava, keeping the head's shape.
            pbr(m, None, load_image(TEX.get('headNormal')), base=(0.03, 0.03, 0.034), rough=0.85)
        else:
            pbr(m, body_color, load_image(TEX.get('bodyNormal')), base=(0.05, 0.05, 0.055), rough=0.7)


def hex_rgb(h):
    h = h.lstrip('#')
    return tuple((int(h[i:i + 2], 16) / 255.0) ** 2.2 for i in (0, 2, 4))


# --- Gear ------------------------------------------------------------------------------------------------------------
def import_gear(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == 'MESH']
    for o in meshes:
        mw = o.matrix_world.copy()
        o.parent = None
        o.data = o.data.copy()
        o.data.transform(mw)
        o.matrix_world = Matrix.Identity(4)
    for o in new:
        if o.type != 'MESH':
            bpy.data.objects.remove(o, do_unlink=True)
    return meshes


def box(points):
    lo = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    hi = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    return lo, hi


def obj_points(objs):
    return [o.matrix_world @ v.co for o in objs for v in o.data.vertices]


def join(objs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    ob.data.name = name
    return ob


def parent_to_bone(ob, bone):
    mw = ob.matrix_world.copy()
    ob.parent = ARM
    ob.parent_type = 'BONE'
    ob.parent_bone = PRE + bone
    update()
    ob.matrix_world = mw


def transform_mesh(ob, m):
    ob.data.transform(m)
    ob.data.update()


# Helmet: faces glTF... whatever its author chose; we use its own forward = the side its glass is on.
helmet_parts = import_gear(CFG['helmet'])
if not helmet_parts:
    fail('the helmet download has no meshes')
glass = [o for o in helmet_parts if any(m and ('glass' in m.name.lower() or 'visor' in m.name.lower()) for m in o.data.materials)]
shell = [o for o in helmet_parts if o not in glass]
hlo, hhi = box(obj_points(helmet_parts))
hc = (hlo + hhi) / 2
if glass:
    gc = sum((p for p in obj_points(glass)), Vector()) / len(obj_points(glass))
    d = gc - hc
    d.z = 0
    hyaw = math.atan2(d.x, d.y) if d.length > 1e-6 else 0.0
    for o in helmet_parts:
        transform_mesh(o, Matrix.Translation(hc) @ Matrix.Rotation(hyaw, 4, 'Z') @ Matrix.Translation(-hc))
hlo, hhi = box(obj_points(helmet_parts))
hlo_h, hhi_h = box(head_pts := [p for o in BODY_MESHES for p in mat_verts(o, ['head']) if p.z > HEIGHT - 0.30])
# A real full-face helmet: a little wider than the head (ears included), and no longer than 32 cm front to back.
s = min((hhi_h.x - hlo_h.x) * 1.35 / (hhi.x - hlo.x), 0.32 / (hhi.y - hlo.y))
target = (hlo_h + hhi_h) / 2 + Vector((0, 0, 0.02))
src_c = (hlo + hhi) / 2
for o in helmet_parts:
    transform_mesh(o, Matrix.Translation(target) @ Matrix.Scale(s, 4) @ Matrix.Translation(-src_c))
paint = CFG['paint']
for o in shell:
    for i, m in enumerate(o.data.materials):
        nm = bpy.data.materials.new('helmet_paint')
        normal = None
        if m and m.use_nodes:
            for n in m.node_tree.nodes:
                if n.type == 'NORMAL_MAP' and n.inputs['Color'].links:
                    normal = n.inputs['Color'].links[0].from_node.image
        pbr(nm, None, normal, base=hex_rgb(paint['helmet']), rough=0.25)
        o.data.materials[i] = nm
for o in glass:
    for i, _ in enumerate(o.data.materials):
        gm = bpy.data.materials.new('helmet_visor')
        pbr(gm, None, None, base=hex_rgb(paint['glass']), rough=0.05)
        o.data.materials[i] = gm
helmet = join(helmet_parts, 'helmet')
HLO, HHI = box(obj_points([helmet]))


def inside(p, lo, hi):
    return lo.x <= p.x <= hi.x and lo.y <= p.y <= hi.y and lo.z <= p.z <= hi.z


for o in BODY_MESHES:
    heads = [i for i, m in enumerate(o.data.materials) if m and 'head' in m.name.lower()]
    delete_faces(o, lambda f, mw: f.material_index in heads and all(inside(mw @ v.co, HLO, HHI) for v in f.verts))
parent_to_bone(helmet, 'Head')

# Boots: one boot model; the recipe sizes it to the left foot, then a mirrored copy goes on the right.
boot_parts = import_gear(CFG['boots'])
if not boot_parts:
    fail('the boots download has no meshes')
boot = join(boot_parts, 'boot_L')
pts = obj_points([boot])
blo, bhi = box(pts)
# The boot's length is its longest horizontal side; turn it so its toe points forward (+Y): the toe end is the lower one.
if (bhi.x - blo.x) > (bhi.y - blo.y):
    transform_mesh(boot, Matrix.Rotation(-math.pi / 2, 4, 'Z'))
pts = obj_points([boot])
blo, bhi = box(pts)
low = [p for p in pts if p.z < blo.z + (bhi.z - blo.z) * 0.15]
front = [p for p in low if p.y > (blo.y + bhi.y) / 2]
back = [p for p in low if p.y <= (blo.y + bhi.y) / 2]
# The toe box is low and long; the shaft rises at the heel: the end with fewer tall points is the toe.
tall_front = sum(1 for p in pts if p.y > (blo.y + bhi.y) / 2 and p.z > (blo.z + bhi.z) / 2)
tall_back = sum(1 for p in pts if p.y <= (blo.y + bhi.y) / 2 and p.z > (blo.z + bhi.z) / 2)
if tall_front > tall_back:
    transform_mesh(boot, Matrix.Rotation(math.pi, 4, 'Z'))
pts = obj_points([boot])
blo, bhi = box(pts)
ankle = bone_w('L Foot')
toe = bone_w('L Toe0', tail=True)
foot_len = max(0.2, (Vector((toe.x, toe.y, 0)) - Vector((ankle.x, ankle.y, 0))).length * 1.3)
s = foot_len / (bhi.y - blo.y)
sole_z = min(p.z for o in BODY_MESHES for p in mat_verts(o, ['body']) if abs(p.x - ankle.x) < 0.1)
heel_y = ankle.y - foot_len * 0.25
transform_mesh(boot, Matrix.Translation(Vector((ankle.x, heel_y, sole_z))) @ Matrix.Scale(s, 4) @ Matrix.Translation(-Vector(((blo.x + bhi.x) / 2, blo.y, blo.z))))
for m_i, m in enumerate(boot.data.materials):
    bm_ = bpy.data.materials.new('boot')
    pbr(bm_, None, None, base=(0.03, 0.03, 0.035), rough=0.45)
    boot.data.materials[m_i] = bm_
boot_r = boot.copy()
boot_r.data = boot.data.copy()
boot_r.name = boot_r.data.name = 'boot_R'
bpy.context.collection.objects.link(boot_r)
transform_mesh(boot_r, Matrix.Scale(-1, 4, Vector((1, 0, 0))))
boot_r.data.flip_normals()
for b in (boot, boot_r):
    lo, hi = box(obj_points([b]))
    for o in BODY_MESHES:
        delete_faces(o, lambda f, mw: all(inside(mw @ v.co, lo, hi) for v in f.verts))
parent_to_bone(boot, 'L Foot')
parent_to_bone(boot_r, 'R Foot')

# --- Clips -----------------------------------------------------------------------------------------------------------
FIX = ARM.matrix_world @ BASE.inverted()  # our turn and scale on top of the file's own skeleton placement
ARM.animation_data_create()
CLIPS = {}


def push(action, name):
    action.name = name
    slot = ARM.animation_data.action_slot
    tr = ARM.animation_data.nla_tracks.new()
    tr.name = name
    st = tr.strips.new(name, int(action.frame_range[0]), action)
    if slot is not None:
        st.action_slot = slot
    ARM.animation_data.action = None


def bake_pose(f0, f1):
    """Bakes J's visual pose (constraints included) from f0 to f1 into a new action; returns it."""
    bpy.ops.object.select_all(action='DESELECT')
    ARM.select_set(True)
    bpy.context.view_layer.objects.active = ARM
    bpy.ops.object.mode_set(mode='POSE')
    bpy.ops.pose.select_all(action='SELECT')
    bpy.ops.nla.bake(frame_start=f0, frame_end=f1, only_selected=True, visual_keying=True, clear_constraints=True,
                     use_current_action=False, bake_types={'POSE'})
    bpy.ops.object.mode_set(mode='OBJECT')
    return ARM.animation_data.action


def rot_of(m):
    return m.to_3x3().normalized().to_quaternion()


def _cube_turns():
    """The half turns that map the axes onto the axes (a bone's axes, named another way)."""
    import itertools
    out = []
    for perm in itertools.permutations(range(3)):
        for signs in itertools.product((1, -1), repeat=3):
            m = Matrix.Identity(3)
            for r in range(3):
                for c_ in range(3):
                    m[r][c_] = signs[r] if perm[r] == c_ else 0
            q = m.to_quaternion()
            # Only half turns: a bone whose axes are named the other way round (head, face and toe bones in Rocketbox
            # clips); a quarter turn would also catch fingers that are simply curled differently.
            if abs(m.determinant() - 1) < 1e-6 and abs(q.w) < 1e-6:
                out.append(q)
    return out


TURNS = _cube_turns()


def axis_turn(q_clip, q_j):
    """The turn from a clip bone's axes to J's bone's axes when they differ by an axis renaming (a half turn, give or
    take 35 degrees of pose difference); None when the bone already points the same way."""
    off = q_clip.inverted() @ q_j

    def ang(q):  # the smallest angle of a turn (q and -q are the same turn)
        return 2 * math.acos(min(1.0, abs(q.w)))

    best = min(TURNS, key=lambda t: ang(off.rotation_difference(t)))
    if ang(off.rotation_difference(best)) > math.radians(35):
        return None
    return best


def import_clip(path, name, in_place=False):
    """Moves a Rocketbox clip onto J by copying every bone's world pose from the clip's own skeleton, frame by frame
    (the clip file's rest pose differs from the avatar's, so its local keys cannot be reused as they are). The clip's
    skeleton is placed with J's turn and scale; for a walk, its forward travel is taken out so J walks in place."""
    before_o, before_a = set(bpy.data.objects), set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=path, automatic_bone_orientation=True)
    new_o = [o for o in bpy.data.objects if o not in before_o]
    src = next((o for o in new_o if o.type == 'ARMATURE' and o.animation_data and o.animation_data.action), None)
    if src is None:
        fail(f'no animation in {os.path.basename(path)}')
    act = src.animation_data.action
    f0, f1 = int(act.frame_range[0]), int(act.frame_range[1])
    holder = bpy.data.objects.new('clip_holder', None)
    bpy.context.collection.objects.link(holder)
    holder.matrix_world = FIX
    src.parent = holder
    stride = None
    if in_place:
        sp = src.pose.bones[PRE + 'Pelvis']
        bpy.context.scene.frame_set(f0)
        a0 = (src.matrix_world @ sp.head).copy()
        bpy.context.scene.frame_set(f1)
        a1 = (src.matrix_world @ sp.head).copy()
        d = a1 - a0
        d.z = 0
        stride = d.length
        for f, u in ((f0, 0.0), (f1, 1.0)):
            holder.location = FIX.translation - d * u
            holder.keyframe_insert('location', frame=f)
        for layer in holder.animation_data.action.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    for fc in bag.fcurves:
                        for kp in fc.keyframe_points:
                            kp.interpolation = 'LINEAR'
    # Some bones of the clip's skeleton point another way than J's (the head is turned 180 degrees in the walk file):
    # copy those through a marker that carries the turn from the clip's bone to J's, so his head still faces forward.
    bpy.context.scene.frame_set(f0)
    update()
    for pb in ARM.pose.bones:
        c = pb.constraints.new('COPY_TRANSFORMS')
        sb = src.data.bones.get(pb.name)
        turn = axis_turn(rot_of(src.matrix_world @ sb.matrix_local), rot_of(ARM.matrix_world @ pb.bone.matrix_local)) if sb else None
        if turn is None:
            c.target = src
            c.subtarget = pb.name
            continue
        mk = bpy.data.objects.new('clip_turn', None)
        bpy.context.collection.objects.link(mk)
        mk.parent = src
        mk.parent_type = 'BONE'
        mk.parent_bone = pb.name
        update()
        mk.matrix_world = src.matrix_world @ src.pose.bones[pb.name].matrix @ turn.to_matrix().to_4x4()
        new_o.append(mk)
        c.target = mk
    baked = bake_pose(f0, f1)
    for o in new_o + [holder]:
        bpy.data.objects.remove(o, do_unlink=True)
    for a_ in [a_ for a_ in bpy.data.actions if a_ not in before_a and a_ is not baked]:
        bpy.data.actions.remove(a_)
    dur = (f1 - f0) / bpy.context.scene.render.fps
    push(baked, name)
    CLIPS[name] = {'durationSec': round(dur, 3), **({'strideM': round(stride, 3)} if stride else {})}


anims = CFG['anims']
import_clip(anims['idle'], 'idle')
import_clip(anims['walk'], 'walk', in_place=True)

# --- Riding poses: IK onto each bike's points ------------------------------------------------------------------------
REST = {pb.name: Matrix.Identity(4) for pb in ARM.pose.bones}


def reset_pose():
    ARM.animation_data.action = None
    for tr in ARM.animation_data.nla_tracks:
        tr.mute = True
    for pb in ARM.pose.bones:
        pb.matrix_basis = REST[pb.name].copy()
        for c in list(pb.constraints):
            pb.constraints.remove(c)
    update()


def place_bone(name, world_pos):
    pb = ARM.pose.bones[PRE + name]
    w = ARM.matrix_world @ pb.matrix
    w.translation = world_pos
    pb.matrix = ARM.matrix_world.inverted() @ w
    update()


def bend_spine(angle):
    lateral = Vector((1, 0, 0))
    for n in ('Spine', 'Spine1', 'Spine2'):
        pb = ARM.pose.bones[PRE + n]
        head = ARM.matrix_world @ pb.head
        w = ARM.matrix_world @ pb.matrix
        r = Matrix.Translation(head) @ Matrix.Rotation(-angle / 3, 4, lateral) @ Matrix.Translation(-head)  # top towards +Y (forward)
        pb.matrix = ARM.matrix_world.inverted() @ (r @ w)
        update()


def empty(name, pos):
    e = bpy.data.objects.new(name, None)
    e.location = pos
    bpy.context.collection.objects.link(e)
    return e


ARM_LEN = (bone_w('L UpperArm') - bone_w('L Forearm')).length + (bone_w('L Forearm') - bone_w('L Hand')).length
LEG_LEN = (bone_w('L Thigh') - bone_w('L Calf')).length + (bone_w('L Calf') - bone_w('L Foot')).length


def ik(mid, target, pole_pos):
    """Two-bone IK: the tail of `mid` (forearm -> wrist, calf -> ankle) reaches the target; the elbow or knee bends
    towards the pole (the pole angle that brings the joint nearest the pole wins)."""
    pb = ARM.pose.bones[PRE + mid]
    t = empty(f'ik_{mid}', target)
    p = empty(f'pole_{mid}', pole_pos)
    c = pb.constraints.new('IK')
    c.target = t
    c.pole_target = p
    c.use_tail = True
    c.chain_count = 2
    c.use_stretch = False
    c.iterations = 500
    best = None
    for a in range(-180, 180, 15):
        c.pole_angle = math.radians(a)
        update()
        d = (posed_w(mid) - p.location).length + 4 * (ARM.matrix_world @ pb.tail - target).length
        if best is None or d < best[0]:
            best = (d, a)
    c.pole_angle = math.radians(best[1])
    update()
    return [t, p]


def rotate_bone_world(name, r, pivot):
    pb = ARM.pose.bones[PRE + name]
    w = ARM.matrix_world @ pb.matrix
    pb.matrix = ARM.matrix_world.inverted() @ (Matrix.Translation(pivot) @ r.to_4x4() @ Matrix.Translation(-pivot) @ w)
    update()


def frame(f, t):
    """Orthonormal basis (columns) from a main direction f and a second direction t."""
    f = f.normalized()
    t = (t - f * t.dot(f)).normalized()
    return Matrix((f, t, f.cross(t))).transposed()


def grip_hand(s):
    """Turns the hand to hold the grip palm down (fingers out and forward, wrapping down; thumb inwards under the bar)
    and curls the fingers round it."""
    out = Vector((-1 if s == 'L' else 1, 0, 0))
    wrist = posed_w(f'{s} Hand')
    knuckles = [posed_w(f'{s} Finger{i}') for i in (1, 2, 3, 4)]
    f = sum(knuckles, Vector()) / 4 - wrist
    t = posed_w(f'{s} Finger0') - wrist
    f_goal = out * 0.75 + Vector((0, 0.45, -0.35))
    t_goal = -out * 0.6 + Vector((0, 0.5, -0.2))
    r = frame(f_goal, t_goal) @ frame(f, t).inverted()
    rotate_bone_world(f'{s} Hand', r.to_quaternion().to_matrix(), wrist)
    palm = frame(f_goal, t_goal).col[2] * (1 if s == 'L' else -1)
    if palm.z > 0:
        palm = -palm
    for i, segs in ((1, 3), (2, 3), (3, 3), (4, 3), (0, 3)):
        for k in range(segs):
            name = f'{s} Finger{i}' if k == 0 else f'{s} Finger{i}{k}'
            if PRE + name not in ARM.pose.bones:
                continue
            pb = ARM.pose.bones[PRE + name]
            head = ARM.matrix_world @ pb.head
            d = (ARM.matrix_world @ pb.tail) - head
            axis = d.cross(palm)
            if axis.length < 1e-6:
                continue
            rotate_bone_world(name, Matrix.Rotation(math.radians(30 if i == 0 else 50), 3, axis.normalized()), head)


def g(v, d=(0, 0, 0)):
    return gltf_to_bl([v[0] + d[0], v[1] + d[1], v[2] + d[2]])


def solve(rig, pose):
    reset_pose()
    pts = rig['points']
    # Hips above the seat, at the riding distance behind the grips (same rule as pelvisTarget in src/world/rider.ts).
    sp = pts['seat']
    grip_z = (pts['gripLeft'][2] + pts['gripRight'][2]) / 2
    hz = min(sp[2] + OFF['hipRangeM'][1], max(sp[2] + OFF['hipRangeM'][0], grip_z + OFF['hipToGripM']))
    seat = gltf_to_bl([sp[0] + OFF['pelvis'][0], sp[1] + OFF['pelvis'][1], hz])
    place_bone('Pelvis', seat)
    grips = {s: g(pts['grip' + s], OFF['wrist']) for s in ('Left', 'Right')}
    pegs = {s: g(pts['peg' + s], OFF['ankle']) for s in ('Left', 'Right')}
    if pose == 'footdown':
        # At a stop the rider slides his hips towards the foot that goes down and stands on its toes.
        place_bone('Pelvis', seat + Vector((-0.12, 0, -0.06)))
        pl = pts['pegLeft']
        want = gltf_to_bl([pl[0] - 0.20, 0.10, pl[2] - 0.05])
        hip = posed_w('L Thigh')
        reach = LEG_LEN * 0.985
        pegs['Left'] = want if (want - hip).length <= reach else hip + (want - hip).normalized() * reach
    # Bend forward until both grips are in reach (shoulders within 0.95 x arm length).
    bend = 0.0
    while bend < math.radians(70):
        if all((posed_w(f'{s} UpperArm') - grips['Left' if s == 'L' else 'Right']).length <= ARM_LEN * 0.95 for s in ('L', 'R')):
            break
        bend_spine(math.radians(2))
        bend += math.radians(2)
    if pose == 'tuck':
        bend_spine(math.radians(25))
        bend += math.radians(25)
    # A rider looks up the road: lift the head back against the bend, leaving it a little bowed.
    lift = min(max(bend - math.radians(10), 0.0), math.radians(60))
    hb = ARM.pose.bones[PRE + 'Head']
    hp = ARM.matrix_world @ hb.head
    r = Matrix.Translation(hp) @ Matrix.Rotation(lift, 4, Vector((1, 0, 0))) @ Matrix.Translation(-hp)
    hb.matrix = ARM.matrix_world.inverted() @ (r @ (ARM.matrix_world @ hb.matrix))
    update()
    made = []
    for s, side in (('L', 'Left'), ('R', 'Right')):
        sh = posed_w(f'{s} UpperArm')
        out = Vector((1 if s == 'L' else -1, 0, 0))
        made += ik(f'{s} Forearm', grips[side], (sh + grips[side]) / 2 + out * 0.4 + Vector((0, -0.1, -0.3)))
        hip = posed_w(f'{s} Thigh')
        made += ik(f'{s} Calf', pegs[side], (hip + pegs[side]) / 2 + Vector((0, 0.5, 0.1)) + out * 0.6)
    update()
    for s in ('L', 'R'):
        grip_hand(s)
    errs = {f'{s} wrist': (posed_w(f'{s} Hand') - grips[side]).length for s, side in (('L', 'Left'), ('R', 'Right'))}
    errs.update({f'{s} ankle': (posed_w(f'{s} Foot') - pegs[side]).length for s, side in (('L', 'Left'), ('R', 'Right'))})
    return made, errs


for slot, rig in sorted(CFG['bikes'].items()):
    for pose in ('neutral', 'tuck', 'footdown'):
        made, errs = solve(rig, pose)
        bad = {k: round(v, 3) for k, v in errs.items() if v > REACH_TOL}
        if bad:
            fail(f'J cannot reach {slot} in the {pose} pose: ' + ', '.join(f'{k} {v} m off' for k, v in bad.items()))
        name = f'ride-{slot}-{pose}'
        bpy.context.scene.frame_set(1)
        act = bake_pose(1, 2)
        push(act, name)
        CLIPS[name] = {'durationSec': round(1 / bpy.context.scene.render.fps, 3)}
        for e in made:
            bpy.data.objects.remove(e, do_unlink=True)

reset_pose()
for tr in ARM.animation_data.nla_tracks:
    tr.mute = False

# --- Export ----------------------------------------------------------------------------------------------------------
bpy.ops.object.select_all(action='DESELECT')
for o in bpy.data.objects:
    o.select_set(True)
out_glb = os.path.join(OUT, 'model.glb')
bpy.ops.export_scene.gltf(filepath=out_glb, export_format='GLB', export_yup=True, use_selection=True,
                          export_animations=True, export_animation_mode='NLA_TRACKS', export_skins=True,
                          export_force_sampling=True)
tri = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in bpy.data.objects if o.type == 'MESH')
json.dump({'triangles': tri, 'heightM': round(HEIGHT, 4), 'clips': CLIPS, 'bones': [b.name for b in ARM.data.bones]},
          open(os.path.join(OUT, 'report.json'), 'w'))
print('SHORTSMITH_EXPORTED')
