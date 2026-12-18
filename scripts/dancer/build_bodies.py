"""
The dancer body models: MPFB (MakeHuman for Blender) base mesh shaped by
its macro sliders, the built-in "game_engine" rig and its weights, exported
as a compact skinned mesh for the particle fields (dancer/bodies.ts and the
render core's particle_field_skin.rs).

Only MPFB's own bundled data is used (base mesh, macro targets, the
game_engine rig and weights): no skins, clothes or downloaded assets, so
the models are CC0 like every MakeHuman export.

Run headless with MPFB installed (Blender's own extension install):

  BLENDER_USER_RESOURCES=<profile with MPFB> Blender -b --factory-startup \
    --python scripts/dancer/build_bodies.py -- <out dir> [target triangles]

Writes <out dir>/<id>.json: rest joints (the body tracker's 18, apparitionFx.ts
`trackBody` order), vertices (millimetres), triangles and per-vertex bone
weights over the 15 body bones (dancer/bodies.ts `BODY_BONES`).
"""
import json
import os
import sys

import bpy
import addon_utils

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = argv[0] if argv else os.path.join(os.getcwd(), "bodies")
TARGET_TRIS = int(argv[1]) if len(argv) > 1 else 7000
os.makedirs(OUT, exist_ok=True)

mod = None
for m in addon_utils.modules():
    if m.__name__.endswith("mpfb"):
        mod = m.__name__
addon_utils.enable(mod, default_set=True)
import importlib
HumanService = importlib.import_module(mod + ".services.humanservice").HumanService
TargetService = importlib.import_module(mod + ".services.targetservice").TargetService
# The installed MPFB's version, from its extension manifest.
_manifest = os.path.join(os.path.dirname(importlib.import_module(mod).__file__), "blender_manifest.toml")
VERSION = next((l.split("=")[1].strip().strip('"') for l in open(_manifest) if l.startswith("version")), "2")

BODIES = {
    "athletic-male": {"gender": 1.0, "age": 0.5, "muscle": 0.72, "weight": 0.45, "proportions": 0.85, "height": 0.55, "cupsize": 0.5, "firmness": 0.5},
    "athletic-female": {"gender": 0.0, "age": 0.5, "muscle": 0.62, "weight": 0.42, "proportions": 0.85, "height": 0.5, "cupsize": 0.35, "firmness": 0.7},
    "slim-dancer": {"gender": 0.35, "age": 0.45, "muscle": 0.58, "weight": 0.25, "proportions": 1.0, "height": 0.62, "cupsize": 0.3, "firmness": 0.7},
}

# The 15 body bones (dancer/bodies.ts BODY_BONES) and the game_engine bones each takes.
BONES = ["pelvis", "chest", "head", "upperarm_l", "forearm_l", "hand_l", "upperarm_r", "forearm_r", "hand_r",
         "thigh_l", "shin_l", "foot_l", "thigh_r", "shin_r", "foot_r"]
def group_of(name):
    n = name.lower()
    side = "_l" if n.endswith("_l") else "_r" if n.endswith("_r") else ""
    if n in ("pelvis", "spine_01", "root"):
        return {"pelvis": 1.0}
    if n == "spine_02":
        return {"pelvis": 0.35, "chest": 0.65}
    if n.startswith("spine_03") or n.startswith("clavicle"):
        return {"chest": 1.0}
    if n.startswith("neck") or n == "head":
        return {"head": 1.0}
    if n.startswith("upperarm"):
        return {"upperarm" + side: 1.0}
    if n.startswith("lowerarm"):
        return {"forearm" + side: 1.0}
    if n.startswith("hand") or any(n.startswith(f) for f in ("thumb", "index", "middle", "ring", "pinky")):
        return {"hand" + side: 1.0}
    if n.startswith("thigh"):
        return {"thigh" + side: 1.0}
    if n.startswith("calf"):
        return {"shin" + side: 1.0}
    if n.startswith("foot") or n.startswith("ball"):
        return {"foot" + side: 1.0}
    return None

