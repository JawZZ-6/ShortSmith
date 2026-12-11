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

import bisect
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector


def fail(msg):
    print('RECIPE_ERROR: ' + msg)
    sys.exit(1)


argv = sys.argv[sys.argv.index('--') + 1:]
BODY, CFG_FILE, OUT = argv[0], argv[1], argv[2]
CFG = json.load(open(CFG_FILE, encoding='utf-8'))
OFF = CFG['offsets']
TEXTURE_CAP = 2048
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


def import_clip(path, name, in_place=False, centre=False):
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
    if centre:
        # A clip recorded away from its origin (the crouch sits 0.3 m forward): put its feet where J's rest feet are.
        bpy.context.scene.frame_set(f0)
        update()
        feet = sum(((src.matrix_world @ src.pose.bones[PRE + f'{s_} Foot'].head) for s_ in ('L', 'R')), Vector()) / 2
        rest = (bone_w('L Foot') + bone_w('R Foot')) / 2
        d = feet - rest
        d.z = 0
        holder.location = holder.location - d
        update()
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
if anims.get('crouch'):
    import_clip(anims['crouch'], 'crouch', centre=True)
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


# How a forward lean splits over the spine, from the bottom: a rider leans mostly low in the back, the chest follows. With
# an even split his chest folded over while his lower back stayed nearly upright, and a 70 degree "bend" put his
# shoulders only about 35 degrees forward: too short for clip-ons. (Turning the pelvis instead pushed the flesh of his
# hips into the seat.)
BEND_SHARE = (('Spine', 0.6), ('Spine1', 0.25), ('Spine2', 0.15))


def bend_spine(angle):
    """Leans J forward by `angle` (his chest turns by the whole angle), shared out as in BEND_SHARE."""
    lateral = Vector((1, 0, 0))
    for n, share in BEND_SHARE:
        pb = ARM.pose.bones[PRE + n]
        head = ARM.matrix_world @ pb.head
        w = ARM.matrix_world @ pb.matrix
        r = Matrix.Translation(head) @ Matrix.Rotation(-angle * share, 4, lateral) @ Matrix.Translation(-head)  # top towards +Y (forward)
        pb.matrix = ARM.matrix_world.inverted() @ (r @ w)
        update()


def roll_spine(angle):
    """Rolls the spine about J's forward axis (+Y): + tips his head towards +X (his right)."""
    fwd = Vector((0, 1, 0))
    for n in ('Spine', 'Spine1', 'Spine2'):
        pb = ARM.pose.bones[PRE + n]
        head = ARM.matrix_world @ pb.head
        w = ARM.matrix_world @ pb.matrix
        r = Matrix.Translation(head) @ Matrix.Rotation(angle / 3, 4, fwd) @ Matrix.Translation(-head)
        pb.matrix = ARM.matrix_world.inverted() @ (r @ w)
        update()


# Cornering styles (on top of neutral), for a turn to J's right or left. hangoff: hips slide off the seat to the inside
# and the upper body leans in, the inside knee points out at the road; leanout: the upper body stays upright while the
# bike leans under him (rolled to the outside of the bike), knees in. shift: hips sideways (m, + inside); roll: upper
# body towards the inside; knee: how much further out the inside knee points; head: share of the roll the head takes back.
STYLES = {
    'hangoff': {'shift': 0.12, 'roll': math.radians(22), 'bend': math.radians(8), 'knee': 2.4, 'head': 0.4},
    'leanout': {'shift': -0.04, 'roll': math.radians(-25), 'bend': 0.0, 'knee': 0.0, 'head': 0.0},
}
STYLE_POSES = [f'{st}-{turn}' for st in STYLES for turn in ('right', 'left')]


# Body segment mass shares (Dempster, via Winter's Biomechanics tables) and the bones whose heads bound each segment.
SEGMENTS = [(0.081, 'Head', 'Head'), (0.497, 'Pelvis', 'Neck')] + [
    seg for s_ in ('L', 'R') for seg in (
        (0.028, f'{s_} UpperArm', f'{s_} Forearm'), (0.016, f'{s_} Forearm', f'{s_} Hand'), (0.006, f'{s_} Hand', f'{s_} Hand'),
        (0.100, f'{s_} Thigh', f'{s_} Calf'), (0.0465, f'{s_} Calf', f'{s_} Foot'), (0.0145, f'{s_} Foot', f'{s_} Foot'))]


def body_com():
    """J's centre of mass in the current pose (world), from the segment shares above."""
    tot = Vector((0, 0, 0))
    m = 0.0
    for w, a, b in SEGMENTS:
        if a == b == 'Head':
            c = (posed_w('Head') + ARM.matrix_world @ ARM.pose.bones[PRE + 'Head'].tail) / 2
        else:
            c = (posed_w(a) + posed_w(b)) / 2
        tot += w * c
        m += w
    return tot / m


def style_of(pose):
    """(style, inside side 'L'/'R') for a cornering pose, else (None, None)."""
    if pose in STYLE_POSES:
        st, turn = pose.split('-')
        return STYLES[st], ('R' if turn == 'right' else 'L')
    return None, None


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


FWD, UP = Vector((0, 1, 0)), Vector((0, 0, 1))
PALM_ABOVE = OFF['palmAboveGripM']   # the middle knuckle sits this far from the grip's axis (bar radius + palm)
PALM_OUT = OFF['palmOutM']           # and this far outward of the grip's middle
SEAT_SINK = OFF['seatSinkM']         # the seat foam gives this much under him
TOE_DOWN = math.radians(OFF['toeDownDeg'])
LIMITS = {'palm': 0.015, 'sole': 0.02, 'seat': 0.02, 'ground': 0.02, 'penetration': 0.015}


def perp(v, a):
    return (v - a * v.dot(a)).normalized()


def side_out(s):
    """J's left is -X (he faces +Y with +Z up)."""
    return Vector((-1 if s == 'L' else 1, 0, 0))


def hand_goal(axis):
    """The hand's frame on a grip: knuckles forward and 35 degrees down across the grip, thumb inwards under it; and u,
    the back-of-the-hand direction (away from the grip)."""
    f = perp(FWD * math.cos(math.radians(35)) - UP * math.sin(math.radians(35)), axis)
    t = -axis * 0.6 - UP * 0.5 + FWD * 0.2
    u = f.cross(axis).normalized()
    if u.z < 0:
        u = -u
    return f, t, u


def hand_frame_now(s):
    wrist = posed_w(f'{s} Hand')
    f = sum((posed_w(f'{s} Finger{i}') for i in (1, 2, 3, 4)), Vector()) / 4 - wrist
    t = posed_w(f'{s} Finger0') - wrist
    return wrist, f, t


