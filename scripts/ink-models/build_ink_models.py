# Builds the compact meshes the illustrated Specters draw in ink: a walking
# figure (two levels of detail), an umbrella, three droids and three hover
# cars. Everything is modelled here in code; no imported assets.
#
#   blender -b --factory-startup --python scripts/ink-models/build_ink_models.py -- <out.bin>
#
# Output (little endian): b"INKM", u16 model count, then per model:
#   u8 name length, name, u16 vertex count, u16 triangle count, u8 bone count,
#   bones: f32 head xyz, f32 tail xyz, i8 parent,
#   vertices: f32 xyz, u8 bone a, u8 bone b, u8 weight of a (0..255), u8 0,
#   triangles: u16 a, b, c, u8 material, u8 0.
# Coordinates are y-up, metres, the model faces +z.
import bpy
import bmesh
import math
import struct
import sys
from mathutils import Vector, Quaternion, Matrix

OUT = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "ink_models.bin"


def to_blender(p):
    x, y, z = p
    return Vector((x, -z, y))


def from_blender(v):
    return (v.x, v.z, -v.y)


# ---------------------------------------------------------------- figure
# Rest joints (x, up, forward). The arms hang in a slight A so the hands
# clear the thighs when the skin weights are taken.
J = {
    "pelvis": (0.0, 0.9, 0.0),
    "spine": (0.0, 1.13, 0.0),
    "chest": (0.0, 1.33, 0.0),
    "neck": (0.0, 1.475, -0.005),
    "top": (0.0, 1.765, 0.012),
}
for s, k in ((1, "l"), (-1, "r")):
    J["shoulder_" + k] = (s * 0.178, 1.415, -0.01)
    J["elbow_" + k] = (s * 0.262, 1.14, -0.035)
    J["wrist_" + k] = (s * 0.312, 0.885, 0.0)
    J["hand_" + k] = (s * 0.334, 0.745, 0.012)
    J["hip_" + k] = (s * 0.092, 0.93, 0.0)
    J["knee_" + k] = (s * 0.1, 0.51, 0.012)
    J["ankle_" + k] = (s * 0.104, 0.088, -0.03)
    J["toe_" + k] = (s * 0.118, 0.022, 0.155)

# Bones: name, head joint, tail joint, parent.
FIGURE_BONES = [
    ("pelvis", "pelvis", "spine", -1),
    ("spine", "spine", "chest", 0),
    ("chest", "chest", "neck", 1),
    ("head", "neck", "top", 2),
    ("thigh_l", "hip_l", "knee_l", 0),
    ("thigh_r", "hip_r", "knee_r", 0),
    ("shin_l", "knee_l", "ankle_l", 4),
    ("shin_r", "knee_r", "ankle_r", 5),
    ("foot_l", "ankle_l", "toe_l", 6),
    ("foot_r", "ankle_r", "toe_r", 7),
    ("arm_l", "shoulder_l", "elbow_l", 2),
    ("arm_r", "shoulder_r", "elbow_r", 2),
    ("fore_l", "elbow_l", "wrist_l", 10),
    ("fore_r", "elbow_r", "wrist_r", 11),
    ("hand_l", "wrist_l", "hand_l", 12),
    ("hand_r", "wrist_r", "hand_r", 13),
]

FIELD = 0.575  # visible radius of a lone element, as a share of its radius