# Blender (z up, facing -y) to ours (y up, facing +z, the body's left toward +x).
def ours(v):
    return [v[0], v[2], -v[1]]

def mix(a, b, t):
    return [a[k] + (b[k] - a[k]) * t for k in range(3)]

for body_id, macros in BODIES.items():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    addon_utils.enable(mod, default_set=True)
    details = TargetService.get_default_macro_info_dict()
    details.update(macros)
    basemesh = HumanService.create_human(mask_helpers=True, detailed_helpers=True, extra_vertex_groups=False, feet_on_ground=True, scale=0.1, macro_detail_dict=details)
    rig = HumanService.add_builtin_rig(basemesh, "game_engine", import_weights=True)
    # Rest joints from the rig (armature space plus its location).
    loc = rig.matrix_world
    bones = rig.data.bones
    head_of = lambda n: ours(list(loc @ bones[n].head_local))
    tail_of = lambda n: ours(list(loc @ bones[n].tail_local))
    neck = head_of("neck_01")
    head_c = mix(head_of("head"), tail_of("head"), 0.5)
    pelvis = head_of("pelvis")
    joints = [
        mix(neck, pelvis, 0.3), head_of("hand_l"), head_of("hand_r"), head_c, mix(neck, head_c, 0.3), pelvis,
        head_of("upperarm_l"), head_of("upperarm_r"), head_of("lowerarm_l"), head_of("lowerarm_r"),
        head_of("thigh_l"), head_of("thigh_r"), head_of("calf_l"), head_of("calf_r"), head_of("foot_l"), head_of("foot_r"),
        head_of("middle_01_l"), head_of("middle_01_r"),
    ]
    # The body alone (helpers masked), its shape applied, decimated; not posed.
    for m in basemesh.modifiers:
        if m.type == 'ARMATURE':
            m.show_viewport = False
    dec = basemesh.modifiers.new("Decimate", 'DECIMATE')
    dg = bpy.context.evaluated_depsgraph_get()
    full = basemesh.evaluated_get(dg).to_mesh()
    full_tris = sum(len(p.vertices) - 2 for p in full.polygons)
    basemesh.evaluated_get(dg).to_mesh_clear()
    dec.ratio = min(1.0, TARGET_TRIS / max(1, full_tris))
    dg = bpy.context.evaluated_depsgraph_get()
    ev = basemesh.evaluated_get(dg)
    mesh = ev.to_mesh()
    mesh.calc_loop_triangles()
    names = {g.index: g.name for g in basemesh.vertex_groups}
    verts, weights = [], []
    for v in mesh.vertices:
        p = ours(list(basemesh.matrix_world @ v.co))
        verts.extend(int(round(c * 1000)) for c in p)
        acc = {}
        for g in v.groups:
            target = group_of(names.get(g.group, ""))
            if not target or g.weight <= 0:
                continue
            for b, share in target.items():
                acc[b] = acc.get(b, 0.0) + g.weight * share
        top = sorted(acc.items(), key=lambda kv: -kv[1])[:3]
        total = sum(w for _, w in top) or 1.0
        entry = []
        for b, w in top:
            entry.extend([BONES.index(b), round(w / total, 3)])
        if not entry:
            entry = [0, 1.0]
        weights.append(entry)
    tris = []
    for t in mesh.loop_triangles:
        tris.extend(t.vertices)
    ev.to_mesh_clear()
    out = {
        "id": body_id,
        "source": "MPFB " + VERSION + " base mesh and macro targets, game_engine rig and weights (CC0)",
        "macros": macros,
        "bones": BONES,
        "joints": [[round(c, 4) for c in j] for j in joints],
        "verts": verts,
        "tris": tris,
        "weights": weights,
    }
    with open(os.path.join(OUT, body_id + ".json"), "w") as f:
        json.dump(out, f, separators=(",", ":"))
    ys = verts[1::3]
    print(f"[body] {body_id}: {len(verts)//3} verts, {len(tris)//3} tris, height {(max(ys)-min(ys))/1000:.3f} m")