def grip_hand(s, f_goal, t_goal, palm):
    """Turns the hand into its grip frame and curls the fingers round the grip (towards the palm)."""
    wrist, f, t = hand_frame_now(s)
    r = frame(f_goal, t_goal) @ frame(f, t).inverted()
    rotate_bone_world(f'{s} Hand', r.to_quaternion().to_matrix(), wrist)
    for i, segs in ((1, 3), (2, 3), (3, 3), (4, 3), (0, 3)):
        for k in range(segs):
            name = f'{s} Finger{i}' if k == 0 else f'{s} Finger{i}{k}'
            if PRE + name not in ARM.pose.bones:
                continue
            pb = ARM.pose.bones[PRE + name]
            head = ARM.matrix_world @ pb.head
            d = (ARM.matrix_world @ pb.tail) - head
            ax = d.cross(palm)
            if ax.length < 1e-6:
                continue
            rotate_bone_world(name, Matrix.Rotation(math.radians(30 if i == 0 else 55), 3, ax.normalized()), head)


def g(v, d=(0, 0, 0)):
    return gltf_to_bl([v[0] + d[0], v[1] + d[1], v[2] + d[2]])


# Rest-pose measurements the riding poses need: where the middle knuckle sits in the hand, where the ball of each boot is.
reset_pose()
HAND_REST = {}
for s_ in ('L', 'R'):
    w_, f_, t_ = hand_frame_now(s_)
    HAND_REST[s_] = (frame(f_, t_), posed_w(f'{s_} Finger2') - w_)
FOOT_REST = {}
for s_, b_ in (('L', boot), ('R', boot_r)):
    bp = [b_.matrix_world @ v.co for v in b_.data.vertices]
    lo_, hi_ = box(bp)
    by = hi_.y - (hi_.y - lo_.y) / 3  # one third of the boot back from the toe
    ring = [p for p in bp if abs(p.y - by) < 0.015 and p.z < lo_.z + 0.02]
    ball = Vector((sum(p.x for p in ring) / len(ring), by, lo_.z)) if ring else Vector(((lo_.x + hi_.x) / 2, by, lo_.z))
    fm = (ARM.matrix_world @ ARM.pose.bones[PRE + f'{s_} Foot'].matrix).to_3x3().normalized()
    FOOT_REST[s_] = (fm, ball - posed_w(f'{s_} Foot'))


def foot_goal(s):
    """The foot's world rotation on a peg (the rest foot, toe tipped down) and the ankle-to-ball vector in it."""
    fm, d = FOOT_REST[s]
    r = Matrix.Rotation(-TOE_DOWN, 3, 'X')
    return r @ fm, r @ d


def set_foot(s, want):
    pb = ARM.pose.bones[PRE + f'{s} Foot']
    now = (ARM.matrix_world @ pb.matrix).to_3x3().normalized()
    rotate_bone_world(f'{s} Foot', want @ now.inverted(), posed_w(f'{s} Foot'))


# How far the bike tips onto J's left foot at a stop: the bike's own figure (physics.stopLeanDeg in its map: a tall bike
# tips further for his foot to reach the ground), else the usual one. Set per bike below.
STOP_LEAN = [math.radians(OFF['stopLeanDeg'])]


# How far the chassis sits lower with J aboard than the model as drawn, where his left foot goes down (the rider sag: the
# runtime lowers the chassis, and him with it, by the same figures). Set per bike below.
SAG_DROP = [0.0]


def sag_drop(rig):
    """The chassis drop at the left peg from the bike's rider sag: the rear drops by its sag, the front by its fork sag
    (along the raked fork), in between along the wheelbase."""
    ph = rig.get('physics') or {}
    f = (ph.get('riderSagFrontM') or 0.0) * math.cos(math.radians(ph.get('rakeDeg') or 24))
    r = ph.get('riderSagRearM') or 0.0
    L = rig['wheelbaseM']
    share = min(1.0, max(0.0, (L / 2 - rig['points']['pegLeft'][2]) / L))  # 0 at the rear axle, 1 at the front
    return r + (f - r) * share


def ground_z(x):
    """Height of the ground in the bike's space at a stop: the bike leans STOP_LEAN onto J's left foot (about the tyres'
    contact line), so on the left the ground comes up to meet him; and his weight sinks the chassis by the rider sag."""
    return SAG_DROP[0] - x * math.tan(STOP_LEAN[0])


def boot_low(s):
    """Height of the boot's lowest point above the ground at a stop."""
    b = boot if s == 'L' else boot_r
    mw = b.matrix_world
    return min((mw @ v.co).z - ground_z((mw @ v.co).x) for v in b.data.vertices)


def point_toe(s):
    """At a stop on a tall seat the foot that goes down stands on its toes: tip it down until the boot touches the ground."""
    fm, _ = FOOT_REST[s]
    for a in range(0, 61, 5):
        set_foot(s, Matrix.Rotation(-math.radians(a), 3, 'X') @ fm)
        if boot_low(s) <= 0.005:
            break


def body_points(exclude_hands=True):
    """J's skinned body and boots in the current pose (world, numpy), hands left out (they hold the grips)."""
    dg = bpy.context.evaluated_depsgraph_get()
    out = []
    for o in BODY_MESHES + [boot, boot_r]:
        eo = o.evaluated_get(dg)
        me = eo.to_mesh()
        n = len(me.vertices)
        a = np.empty(n * 3)
        me.vertices.foreach_get('co', a)
        mw = np.array(eo.matrix_world)
        a = a.reshape(n, 3) @ mw[:3, :3].T + mw[:3, 3]
        eo.to_mesh_clear()
        out.append(a)
    pts = np.concatenate(out)
    if exclude_hands:
        for s_ in ('L', 'R'):
            h = np.array(posed_w(f'{s_} Hand'))
            pts = pts[np.linalg.norm(pts - h, axis=1) > 0.14]
    return pts


def seat_height(rig):
    """Seat height (Blender z) as a function of Blender y, from the rig's centreline profile (flat if it has none)."""
    prof = rig.get('seatProfile')
    if not prof:
        return lambda y: np.full(np.shape(y), rig['points']['seat'][1]), (-1e9, 1e9)
    zs = np.array([-p[0] for p in prof])[::-1]  # Blender y = -glTF z, increasing
    hs = np.array([p[1] for p in prof])[::-1]
    return (lambda y: np.interp(y, zs, hs)), (zs[0], zs[-1])