def metaball_figure():
    mb = bpy.data.metaballs.new("figure")
    mb.resolution = 0.012
    mb.render_resolution = 0.012
    mb.threshold = 0.6

    def ell(c, ex, ey, ez, stiff=2.0):
        e = mb.elements.new(type="ELLIPSOID")
        e.co = to_blender(c)
        e.radius = 1.0
        # Blender sizes are x, y(back), z(up)
        e.size_x, e.size_y, e.size_z = ex / FIELD, ez / FIELD, ey / FIELD
        e.stiffness = stiff
        return e

    def cap(a, b, r, stiff=2.0):
        a, b = to_blender(a), to_blender(b)
        e = mb.elements.new(type="CAPSULE")
        e.co = (a + b) / 2
        d = b - a
        e.size_x = d.length / 2
        e.radius = r / FIELD
        e.rotation = Vector((1, 0, 0)).rotation_difference(d.normalized())
        e.stiffness = stiff
        return e

    def lerp(a, b, t):
        return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))

    # Head: cranium, face plane, jaw, brow and a narrow nose.
    ell((0, 1.655, -0.012), 0.074, 0.098, 0.094)
    ell((0, 1.62, 0.03), 0.066, 0.088, 0.072)
    ell((0, 1.565, 0.036), 0.05, 0.042, 0.055, 1.6)
    ell((0, 1.605, 0.1), 0.013, 0.032, 0.024, 1.3)
    ell((0, 1.66, 0.078), 0.064, 0.016, 0.024, 1.1)
    ell((0, 1.548, 0.07), 0.03, 0.016, 0.02, 1.0)
    for s in (1, -1):
        ell((s * 0.056, 1.6, 0.06), 0.024, 0.018, 0.03, 0.9)
        e = ell((s * 0.033, 1.638, 0.104), 0.02, 0.012, 0.022, 1.2)
        e.use_negative = True
    cap((0, 1.45, -0.012), (0, 1.565, 0.004), 0.047)
    # Torso: trapezius, rib cage, pecs, waist, pelvis, glutes.
    ell((0, 1.44, -0.03), 0.16, 0.05, 0.06, 1.6)
    ell((0, 1.315, -0.008), 0.168, 0.135, 0.104)
    for s in (1, -1):
        ell((s * 0.072, 1.315, 0.045), 0.072, 0.055, 0.05, 1.4)
        ell((s * 0.072, 0.92, -0.052), 0.078, 0.075, 0.065, 1.6)
        ell((s * 0.172, 1.395, -0.008), 0.068, 0.062, 0.064, 1.8)
    ell((0, 1.16, 0.0), 0.126, 0.12, 0.086)
    ell((0, 0.985, -0.006), 0.148, 0.085, 0.092)
    # Limbs, tapered with a second element at the muscle belly.
    for k in ("l", "r"):
        sh, el, wr, ha = (J[n + "_" + k] for n in ("shoulder", "elbow", "wrist", "hand"))
        cap(sh, el, 0.042)
        ell(lerp(sh, el, 0.38), 0.05, 0.075, 0.05, 1.2)
        cap(el, wr, 0.031)
        ell(lerp(el, wr, 0.25), 0.046, 0.075, 0.046, 1.1)
        cap(wr, lerp(wr, ha, 0.75), 0.03, 1.4)
        ell(lerp(wr, ha, 0.45), 0.028, 0.06, 0.042, 1.2)
        hp, kn, an, to = (J[n + "_" + k] for n in ("hip", "knee", "ankle", "toe"))
        cap(hp, kn, 0.062)
        ell(lerp(hp, kn, 0.3), 0.09, 0.17, 0.092, 1.3)
        cap(kn, an, 0.042)
        ell(lerp(kn, an, 0.27), 0.056, 0.13, 0.064, 1.2)
        ell(lerp(an, to, 0.42), 0.046, 0.034, 0.118, 1.5)
        ell((an[0], 0.045, an[2] - 0.02), 0.035, 0.045, 0.045, 1.3)
    obj = bpy.data.objects.new("figure", mb)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def evaluated_mesh(obj):
    dg = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(dg))
    o = bpy.data.objects.new(obj.name + "_mesh", mesh)
    bpy.context.scene.collection.objects.link(o)
    return o


def apply_mods(obj, mods):
    for kind, settings in mods:
        m = obj.modifiers.new(kind.lower(), kind)
        for k, v in settings.items():
            setattr(m, k, v)
    dg = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(dg))
    obj.modifiers.clear()
    obj.data = mesh
    return obj


def segment_distance(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.dot(ab), 1e-9)))
    return (p - (a + ab * t)).length, t