def crotch(pts):
    """J's crotch strip (between his thighs, within 3.5 cm of his middle, below his hips): Rocketbox skinning lets it sag
    a few cm when the thighs bend to ride, so the seat check and the inside-the-bike check measure his cheeks and
    thighs instead."""
    pel = posed_w('Pelvis')
    return (np.abs(pts[:, 0] - pel.x) < 0.035) & (pts[:, 2] < pel.z) & (pts[:, 2] > pel.z - 0.2) & (np.abs(pts[:, 1] - pel.y) < 0.15)


def seat_gap(rig, slot):
    """Lowest point of J's seat relative to the bike's surface under it: + floats, - sinks. Measured on his body near and
    below the pelvis by casting rays down onto the installed bike (or, without its model, against the seat's centreline
    profile)."""
    pts = body_points()
    pel = posed_w('Pelvis')
    hips = (posed_w('L Thigh') + posed_w('R Thigh')) / 2
    near = np.hypot(pts[:, 0] - hips.x, pts[:, 1] - hips.y) < 0.17  # his buttocks, not his thighs reaching for the pegs
    m = near & (pts[:, 2] < hips.z) & (pts[:, 2] > hips.z - 0.22) & ~crotch(pts)
    tb = bike_tree(slot)
    if tb is None:
        h, (y0, y1) = seat_height(rig)
        m &= (np.abs(pts[:, 0]) < 0.06) & (pts[:, 1] > y0) & (pts[:, 1] < y1)
        return float((pts[m, 2] - h(pts[m, 1])).min()) if m.any() else None
    tree = tb[0]
    best = None
    down = Vector((0, 0, -1))
    for p in pts[m]:
        hit = tree.ray_cast(Vector((p[0], p[1], p[2] + 0.3)), down, 0.6)
        if hit[0] is None:
            continue
        d = p[2] - hit[0].z
        if best is None or d < best:
            best = d
    return best



BIKE_TREES = {}


def bike_tree(slot):
    """A BVH of the installed bike's surfaces (J's space is the bike's space), with each face's part name."""
    if slot in BIKE_TREES:
        return BIKE_TREES[slot]
    path = CFG.get('models', {}).get(slot)
    if not path:
        BIKE_TREES[slot] = None
        return None
    import bmesh
    from mathutils.bvhtree import BVHTree
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    bm = bmesh.new()
    names = []
    for o in new:
        if o.type != 'MESH':
            continue
        me = o.data.copy()
        me.transform(o.matrix_world)
        # Downloads are often drawn double-sided with some faces turned inside out (the Stark Varg's side plates): the
        # inside test reads the face normals, so turn each piece's faces to point out first.
        one = bmesh.new()
        one.from_mesh(me)
        bmesh.ops.recalc_face_normals(one, faces=one.faces)
        one.to_mesh(me)
        one.free()
        n0 = len(bm.faces)
        bm.from_mesh(me)
        names.append((n0, o.name))
        bpy.data.meshes.remove(me)
    bm.faces.ensure_lookup_table()
    tree = BVHTree.FromBMesh(bm)
    bm.free()
    for o in new:
        bpy.data.objects.remove(o, do_unlink=True)
    BIKE_TREES[slot] = (tree, names)
    return BIKE_TREES[slot]


def penetration(slot, pick=None):
    """How deep J's body goes into the bike (metres) and where: (depth, bike part, J's point). pick(points) -> mask limits
    it to some of his body."""
    tb = bike_tree(slot)
    if tb is None:
        return None
    tree, names = tb
    worst = (0.0, '', None)
    pts = body_points()
    m = ~crotch(pts)
    if pick is not None:
        m &= pick(pts)
    starts = [nm[0] for nm in names]

    def part_of(face):
        return names[bisect.bisect_right(starts, face) - 1][1]

    for p in pts[m]:
        v = Vector(p)
        loc, nrm, idx, dist = tree.find_nearest(v, 0.08)
        if loc is None or dist <= worst[0] or dist < 1e-6 or (v - loc).dot(nrm) >= 0:
            continue
        # The normal says inside; a point really inside a part also finds that part again going on deeper (away from the
        # nearest surface). Next to the open end of a thin part (a footpeg's end) the normal can lie: the ray then
        # leaves into the air.
        d = (v - loc) / dist
        hit = tree.ray_cast(v + d * 1e-4, d, 0.6)
        part = part_of(idx)
        if hit[0] is None or part_of(hit[2]) != part:
            continue
        worst = (dist, part, v)
    return worst


def grip_targets(rig):
    """Hands on the grips: the middle knuckle just over each grip's axis; the wrist follows from the hand's grip frame.
    Per side: (knuckle, wrist, knuckles direction, thumb direction, back of the hand)."""
    pts = rig['points']
    hands = {}
    for s, side in (('L', 'Left'), ('R', 'Right')):
        G = g(pts['grip' + side])
        A = gltf_to_bl(rig.get('gripAxis' + side) or ([-1, 0, 0] if s == 'L' else [1, 0, 0])).normalized()
        f, t, u = hand_goal(A)
        rest_frame, k_off = HAND_REST[s]
        knuckle = G + A * PALM_OUT + u * PALM_ABOVE
        wrist = knuckle - (frame(f, t) @ rest_frame.inverted()) @ k_off
        hands[s] = (knuckle, wrist, f, t, u)
    return hands


def solve(rig, pose, pelvis_dz=0.0, knee_out=0.6, slide=0.12, foot_out=0.0, back=0.0, feet_at=None):
    """A riding pose by IK. feet_at {'L'|'R': (ankle, foot rotation)} puts a foot somewhere else than its peg (or the
    ground at a stop): getting on and off."""
    reset_pose()
    pts = rig['points']
    # Hips: first guess above the seat (same rule as pelvisTarget in src/world/rider.ts), settled onto it later.
    sp = pts['seat']
    prof = rig.get('seatProfile')
    if prof and len(prof) >= 3:
        # Just in front of the dip of the seat's front 60 % (the rider part), same rule as pelvisTarget/seatDip.
        z0, z1 = prof[0][0], prof[-1][0]
        front = [p for p in prof if p[0] <= z0 + 0.6 * (z1 - z0)]
        dy_ = min(p[1] for p in front)
        flat = [p[0] for p in front if p[1] <= dy_ + 0.01]
        dz_ = (min(flat) + max(flat)) / 2
        seat = gltf_to_bl([sp[0] + OFF['pelvis'][0], dy_ + OFF['pelvis'][1], dz_ - OFF['dipAheadM']])
    else:
        grip_z = (pts['gripLeft'][2] + pts['gripRight'][2]) / 2
        hz = min(sp[2] + OFF['hipRangeM'][1], max(sp[2] + OFF['hipRangeM'][0], grip_z + OFF['hipToGripM']))
        seat = gltf_to_bl([sp[0] + OFF['pelvis'][0], sp[1] + OFF['pelvis'][1], hz])
    seat = seat + Vector((0, -back, pelvis_dz))
    style, inside = style_of(pose)
    if style:
        seat = seat + side_out(inside) * style['shift']
    place_bone('Pelvis', seat)
    if style:
        roll_spine(style['roll'] * side_out(inside).x)
    hands = grip_targets(rig)
    feet = {}
    for s, side in (('L', 'Left'), ('R', 'Right')):
        want, d = foot_goal(s)
        ball = g(pts['peg' + side]) + side_out(s) * foot_out
        feet[s] = (ball, ball - d, want)
    if pose == 'footdown':
        # At a stop the rider slides his hips towards the foot that goes down (one cheek stays on the seat), as far as it
        # takes for that foot to reach the ground, and stands on its toes.
        place_bone('Pelvis', seat + Vector((-slide, 0, 0)))
        pl = pts['pegLeft']
        want_ank = gltf_to_bl([pl[0] - 0.10, 0.10 + ground_z(pl[0] - 0.10), pl[2] - 0.05])
        hip = posed_w('L Thigh')
        reach = LEG_LEN * 0.985
        ank = want_ank if (want_ank - hip).length <= reach else hip + (want_ank - hip).normalized() * reach
        feet['L'] = (None, ank, None)
    for s, (a, rot) in (feet_at or {}).items():
        feet[s] = (None, a, rot)
    # Bend forward until both wrists are in reach (shoulders within 0.95 x arm length).
    bend = 0.0
    while bend < math.radians(70):
        if all((posed_w(f'{s} UpperArm') - hands[s][1]).length <= ARM_LEN * 0.95 for s in ('L', 'R')):
            break
        bend_spine(math.radians(2))
        bend += math.radians(2)
    if pose == 'tuck':
        bend_spine(math.radians(TUCK[0]))
        bend += math.radians(TUCK[0])
    if style and style['bend']:
        bend_spine(style['bend'])
        bend += style['bend']
    # A rider looks up the road: lift the head back against the bend, leaving it a little bowed.
    lift = min(max(bend - math.radians(10), 0.0), math.radians(60))
    hb = ARM.pose.bones[PRE + 'Head']
    hp = ARM.matrix_world @ hb.head
    r = Matrix.Translation(hp) @ Matrix.Rotation(lift, 4, Vector((1, 0, 0))) @ Matrix.Translation(-hp)
    hb.matrix = ARM.matrix_world.inverted() @ (r @ (ARM.matrix_world @ hb.matrix))
    update()
    if style and style['head']:
        # Eyes back towards level: the head takes back part of the body's roll.
        hp = ARM.matrix_world @ hb.head
        r = Matrix.Translation(hp) @ Matrix.Rotation(-style['roll'] * style['head'] * side_out(inside).x, 4, Vector((0, 1, 0))) @ Matrix.Translation(-hp)
        hb.matrix = ARM.matrix_world.inverted() @ (r @ (ARM.matrix_world @ hb.matrix))
        update()
    made = []
    for s in ('L', 'R'):
        out = side_out(s)
        sh = posed_w(f'{s} UpperArm')
        w = hands[s][1]
        made += ik(f'{s} Forearm', w, (sh + w) / 2 + out * 0.4 + Vector((0, -0.1, -0.3)))
        hip = posed_w(f'{s} Thigh')
        a = feet[s][1]
        k_out = knee_out + (style['knee'] if style and s == inside else 0.0)
        made += ik(f'{s} Calf', a, (hip + a) / 2 + Vector((0, 0.5, 0.1)) + out * k_out)
    update()
    for s in ('L', 'R'):
        knuckle, wrist, f, t, u = hands[s]
        grip_hand(s, f, t, -u)
        if feet[s][2] is not None:
            set_foot(s, feet[s][2])
    if pose == 'footdown' and 'L' not in (feet_at or {}):
        point_toe('L')
    contact = {}
    for s in ('L', 'R'):
        contact['palm' + s] = (posed_w(f'{s} Finger2') - hands[s][0]).length
        ball, _, want = feet[s]
        if ball is not None:
            fm, d = FOOT_REST[s]
            now = (ARM.matrix_world @ ARM.pose.bones[PRE + f'{s} Foot'].matrix).to_3x3().normalized()
            contact['sole' + s] = (posed_w(f'{s} Foot') + now @ fm.inverted() @ d - ball).length
    return made, contact


def settle(slot, rig, pose, knee_out=0.6, slide=0.12, back=0.0):
    """Solves the pose with the pelvis raised or lowered (bisection, within 15 cm) until J's seat rests on the seat."""
    def at(dz):
        m, c = solve(rig, pose, dz, knee_out, slide, back=back)
        gap = seat_gap(rig, slot)
        return m, c, (None if gap is None else gap + SEAT_SINK)

    made, contact, err = at(0.0)
    if err is None or abs(err) < 0.004:
        return made, contact, 0.0
    lo, hi = (-0.15, 0.0) if err > 0 else (0.0, 0.15)  # floating: lower him; sunk: raise him
    dz = 0.0
    for _ in range(8):
        dz = (lo + hi) / 2
        for e in made:
            bpy.data.objects.remove(e, do_unlink=True)
        made, contact, err = at(dz)
        if err is None or abs(err) < 0.004:
            break
        if err > 0:
            hi = dz
        else:
            lo = dz
    return made, contact, dz


def belly(pts):
    """Which points of J are the front of his body below the chest (belly, groin): near his middle, ahead of his hips."""
    pel = posed_w('Pelvis')
    return (np.abs(pts[:, 0] - pel.x) < 0.12) & (pts[:, 1] > pel.y) & (pts[:, 2] > pel.z - 0.1) & (pts[:, 2] < pel.z + 0.3)


LAST_FIT = {}  # what fit() settled on: the pelvis height change, the stop slide, the slide back, knees out, boots out