def figure_model(faces_target, name, head_keep=1.0):
    meta = metaball_figure()
    obj = evaluated_mesh(meta)
    bpy.data.objects.remove(meta)
    apply_mods(obj, [
        ("REMESH", {"mode": "VOXEL", "voxel_size": 0.008}),
        ("SMOOTH", {"factor": 0.5, "iterations": 4}),
        ("TRIANGULATE", {}),
    ])
    tris = len(obj.data.polygons)
    # Keep about a third of the facets for the head: it becomes the mask.
    group = obj.vertex_groups.new(name="head")
    for v in obj.data.vertices:
        group.add([v.index], head_keep if v.co.z > 1.5 else 1.0, "REPLACE")
    apply_mods(obj, [
        ("DECIMATE", {"decimate_type": "COLLAPSE", "ratio": faces_target / tris, "use_symmetry": True,
                      "symmetry_axis": "X", "use_collapse_triangulate": True, "vertex_group": "head",
                      "vertex_group_factor": 1.0, "invert_vertex_group": False}),
    ])
    mesh = obj.data
    verts = [from_blender(v.co) for v in mesh.vertices]
    tri = [tuple(p.vertices) for p in mesh.polygons if len(p.vertices) == 3]
    bones = [(J[a], J[b], parent) for _, a, b, parent in FIGURE_BONES]
    children = {}
    for i, (_, _, parent) in enumerate(bones):
        children.setdefault(parent, []).append(i)
    weights = []
    for p in verts:
        pv = Vector(p)
        best = None
        for i, (a, b, _) in enumerate(bones):
            d, t = segment_distance(pv, Vector(a), Vector(b))
            # The head and torso are fat; prefer the limb when it is close.
            d *= {0: 1.25, 1: 1.25, 2: 1.2, 3: 1.0}.get(i, 1.0)
            if best is None or d < best[0]:
                best = (d, t, i)
        _, t, i = best
        a, b, parent = bones[i]
        length = (Vector(b) - Vector(a)).length
        reach = min(0.07, length * 0.3) / length
        weight = (i, i, 255)
        if t < reach and parent >= 0:
            w = 0.5 + 0.5 * t / reach
            weight = (i, parent, int(round(w * 255)))
        elif t > 1 - reach and len(children.get(i, [])) == 1:
            c = children[i][0]
            w = 0.5 + 0.5 * (1 - t) / reach
            weight = (i, c, int(round(w * 255)))
        weights.append(weight)
    bpy.data.objects.remove(obj)
    # Head vertices last: the renderer treats an index range as the head.
    head = [i for i, w in enumerate(weights) if w[0] == 3 and w[2] > 127]
    body = [i for i in range(len(verts)) if i not in set(head)]
    order = body + head
    remap = {old: new for new, old in enumerate(order)}
    verts = [verts[i] for i in order]
    weights = [weights[i] for i in order]
    out = []
    for f in tri:
        f = [remap[i] for i in f]
        k = f.index(min(f))
        f = f[k:] + f[:k]
        out.append((f[0], f[1], f[2], 0))
    print(f"[ink-models] {name}: {len(verts)} vertices, {len(out)} triangles, head from {len(body)}")
    return dict(name=name, verts=verts, weights=weights, faces=out, bones=bones)


# ---------------------------------------------------------- hard surface
class Kit:
    """Accumulates rigid parts. Each part is one closed bmesh solid."""

    def __init__(self, name):
        self.name = name
        self.verts, self.weights, self.faces, self.bones = [], [], [], []

    def bone(self, head, tail, parent=-1):
        self.bones.append((head, tail, parent))
        return len(self.bones) - 1

    def add(self, bm, bone, material=0, matrix=None, materials=None):
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        if matrix is not None:
            bm.transform(matrix)
        base = len(self.verts)
        bm.verts.index_update()
        for v in bm.verts:
            self.verts.append(tuple(v.co))
            self.weights.append((bone, bone, 255))
        for f in bm.faces:
            m = material if materials is None else materials(f)
            a, b, c = (v.index + base for v in f.verts)
            self.faces.append((a, b, c, m))
        bm.free()

    def model(self):
        print(f"[ink-models] {self.name}: {len(self.verts)} vertices, {len(self.faces)} triangles")
        return dict(name=self.name, verts=self.verts, weights=self.weights, faces=self.faces, bones=self.bones)