def fit(slot, rig, pose):
    """Solves a riding pose, settles J onto the seat (at a stop: slides his hips over until the foot is down) and swings
    his knees out until nothing of him is inside the bike."""
    fd = pose == 'footdown'
    slide = 0.12
    made, contact, dz = settle(slot, rig, pose)
    while fd and boot_low('L') > 0.01 and slide < 0.21:  # up to one cheek off the seat (a tall supermoto needs it)
        slide += 0.03
        for e in made:
            bpy.data.objects.remove(e, do_unlink=True)
        made, contact, dz = settle(slot, rig, pose, slide=slide)
    # His belly against the back of the tank (a sport bike's seat ends at the tank and he leans far forward): he sits
    # back on the seat, a centimetre at a time, until he only touches it.
    back = 0.0
    pen = penetration(slot, belly)
    while pen and pen[0] > 0.01 and back < 0.08:
        back += 0.01
        for e in made:
            bpy.data.objects.remove(e, do_unlink=True)
        made, contact, dz = settle(slot, rig, pose, slide=slide, back=back)
        pen = penetration(slot, belly)
    pen = penetration(slot)
    # Nothing of him inside the bike: knees further out, the boot further out along its peg (its heel clear of the peg
    # bracket), keeping the best try.
    tried = [((pen[0] if pen else 0.0), 0.6, 0.0)]
    for fo in (0.0, 0.015, 0.03):
        for k in (0.6, 1.0, 1.6, 2.4):
            if pen is None or min(tried)[0] <= 0.012 or (fo, k) == (0.0, 0.6):
                continue
            for e in made:
                bpy.data.objects.remove(e, do_unlink=True)
            made, contact = solve(rig, pose, dz, k, slide, fo, back)
            pen = penetration(slot)
            tried.append((pen[0], k, fo))
    best = min(tried)
    if pen is not None and best[1:] != tried[-1][1:]:
        for e in made:
            bpy.data.objects.remove(e, do_unlink=True)
        made, contact = solve(rig, pose, dz, best[1], slide, best[2], back)
        pen = penetration(slot)
    LAST_FIT.update(dz=dz, slide=slide, back=back, knee=best[1], fo=best[2])
    gap = seat_gap(rig, slot)
    contact['seat'] = abs(gap + SEAT_SINK) if gap is not None else None
    if fd:
        contact['groundL'] = max(0.0, boot_low('L'))
    contact['penetration'] = pen[0] if pen else None
    return made, contact, pen


# The tuck: this much further forward than riding, or less where his helmet or chest would go into the bike (a sport
# bike's screen and tank sit close: he gets down until he touches them, no further).
TUCK = [25]
TUCK_TRIES = (25, 20, 15, 10, 5)

# --- Getting on and off ----------------------------------------------------------------------------------------------
# mount-<bike>: J stands on the bike's left by the left peg, takes both grips, swings his right leg back and over the
# seat, sits and ends exactly in ride-<bike>-footdown; dismount-<bike> is the same frames backwards. The bike stands as
# the runtime holds it at a stop (leaned stopLeanDeg onto his left side, sunk by the rider sag), so the ground is tilted
# in the bike's space and J, standing, is turned upright to the world. Keys solved by IK, in between eased
# (Catmull-Rom through the keys) and baked at 30 fps; every other frame is checked against the bike.
# stand, hands coming up over the tank, hands on the grips, leg back, leg over the seat, leg on the far side, settling,
# sitting (footdown)
MOVE_KEYS = (0.0, 0.22, 0.45, 0.85, 1.25, 1.6, 1.95, 2.4)
GRIPS_KEY = 2            # his hands are on the grips from this key; his right foot leaves the ground after it
LIFT_KEY = 4             # his left foot stays on the ground until this key, then steps to where it goes down at a stop
MOVE_SEC = MOVE_KEYS[-1]
LEG_CLEAR = 0.25         # right ankle above the highest point of the seat and tail it swings over (sole clears ~0.15 m)
HIP_CLEAR = 0.25         # standing, his pelvis this far out from the bike's side
STAND_WIDTH = 0.20       # his feet this far apart
reset_pose()
ANKLE_H = posed_w('L Foot').z - min((boot.matrix_world @ v.co).z for v in boot.data.vertices)
PELVIS_OFF = posed_w('Pelvis') - (posed_w('L Foot') + posed_w('R Foot')) / 2
IDLE0 = None


def snapshot():
    return {pb.name: pb.matrix_basis.copy() for pb in ARM.pose.bones}


def apply_snapshot(snap):
    for pb in ARM.pose.bones:
        pb.matrix_basis = snap[pb.name].copy()
    update()


def idle_pose():
    """J's pose on the first frame of his idle clip (arms relaxed at his sides)."""
    reset_pose()
    tr = ARM.animation_data.nla_tracks['idle']
    tr.mute = False
    bpy.context.scene.frame_set(int(tr.strips[0].frame_start))
    snap = snapshot()
    tr.mute = True
    reset_pose()
    return snap


def world_up():
    """The world's up in the bike's space at a stop (the bike leans STOP_LEAN to its left)."""
    return Vector((math.sin(STOP_LEAN[0]), 0, math.cos(STOP_LEAN[0])))


def tilt():
    return Matrix.Rotation(STOP_LEAN[0], 3, 'Y')


def ground_ankle(x, y):
    """Where an ankle goes for a boot standing flat on the ground at (x, y)."""
    return Vector((x, y, ground_z(x))) + world_up() * ANKLE_H


def top_at(slot, rig, x, y):
    """Height of the bike's top surface at (x, y) (Blender), from its model, else from the seat profile."""
    tb = bike_tree(slot)
    if tb is not None:
        hit = tb[0].ray_cast(Vector((x, y, 3.0)), Vector((0, 0, -1)), 4.0)
        return hit[0].z if hit[0] is not None else 0.0
    h, (y0, y1) = seat_height(rig)
    return float(h(y)) if y0 <= y <= y1 else 0.0


def reach_grips(hands):
    """Bends J forward and turns his chest towards the bike until both wrists are within reach of the grips."""
    bend = roll = 0.0
    while bend < math.radians(60):
        if all((posed_w(f'{s} UpperArm') - hands[s][1]).length <= ARM_LEN * 0.95 for s in ('L', 'R')):
            break
        bend_spine(math.radians(2))
        bend += math.radians(2)
        if roll < math.radians(30):
            roll_spine(math.radians(1.5))
            roll += math.radians(1.5)
    return bend


def stand_key(slot, rig, ankles, shift=Vector(), grips=True, extra_bend=0.0, swing=None, hands_up=False):
    """J standing upright (to the world) on his feet at `ankles` {'L', 'R'}; hands on the grips; `swing` lifts the right
    ankle there instead (his right foot off the ground; its knee goes where it keeps out of the bike). Returns the IK
    helpers to remove."""
    pole = None
    if swing is not None:
        tries = []
        for cand in SWING_POLES:
            made = _stand(rig, ankles, shift, grips, extra_bend, swing, cand, hands_up)
            pen = penetration(slot)
            tries.append((pen[0] if pen else 0.0, SWING_POLES.index(cand)))
            for e in made:
                bpy.data.objects.remove(e, do_unlink=True)
        pole = SWING_POLES[min(tries)[1]]
    return _stand(rig, ankles, shift, grips, extra_bend, swing, pole, hands_up)


# Where the swinging right knee may point (from the middle of hip and ankle): with the foot up behind him, a knee can
# only point down, or down and out to his left, or down and forwards.
# Hands on their way to the grips: lifted over the tank (from the grips: towards him, back, up).
HANDS_UP = Vector((-0.12, -0.08, 0.22))
SWING_POLES = [Vector((0, 0, -0.6)), Vector((-0.4, 0, -0.45)), Vector((0, 0.3, -0.5))]


def _stand(rig, ankles, shift, grips, extra_bend, swing, pole, hands_up=False):
    reset_pose()  # mutes the clips already made, so they cannot move him when the key is baked
    apply_snapshot(IDLE0)
    mid = (ankles['L'] + ankles['R']) / 2
    place_bone('Pelvis', mid + tilt() @ PELVIS_OFF - world_up() * 0.03 + shift)
    rotate_bone_world('Pelvis', tilt(), posed_w('Pelvis'))
    made = []
    hands = grip_targets(rig)
    bend = reach_grips(hands) if grips else 0.0
    if extra_bend:
        bend_spine(extra_bend)
        bend += extra_bend
    # He looks ahead over the bars, not down at the tank: the head lifts back against the bend.
    lift = min(max(bend - math.radians(10), 0.0), math.radians(50))
    if lift:
        hb = ARM.pose.bones[PRE + 'Head']
        hp = ARM.matrix_world @ hb.head
        hb.matrix = ARM.matrix_world.inverted() @ (Matrix.Translation(hp) @ Matrix.Rotation(lift, 4, Vector((1, 0, 0))) @ Matrix.Translation(-hp) @ (ARM.matrix_world @ hb.matrix))
        update()
    if grips:
        for s in ('L', 'R'):
            sh = posed_w(f'{s} UpperArm')
            w = hands[s][1] + (HANDS_UP if hands_up else Vector())
            # His right arm reaches across the tank from the bike's side: its elbow goes up and back, clear of the tank.
            pole = side_out(s) * 0.4 + Vector((0, -0.1, -0.3)) if s == 'L' else side_out(s) * 0.1 + Vector((0, -0.2, 0.35))
            made += ik(f'{s} Forearm', w, (sh + w) / 2 + pole)
    for s in ('L', 'R'):
        hip = posed_w(f'{s} Thigh')
        if s == 'R' and swing is not None:
            made += ik('R Calf', swing, (hip + swing) / 2 + pole)
        else:
            made += ik(f'{s} Calf', ankles[s], (hip + ankles[s]) / 2 + Vector((0, 0.6, 0)) + side_out(s) * 0.1)
    update()
    if grips and not hands_up:
        for s in ('L', 'R'):
            knuckle, wrist, f, t, u = hands[s]
            grip_hand(s, f, t, -u)
    for s in ('L', 'R'):
        if not (s == 'R' and swing is not None):
            set_foot(s, tilt() @ FOOT_REST[s][0])
    return made


def bake_key(made):
    """The pose now (IK included) as plain bone transforms; removes the IK helpers."""
    bpy.context.scene.frame_set(1)
    act = bake_pose(1, 1)
    snap = snapshot()
    ARM.animation_data.action = None
    bpy.data.actions.remove(act)
    for e in made:
        bpy.data.objects.remove(e, do_unlink=True)
    return snap


def half_width(slot, y0):
    """How far the bike reaches out to its left where a man standing beside it at y0 has his legs, hips and chest."""
    tb = bike_tree(slot)
    if tb is None:
        return 0.18
    out = 0.0
    for y in (y0 - 0.3, y0 - 0.15, y0, y0 + 0.15, y0 + 0.3, y0 + 0.45):
        for z in (0.3, 0.45, 0.6, 0.75, 0.9, 1.05, 1.2):
            hit = tb[0].ray_cast(Vector((-2.0, y, z)), Vector((1, 0, 0)), 4.0)
            if hit[0] is not None:
                out = max(out, -hit[0].x)
    return out


def mount_keys(slot, rig, fd_snap, fd_fit):
    """The key poses of getting on, from standing beside the bike to footdown."""
    pts = rig['points']
    pl, pr = pts['pegLeft'], pts['pegRight']
    down = gltf_to_bl([pl[0] - 0.10, 0, pl[2] - 0.05])  # where his left ankle goes at a stop
    # He stands with his hips clear of the bike's side, his feet under them, by the left peg.
    # (Upright to the world, he leans towards the bike in its space: his feet go that much further out.)
    px = -(half_width(slot, down.y) + HIP_CLEAR) - (tilt() @ PELVIS_OFF).x
    lx = px - STAND_WIDTH / 2
    ank = {'L': ground_ankle(lx, down.y), 'R': ground_ankle(lx + STAND_WIDTH, down.y)}
    keys = [bake_key(stand_key(slot, rig, ank, grips=False)), bake_key(stand_key(slot, rig, ank, hands_up=True)),
            bake_key(stand_key(slot, rig, ank))]
    # The right leg goes back and up, then across over the seat, high enough to clear its highest point, and down on
    # the far side.
    pel = posed_w('Pelvis')
    by = pel.y - 0.85
    xs = (-0.3, -0.2, -0.1, 0.0, 0.1, 0.2)
    # Everything his leg sweeps over, from behind his hips to past where his foot goes.
    top = max(top_at(slot, rig, x, pel.y - 0.3 - 0.1 * k) for x in xs for k in range(int((pel.y - 0.3 - (by - 0.15)) / 0.1) + 1))
    hz = top + LEG_CLEAR
    bend = math.radians(10)
    keys.append(bake_key(stand_key(slot, rig, ank, extra_bend=bend, swing=Vector((lx + STAND_WIDTH, by, hz)))))
    keys.append(bake_key(stand_key(slot, rig, ank, shift=Vector((0.05, 0, 0.04)), extra_bend=bend, swing=Vector((0.0, by, hz)))))
    # Over: hips coming over the seat, right foot high on the far side, left foot leaving the ground for its spot at a
    # stop; then down: hips just above the seat, right foot by its peg.
    peg_r = g(pr)
    want_r, _ = foot_goal('R')
    l_rot = tilt() @ FOOT_REST['L'][0]
    l_down = ground_ankle(down.x, down.y)
    for dz, r_ank, share in ((0.12, Vector((peg_r.x + 0.25, by + 0.15, hz + 0.05)), 0.4),
                             (0.04, Vector((peg_r.x + 0.12, peg_r.y - 0.05, peg_r.z + 0.15)), 0.8)):
        l_ank = ank['L'].lerp(l_down, share) + world_up() * 0.06
        made, _ = solve(rig, 'footdown', fd_fit['dz'] + dz, fd_fit['knee'], fd_fit['slide'], fd_fit['fo'], fd_fit['back'],
                        feet_at={'L': (l_ank, l_rot), 'R': (r_ank, want_r)})
        keys.append(bake_key(made))
    keys.append(fd_snap)
    return keys, ank