def box(size, center=(0, 0, 0), bevel=0.0, taper=(1.0, 1.0), skew=0.0):
    """A box in y-up model space, optionally chamfered, tapered (top x, top z)
    and skewed forward at the top."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        x, y, z = v.co.x, v.co.z, -v.co.y  # to y-up
        if y > 0:
            x *= taper[0]
            z = z * taper[1] + skew
        v.co = Vector((2 * x * size[0] + center[0], 2 * y * size[1] + center[1], 2 * z * size[2] + center[2]))
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, affect="EDGES", profile=0.5)
    return bm


def prism(points, depth, center=(0, 0, 0), axis="x", bevel=0.0):
    """Extrude a 2D outline. points are (u, v) in the plane normal to axis."""
    bm = bmesh.new()
    vs = []
    for u, v in points:
        if axis == "x":
            vs.append(bm.verts.new((-depth / 2, v, u)))
        else:
            vs.append(bm.verts.new((u, v, -depth / 2)))
    face = bm.faces.new(vs)
    off = Vector((depth, 0, 0)) if axis == "x" else Vector((0, 0, depth))
    ext = bmesh.ops.extrude_face_region(bm, geom=[face])
    moved = [e for e in ext["geom"] if isinstance(e, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=moved, vec=off)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, affect="EDGES", profile=0.5)
    bm.transform(Matrix.Translation(center))
    return bm


def cylinder(r1, r2, length, segments=8, center=(0, 0, 0), axis="y", bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segments, radius1=r1, radius2=r2, depth=length)
    # create_cone runs along z; orient it.
    rot = {"y": Matrix.Rotation(-math.pi / 2, 4, "X"), "x": Matrix.Rotation(math.pi / 2, 4, "Y"), "z": Matrix.Identity(4)}[axis]
    bm.transform(rot)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, affect="EDGES", profile=0.5)
    bm.transform(Matrix.Translation(center))
    return bm


def sphere(r, center=(0, 0, 0), segments=8, rings=5, scale=(1, 1, 1)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=r)
    bm.transform(Matrix.Diagonal((scale[0], scale[2], scale[1], 1)))
    bm.transform(Matrix.Rotation(-math.pi / 2, 4, "X"))
    bm.transform(Matrix.Translation(center))
    return bm


def facing(f, axis, sign=1, limit=0.7):
    n = f.normal
    return n[axis] * sign > limit


DARK, GLASS, LAMP, ACCENT = 1, 2, 3, 4


def umbrella():
    """A twelve-rib canopy on a shaft. The grip is the origin; +y up."""
    k = Kit("umbrella")
    shaft = k.bone((0, 0, 0), (0, 0.9, 0))
    ribs = 10
    bm = bmesh.new()
    apex = bm.verts.new((0, 0.93, 0))
    ring = []
    mid = []
    for i in range(ribs):
        a = math.tau * i / ribs
        ring.append(bm.verts.new((0.56 * math.sin(a), 0.64, 0.56 * math.cos(a))))
        b = math.tau * (i + 0.5) / ribs
        mid.append(bm.verts.new((0.43 * math.sin(b), 0.73, 0.43 * math.cos(b))))
    for i in range(ribs):
        j = (i + 1) % ribs
        bm.faces.new((apex, ring[i], mid[i]))
        bm.faces.new((apex, mid[i], ring[j]))
        bm.faces.new((ring[i], ring[j], mid[i]))
    # Close the underside so the panels have a lining when seen from below.
    under = bm.verts.new((0, 0.8, 0))
    for i in range(ribs):
        j = (i + 1) % ribs
        bm.faces.new((under, ring[j], ring[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    k.add(bm, shaft, 0)
    k.add(cylinder(0.008, 0.008, 0.9, 5, (0, 0.47, 0)), shaft, DARK)
    k.add(box((0.012, 0.06, 0.012), (0, 0.0, 0.03), 0, skew=-0.02), shaft, DARK)
    k.add(cylinder(0.0, 0.01, 0.06, 5, (0, 0.96, 0)), shaft, DARK)
    return k.model()


# ----------------------------------------------------------------- droids
def warden():
    """A two-metre sentry on reverse-jointed legs. Armour plates over a
    narrow waist; a single visor slit."""
    k = Kit("warden")
    body = k.bone((0, 1.05, 0), (0, 1.9, 0))
    hips = {}
    for s, n in ((1, "l"), (-1, "r")):
        hip = (s * 0.17, 1.02, 0.0)
        knee = (s * 0.2, 0.6, 0.2)
        ankle = (s * 0.2, 0.2, -0.14)
        toe = (s * 0.2, 0.0, 0.16)
        th = k.bone(hip, knee, body)
        sh = k.bone(knee, ankle, th)
        ft = k.bone(ankle, toe, sh)
        hips[n] = (th, sh, ft)
        # Thigh: a tapered armour plate with a piston behind it.
        v = Vector(knee) - Vector(hip)
        rot = Vector((0, -1, 0)).rotation_difference(v.normalized()).to_matrix().to_4x4()
        k.add(box((0.075, v.length / 2 + 0.04, 0.085), (0, -v.length / 2, 0), 0.02, taper=(1.25, 1.2)),
              th, 0, Matrix.Translation(hip) @ rot)
        k.add(cylinder(0.065, 0.065, 0.12, 8, (0, 0, 0), "x"), th, DARK, Matrix.Translation(hip))
        v = Vector(ankle) - Vector(knee)
        rot = Vector((0, -1, 0)).rotation_difference(v.normalized()).to_matrix().to_4x4()
        k.add(box((0.05, v.length / 2 + 0.03, 0.06), (0, -v.length / 2, 0), 0.015, taper=(1.3, 1.3)),
              sh, 0, Matrix.Translation(knee) @ rot)
        k.add(cylinder(0.055, 0.055, 0.13, 8, (0, 0, 0), "x"), sh, DARK, Matrix.Translation(knee))
        k.add(cylinder(0.012, 0.012, v.length * 0.8, 5, (0, -v.length * 0.45, -0.06)), sh, ACCENT,
              Matrix.Translation(knee) @ rot)
        # Foot: a splayed three-toe wedge.
        k.add(prism([(-0.16, 0.0), (0.2, 0.0), (0.24, 0.035), (0.02, 0.1), (-0.08, 0.24), (-0.14, 0.2)], 0.11,
                    (ankle[0], 0.0, ankle[2] + 0.1), bevel=0.012), ft, DARK)
    # Pelvis block, waist spine and the armoured chest.
    k.add(box((0.2, 0.07, 0.12), (0, 1.03, 0), 0.025, taper=(0.85, 1)), body, DARK)
    k.add(cylinder(0.06, 0.075, 0.2, 8, (0, 1.17, 0)), body, DARK)
    k.add(box((0.26, 0.2, 0.17), (0, 1.44, 0.01), 0.04, taper=(1.12, 0.92), skew=0.03), body, 0)
    k.add(box((0.2, 0.12, 0.02), (0, 1.44, 0.185), 0.015, taper=(0.8, 1)), body, ACCENT)
    for i in range(3):
        k.add(box((0.03, 0.008, 0.008), (-0.08 + i * 0.08, 1.33, 0.2), 0.0), body, LAMP)
    for s in (1, -1):
        # Shoulder pods and a folded arm.
        k.add(box((0.09, 0.08, 0.11), (s * 0.33, 1.56, 0.0), 0.03, taper=(0.8, 0.85)), body, 0)
        k.add(box((0.04, 0.2, 0.05), (s * 0.35, 1.28, 0.04), 0.012, taper=(1.2, 1.2)), body, DARK)
        k.add(box((0.045, 0.16, 0.06), (s * 0.35, 1.02, 0.1), 0.012, skew=0.05), body, 0)
        k.add(box((0.02, 0.02, 0.02), (s * 0.35, 1.18, 0.07), 0), body, LAMP)
    # Head: a flattened wedge with a light slit, two antenna stubs.
    k.add(box((0.15, 0.075, 0.12), (0, 1.75, 0.03), 0.03, taper=(0.85, 0.8), skew=0.02), body, 0)
    k.add(box((0.12, 0.012, 0.01), (0, 1.76, 0.155), 0), body, LAMP)
    k.add(cylinder(0.006, 0.006, 0.22, 4, (0.1, 1.9, -0.05)), body, DARK)
    k.add(cylinder(0.05, 0.06, 0.06, 8, (0, 1.65, 0)), body, DARK)
    return k.model()


def lantern():
    """A hovering inspection lamp: faceted lens body inside a slow ring,
    with a hanging sensor and two fins."""
    k = Kit("lantern")
    body = k.bone((0, 1.6, 0), (0, 2.0, 0))
    ring = k.bone((0, 1.6, 0), (0, 1.7, 0), body)
    k.add(sphere(0.2, (0, 1.6, 0), 8, 5, (1, 0.8, 1)), body, 0)
    k.add(cylinder(0.11, 0.11, 0.06, 8, (0, 1.6, 0.17), "z"), body, GLASS)
    k.add(cylinder(0.07, 0.07, 0.03, 8, (0, 1.6, 0.21), "z"), body, LAMP)
    tilt = Matrix.Translation((0, 1.6, 0)) @ Matrix.Rotation(0.35, 4, "X")
    for i in range(14):
        a = math.tau * i / 14
        seg = Matrix.Rotation(a, 4, "Y") @ Matrix.Translation((0, 0, 0.34))
        k.add(box((0.078, 0.016, 0.02), (0, 0, 0), 0.0), ring, ACCENT if i % 7 else LAMP, tilt @ seg)
    for s in (1, -1):
        k.add(prism([(-0.15, 0), (0.12, 0), (0.05, 0.22), (-0.06, 0.2)], 0.025, (s * 0.12, 1.66, 0), "x"), body, DARK,
              Matrix.Translation((s * 0.06, 0, 0)))
    k.add(cylinder(0.01, 0.01, 0.35, 4, (0, 1.25, 0)), body, DARK)
    k.add(sphere(0.045, (0, 1.06, 0), 6, 4), body, LAMP)
    return k.model()


def mule():
    """A four-legged cargo walker: long chassis, sensor head on a neck,
    crates strapped on the back."""
    k = Kit("mule")
    body = k.bone((0, 0.95, -0.4), (0, 0.95, 0.4))
    k.add(box((0.24, 0.13, 0.5), (0, 0.95, 0), 0.04, taper=(0.9, 0.95)), body, 0)
    k.add(box((0.2, 0.1, 0.18), (0, 1.15, -0.18), 0.02), body, ACCENT)
    k.add(box((0.18, 0.08, 0.14), (0, 1.15, 0.17), 0.02), body, DARK)
    k.add(box((0.03, 0.14, 0.03), (0, 1.12, 0.48), 0.008, skew=0.08), body, DARK)
    k.add(box((0.11, 0.07, 0.11), (0, 1.3, 0.6), 0.025, taper=(0.8, 0.8)), body, 0)
    k.add(box((0.08, 0.012, 0.01), (0, 1.31, 0.712), 0), body, LAMP)
    for s in (1, -1):
        k.add(box((0.006, 0.012, 0.36), (s * 0.243, 0.97, 0.0), 0.0), body, LAMP)
    for s in (1, -1):
        for front in (1, -1):
            hip = (s * 0.28, 0.95, front * 0.36)
            knee = (s * 0.34, 0.55, front * 0.36 + front * 0.12)
            foot = (s * 0.34, 0.03, front * 0.36 + front * 0.02)
            up = k.bone(hip, knee, body)
            low = k.bone(knee, foot, up)
            for a, b, bone, r in ((hip, knee, up, 0.06), (knee, foot, low, 0.045)):
                v = Vector(b) - Vector(a)
                rot = Vector((0, -1, 0)).rotation_difference(v.normalized()).to_matrix().to_4x4()
                k.add(box((r, v.length / 2 + 0.03, r * 1.2), (0, -v.length / 2, 0), 0.012, taper=(0.75, 0.8)),
                      bone, 0 if bone == up else DARK, Matrix.Translation(a) @ rot)
            k.add(cylinder(0.065, 0.065, 0.1, 8, (0, 0, 0), "x"), up, DARK, Matrix.Translation(hip))
            k.add(cylinder(0.05, 0.05, 0.09, 8, (0, 0, 0), "x"), low, ACCENT, Matrix.Translation(knee))
            k.add(box((0.06, 0.025, 0.08), (foot[0], 0.025, foot[2]), 0.01), low, DARK)
    return k.model()


# ------------------------------------------------------------------- cars
def side_profile(points, width, center=(0, 0, 0), bevel=0.0):
    """A car body as a side outline (z forward, y up) extruded across x."""
    return prism(points, width, center, "x", bevel)


def kestrel():
    """A low two-seat coupe: wedge nose, a long glass canopy, thruster pods
    under the rear quarters."""
    k = Kit("kestrel")
    b = k.bone((0, 0.5, -2.2), (0, 0.5, 2.2))
    k.add(side_profile([(2.25, 0.32), (1.4, 0.6), (-1.7, 0.72), (-2.2, 0.62), (-2.25, 0.3), (-1.6, 0.16), (1.7, 0.18)],
                       1.72, bevel=0.06), b, 0)
    k.add(side_profile([(1.1, 0.6), (0.05, 1.08), (-1.05, 1.06), (-1.6, 0.72)], 1.18, (0, 0.0, 0), bevel=0.05),
          b, GLASS)
    k.add(box((0.6, 0.02, 0.9), (0, 1.07, -0.5), 0.01), b, DARK)
    for s in (1, -1):
        k.add(cylinder(0.22, 0.16, 1.5, 8, (s * 0.95, 0.3, -0.75), "z", 0.02), b, DARK)
        k.add(cylinder(0.15, 0.15, 0.05, 8, (s * 0.95, 0.3, -1.52), "z"), b, LAMP)
        k.add(box((0.24, 0.03, 0.03), (s * 0.5, 0.36, 2.07), 0.0), b, LAMP)
        k.add(box((0.3, 0.03, 0.03), (s * 0.55, 0.62, -2.21), 0.0), b, LAMP)
        k.add(prism([(-1.0, 0), (0.1, 0), (-0.4, 0.42), (-1.0, 0.45)], 0.04, (s * 0.88, 0.62, -1.2), "x"), b, ACCENT)
    k.add(box((0.08, 0.012, 1.2), (0, 0.155, 0.1), 0.0), b, LAMP)
    for s in (1, -1):
        k.add(box((0.008, 0.014, 1.35), (s * 0.868, 0.48, -0.1), 0.0), b, LAMP)
    return k.model()


def barge():
    """A tall hover cab: blunt nose, wraparound windscreen, a roof fin and
    four ducted lift fans."""
    k = Kit("barge")
    b = k.bone((0, 0.8, -2.4), (0, 0.8, 2.4))
    k.add(side_profile([(2.3, 0.35), (2.2, 0.95), (1.25, 1.75), (-2.3, 1.8), (-2.4, 0.35), (-2.0, 0.15), (2.0, 0.15)],
                       2.0, bevel=0.08), b, 0)
    k.add(side_profile([(2.16, 1.0), (1.3, 1.68), (0.4, 1.7), (0.4, 1.02)], 2.04, bevel=0.03), b, GLASS)
    for z in (-1.5, -0.55):
        k.add(box((1.01, 0.22, 0.32), (0, 1.3, z), 0.0), b, GLASS)
    k.add(prism([(-2.2, 0), (-0.6, 0), (-1.3, 0.45), (-2.25, 0.5)], 0.06, (0, 1.8, 0), "x"), b, ACCENT)
    k.add(box((1.04, 0.07, 2.3), (0, 0.55, 0), 0.0), b, ACCENT)
    k.add(box((1.05, 0.014, 2.0), (0, 0.66, 0), 0.0), b, LAMP)
    for s in (1, -1):
        for z in (1.5, -1.5):
            k.add(cylinder(0.42, 0.42, 0.18, 10, (s * 1.05, 0.2, z), "y", 0.03), b, DARK)
            k.add(cylinder(0.32, 0.32, 0.02, 10, (s * 1.05, 0.1, z), "y"), b, LAMP)
        k.add(box((0.25, 0.08, 0.03), (s * 0.7, 0.62, 2.31), 0.0), b, LAMP)
        k.add(box((0.2, 0.25, 0.03), (s * 0.85, 1.0, -2.41), 0.0), b, LAMP)
    return k.model()


def dart():
    """A single-seat hover bike: a long faired spine, split nose, rider
    canopy and a rear ring thruster."""
    k = Kit("dart")
    b = k.bone((0, 0.6, -1.4), (0, 0.6, 1.4))
    k.add(side_profile([(1.5, 0.45), (0.9, 0.78), (-0.4, 0.82), (-1.3, 0.95), (-1.45, 0.55), (-0.9, 0.3), (1.2, 0.3)],
                       0.62, bevel=0.05), b, 0)
    k.add(side_profile([(0.85, 0.76), (0.25, 1.15), (-0.25, 1.1), (-0.15, 0.8)], 0.5, bevel=0.03), b, GLASS)
    for s in (1, -1):
        k.add(prism([(1.75, 0.4), (0.6, 0.62), (0.2, 0.45), (0.9, 0.3)], 0.12, (s * 0.36, 0, 0), "x", 0.02), b, ACCENT)
        k.add(box((0.05, 0.03, 0.03), (s * 0.38, 0.46, 1.7), 0.0), b, LAMP)
    k.add(cylinder(0.38, 0.38, 0.14, 12, (0, 0.72, -1.45), "z", 0.02), b, DARK)
    k.add(cylinder(0.27, 0.27, 0.02, 12, (0, 0.72, -1.53), "z"), b, LAMP)
    k.add(box((0.05, 0.015, 1.1), (0, 0.29, 0), 0.0), b, LAMP)
    for s in (1, -1):
        k.add(box((0.006, 0.012, 0.8), (s * 0.316, 0.56, 0.1), 0.0), b, LAMP)
    return k.model()


def write(models, path):
    data = bytearray(b"INKM")
    data += struct.pack("<H", len(models))
    for m in models:
        name = m["name"].encode()
        data += struct.pack("<B", len(name)) + name
        data += struct.pack("<HHB", len(m["verts"]), len(m["faces"]), len(m["bones"]))
        for head, tail, parent in m["bones"]:
            data += struct.pack("<6fb", *head, *tail, parent)
        for p, (a, b, w) in zip(m["verts"], m["weights"]):
            data += struct.pack("<3fBBBB", *p, a, b, w, 0)
        for a, b, c, mat in m["faces"]:
            data += struct.pack("<HHHBB", a, b, c, mat, 0)
    with open(path, "wb") as f:
        f.write(data)
    print(f"[ink-models] wrote {path}: {len(data)} bytes")


bpy.ops.wm.read_factory_settings(use_empty=True)
models = [
    figure_model(1800, "figure", 0.8),
    figure_model(440, "walker"),
    umbrella(),
    warden(),
    lantern(),
    mule(),
    kestrel(),
    barge(),
    dart(),
]
write(models, OUT)