def _decomp(m):
    loc, rot, sc = m.decompose()
    return loc, rot, sc


def blend_keys(keys, times, t):
    """The pose at time t: each bone's location, turn and scale through the keys (Catmull-Rom, still at both ends)."""
    i = max(0, min(len(times) - 2, next((k for k in range(len(times) - 1) if t <= times[k + 1]), len(times) - 2)))
    u = (t - times[i]) / (times[i + 1] - times[i])
    out = {}
    for name in keys[0]:
        ds = [_decomp(k[name]) for k in keys]
        idx = [max(0, i - 1), i, i + 1, min(len(keys) - 1, i + 2)]
        P = [ds[j] for j in idx]
        # A turn and its negative are the same turn: keep each next to the one before.
        qs = [P[1][1].copy()]
        q0 = P[0][1].copy()
        if q0.dot(qs[0]) < 0:
            q0.negate()
        q2 = P[2][1].copy()
        if q2.dot(qs[0]) < 0:
            q2.negate()
        q3 = P[3][1].copy()
        if q3.dot(q2) < 0:
            q3.negate()
        Q = [q0, qs[0], q2, q3]

        def cr(a, b, c, d, ends):
            # Catmull-Rom with zero speed at the clip's first and last key.
            m1 = (c - a) * 0.5 if i > 0 else b * 0
            m2 = (d - b) * 0.5 if i + 1 < len(keys) - 1 else b * 0
            u2, u3 = u * u, u * u * u
            return b * (2 * u3 - 3 * u2 + 1) + m1 * (u3 - 2 * u2 + u) + c * (-2 * u3 + 3 * u2) + m2 * (u3 - u2)

        loc = cr(*[p[0] for p in P], None)
        qv = cr(*[Vector(q) for q in Q], None)
        sc = cr(*[p[2] for p in P], None)
        q = Quaternion(qv).normalized()
        out[name] = Matrix.LocRotScale(loc, q, sc)
    return out


def seg_of(times, t):
    """(segment index, place in it 0..1) of time t among key times."""
    i = max(0, min(len(times) - 2, next((k for k in range(len(times) - 1) if t <= times[k + 1]), len(times) - 2)))
    return i, (t - times[i]) / (times[i + 1] - times[i])


def through(P, times, t):
    """A point through the key points P at time t (Catmull-Rom, still at the first and last key)."""
    i, u = seg_of(times, t)
    a, b, c, d = P[max(0, i - 1)], P[i], P[i + 1], P[min(len(P) - 1, i + 2)]
    m1 = (c - a) * 0.5 if i > 0 else b * 0
    m2 = (d - b) * 0.5 if i + 1 < len(P) - 1 else b * 0
    u2, u3 = u * u, u * u * u
    return b * (2 * u3 - 3 * u2 + 1) + m1 * (u3 - 2 * u2 + u) + c * (-2 * u3 + 3 * u2) + m2 * (u3 - u2)


def aim(bone, child, target):
    """Turns a bone about its head so that its child's head goes towards target."""
    h = posed_w(bone)
    r = (posed_w(child) - h).rotation_difference(target - h)
    rotate_bone_world(bone, r.to_matrix(), h)


def limb(upper, lower, end, target, bend):
    """Puts the head of `end` (wrist, ankle) at target with the middle joint (elbow, knee) bent towards `bend`: two-bone
    IK worked out directly."""
    H, K, A = posed_w(upper), posed_w(lower), posed_w(end)
    l1, l2 = (K - H).length, (A - K).length
    d = target - H
    D = min(d.length, (l1 + l2) * 0.999)
    u = d.normalized()
    a = (l1 * l1 - l2 * l2 + D * D) / (2 * D)
    mid = H + u * a + perp(bend, u) * math.sqrt(max(0.0, l1 * l1 - a * a))
    aim(upper, lower, mid)
    aim(lower, end, H + u * D)


def two_bone(s, ankle, bend):
    limb(f'{s} Thigh', f'{s} Calf', f'{s} Foot', ankle, bend)


def hand_rot(s):
    return (ARM.matrix_world @ ARM.pose.bones[PRE + f'{s} Hand'].matrix).to_quaternion()


def arm_paths(keys):
    """Each arm's wrist, elbow-bend direction and hand turn (world) at each key."""
    out = {'L': ([], [], []), 'R': ([], [], [])}
    for k in keys:
        apply_snapshot(k)
        for s in ('L', 'R'):
            S, E, W = posed_w(f'{s} UpperArm'), posed_w(f'{s} Forearm'), posed_w(f'{s} Hand')
            out[s][0].append(W.copy())
            out[s][1].append(perp(E - S, W - S))
            out[s][2].append(hand_rot(s))
    return out


def leg_paths(keys):
    """Each leg's ankle and knee-bend direction at each key."""
    out = {'L': ([], []), 'R': ([], [])}
    for k in keys:
        apply_snapshot(k)
        for s in ('L', 'R'):
            H, K, A = posed_w(f'{s} Thigh'), posed_w(f'{s} Calf'), posed_w(f'{s} Foot')
            out[s][0].append(A.copy())
            out[s][1].append(perp(K - H, A - H))
    return out


def make_moves(slot, rig, fd_snap, fd_fit):
    """Bakes mount-<slot> and dismount-<slot>; checks every other frame against the bike; returns the checks."""
    keys, ank = mount_keys(slot, rig, fd_snap, fd_fit)
    reset_pose()
    fps = bpy.context.scene.render.fps
    n = int(round(MOVE_SEC * fps))
    frames = [blend_keys(keys, MOVE_KEYS, f / fps) for f in range(n)] + [keys[-1]]
    # The legs between the keys: each ankle along a smooth path through its key places (planted feet stay exactly put),
    # the knee bent the way the keys bend it, so a leg swinging over the seat keeps its line instead of the turns
    # between two keys taking the knee through the bike.
    paths = leg_paths(keys)
    arms = arm_paths(keys)
    planted = {'L': MOVE_KEYS[LIFT_KEY], 'R': MOVE_KEYS[GRIPS_KEY]}
    for f in range(1, n):
        t = f / fps
        apply_snapshot(frames[f])
        for s in ('L', 'R'):
            P, B = paths[s]
            i, u = seg_of(MOVE_KEYS, t)
            bend = B[i].lerp(B[i + 1], u)
            if t <= planted[s]:
                two_bone(s, ank[s], bend)
                # Where his leg cannot reach down (rising as the other leg swings), he goes up on his toes.
                for a_ in range(0, 61, 5):
                    set_foot(s, tilt() @ Matrix.Rotation(-math.radians(a_), 3, 'X') @ FOOT_REST[s][0])
                    if boot_low(s) <= 0.005:
                        break
            else:
                two_bone(s, through(P, MOVE_KEYS, t), bend)
        # Arms the same way: the wrists along their paths (on the grips once he holds them, whatever his body does), the
        # hands turned as the keys turn them.
        for s in ('L', 'R'):
            P, B, Q = arms[s]
            i, u = seg_of(MOVE_KEYS, t)
            on = t >= MOVE_KEYS[GRIPS_KEY]
            limb(f'{s} UpperArm', f'{s} Forearm', f'{s} Hand', P[GRIPS_KEY] if on else through(P, MOVE_KEYS, t), B[i].lerp(B[i + 1], u))
            want = Q[GRIPS_KEY] if on else Q[i].slerp(Q[i + 1], u)
            rotate_bone_world(f'{s} Hand', (want @ hand_rot(s).inverted()).to_matrix(), posed_w(f'{s} Hand'))
        frames[f] = snapshot()
    worst = (0.0, '', None, 0)
    clear = None
    ground = 0.0
    for f, snap in enumerate(frames):
        apply_snapshot(snap)
        t = f / fps
        # Boots never below the ground; the left one on it until he straddles, the right one until he lifts it.
        for s, until in (('L', MOVE_KEYS[LIFT_KEY]), ('R', MOVE_KEYS[GRIPS_KEY])):
            low = boot_low(s)
            ground = max(ground, -low)
            if t <= until or (s == 'L' and f == len(frames) - 1):
                ground = max(ground, abs(low))
        a = posed_w('R Foot')
        h, (y0, y1) = seat_height(rig)
        if abs(a.x) < 0.15 and y0 - 0.3 <= a.y <= y1 and t < MOVE_KEYS[6]:
            c = a.z - top_at(slot, rig, a.x, a.y)
            clear = c if clear is None else min(clear, c)
        if f % 2 == 0 or f == len(frames) - 1:
            pen = penetration(slot)
            if pen and pen[0] > worst[0]:
                worst = (pen[0], pen[1], pen[2], f)
    bad = []
    if worst[0] > LIMITS['penetration']:
        bad.append(f'goes into the bike\'s {worst[1]} by {worst[0] * 100:.1f} cm at {worst[3] / fps:.2f} s')
    if clear is not None and clear < 0.10:
        bad.append(f'his right ankle passes only {clear * 100:.1f} cm over the seat')
    if ground > LIMITS['ground']:
        bad.append(f'a boot is {ground * 100:.1f} cm off the ground where it stands')
    if bad:
        fail(f'J does not get on {slot} cleanly: ' + ', '.join(bad))
    for name, seq in ((f'mount-{slot}', frames), (f'dismount-{slot}', frames[::-1])):
        ARM.animation_data.action = None
        for tr in ARM.animation_data.nla_tracks:
            tr.mute = True  # or the clip just made would play over the poses being keyed
        for f, snap in enumerate(seq):
            apply_snapshot(snap)
            for pb in ARM.pose.bones:
                pb.keyframe_insert('location', frame=f)
                pb.keyframe_insert('rotation_quaternion', frame=f)
                pb.keyframe_insert('scale', frame=f)
        push(ARM.animation_data.action, name)
        CLIPS[name] = {'durationSec': round((len(seq) - 1) / fps, 3)}
    reset_pose()
    return {'penetration': round(worst[0], 4), 'seatClearM': None if clear is None else round(clear, 4),
            'groundM': round(ground, 4), 'standLeftX': round(ank['L'].x, 4)}


for pb in ARM.pose.bones:
    pb.rotation_mode = 'QUATERNION'
IDLE0 = idle_pose()
MOVES = {}

CONTACT = {}
for slot, rig in sorted(CFG['bikes'].items()):
    STOP_LEAN[0] = math.radians((rig.get('physics') or {}).get('stopLeanDeg') or OFF['stopLeanDeg'])
    SAG_DROP[0] = sag_drop(rig)
    for pose in ['neutral', 'tuck', 'footdown'] + STYLE_POSES:
        for TUCK[0] in (TUCK_TRIES if pose == 'tuck' else TUCK_TRIES[:1]):
            made, contact, pen = fit(slot, rig, pose)
            if pose != 'tuck' or not contact['penetration'] or contact['penetration'] <= LIMITS['penetration'] or TUCK[0] == TUCK_TRIES[-1]:
                break
            for e in made:
                bpy.data.objects.remove(e, do_unlink=True)
        name = f'ride-{slot}-{pose}'
        bad = []
        for k, v in contact.items():
            lim = LIMITS[k.rstrip('LR')] if k != 'seat' else LIMITS['seat']
            if v is not None and v > lim:
                if k == 'penetration':
                    bad.append(f'J goes into the bike\'s {pen[1]} by {v * 100:.1f} cm')
                elif k == 'groundL':
                    bad.append(f'at a stop his left boot stays {v * 100:.1f} cm above the ground (a tall seat: give the bike\'s map a '
                               f'bigger physics.stopLeanDeg, now {math.degrees(STOP_LEAN[0]):.0f})')
                else:
                    bad.append(f'{k} {v * 100:.1f} cm off')
        if bad:
            fail(f'J does not sit right on {slot} in the {pose} pose: ' + ', '.join(bad))
        CONTACT[name] = {k: (round(v, 4) if v is not None else None) for k, v in contact.items()}
        if pose == 'tuck':
            CONTACT[name]['tuckDeg'] = TUCK[0]
        if pose in STYLE_POSES:
            # How far his centre of mass sits off the bike's centreline (+ his right).
            CONTACT[name]['bodyOffsetM'] = round(body_com().x, 4)
        bpy.context.scene.frame_set(1)
        act = bake_pose(1, 2)
        if pose == 'footdown':
            fd_snap, fd_fit = snapshot(), dict(LAST_FIT)
        push(act, name)
        CLIPS[name] = {'durationSec': round(1 / bpy.context.scene.render.fps, 3)}
        for e in made:
            bpy.data.objects.remove(e, do_unlink=True)
    MOVES[f'mount-{slot}'] = make_moves(slot, rig, fd_snap, fd_fit)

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
json.dump({'triangles': tri, 'heightM': round(HEIGHT, 4), 'clips': CLIPS, 'bones': [b.name for b in ARM.data.bones], 'contact': CONTACT, 'moves': MOVES},
          open(os.path.join(OUT, 'report.json'), 'w'))
print('SHORTSMITH_EXPORTED')
