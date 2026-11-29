"""Headless 3D explainer renderer: one modelled world, one flying camera, per-beat object states.

  Blender -b -P scripts/blender/build.py -- spec.json out.mp4 [--preview] [--still SECONDS] [--frames A-B] [--no-encode]

Frames go to <out>.frames/ as JPEG and are skipped when they already exist, so a long render can be split into several
calls (--frames) and resumed; the mp4 is encoded with ffmpeg at the end. --still writes one PNG at that second (<out>.png).
The spec format (parts, materials, actions) is documented in docs/BLENDER.md and validated by src/blender/spec.ts.
"""
import bpy, bmesh, json, math, os, random, subprocess, sys
from mathutils import Vector, Matrix, Euler

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if len(argv) < 2:
    sys.exit('usage: Blender -b -P build.py -- spec.json out.mp4 [--preview] [--still S] [--frames A-B] [--no-encode]')
SPEC_PATH, OUT = argv[0], os.path.abspath(argv[1])
PREVIEW = '--preview' in argv
STILL = [float(x) for x in argv[argv.index('--still') + 1].split(',')] if '--still' in argv else None
FRAMES = argv[argv.index('--frames') + 1] if '--frames' in argv else None
spec = json.load(open(SPEC_PATH))
FPS = spec.get('fps', 24)
W, H = spec.get('size', [1080, 1920])
rnd = random.Random(spec.get('seed', 7))

# ---------------------------------------------------------------- scene reset
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'BLENDER_EEVEE'
scene.render.fps = FPS
scene.render.resolution_x, scene.render.resolution_y = W, H
scene.render.resolution_percentage = 50 if PREVIEW else 100
ee = scene.eevee
ee.taa_render_samples = 8 if PREVIEW else spec.get('samples', 16)  # 16: 1.9 s/frame on an M1 Pro, clean enough with motion blur; 32 doubles it
for k, v in {'use_raytracing': True, 'ray_tracing_method': 'SCREEN', 'use_shadows': True, 'shadow_ray_count': 2, 'shadow_step_count': 8,
             'use_fast_gi': True, 'fast_gi_method': 'GLOBAL_ILLUMINATION', 'motion_blur_steps': 1, 'motion_blur_max': 96, 'volumetric_samples': 32}.items():
    try: setattr(ee, k, v)
    except Exception as e: print('eevee setting skipped', k, e)
try: ee.ray_tracing_options.resolution_scale = '2'
except Exception: pass
scene.render.use_motion_blur = spec.get('motion_blur', True)
scene.render.motion_blur_shutter = spec.get('shutter', 0.5)
for k, v in (('view_transform', 'AgX'), ('look', spec.get('world', {}).get('look', 'AgX - Medium High Contrast'))):
    try: setattr(scene.view_settings, k, v)
    except Exception as e: print('color setting skipped', k, e)
scene.view_settings.exposure = spec.get('world', {}).get('exposure', 0.0)
scene.render.film_transparent = False

def sec(t): return round(t * FPS) + 1  # frame 1 = second 0

# ---------------------------------------------------------------- materials
def principled(name, color=(0.8, 0.8, 0.8), metallic=0.0, rough=0.5, **kw):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes['Principled BSDF']
    def put(sock, val):
        if sock in b.inputs: b.inputs[sock].default_value = val
    put('Base Color', (*color, 1)); put('Metallic', metallic); put('Roughness', rough)
    for k, v in kw.items(): put(k.replace('_', ' '), v)
    m['bsdf'] = b.name
    return m, nt, b

def tex_coord(nt, scale=1.0):
    tc = nt.nodes.new('ShaderNodeTexCoord'); mp = nt.nodes.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (scale, scale, scale)
    nt.links.new(tc.outputs['Object'], mp.inputs['Vector']); return mp.outputs['Vector']

def noise_mix(nt, b, c1, c2, scale, detail=6, rough_range=None, bump=0.0, voronoi=False):
    v = tex_coord(nt, scale)
    n = nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Detail'].default_value = detail
    nt.links.new(v, n.inputs['Vector'])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position, ramp.color_ramp.elements[1].position = 0.35, 0.7
    ramp.color_ramp.elements[0].color, ramp.color_ramp.elements[1].color = (*c1, 1), (*c2, 1)
    nt.links.new(n.outputs['Fac'], ramp.inputs['Fac']); nt.links.new(ramp.outputs['Color'], b.inputs['Base Color'])
    if rough_range:
        mr = nt.nodes.new('ShaderNodeMapRange'); mr.inputs['To Min'].default_value, mr.inputs['To Max'].default_value = rough_range
        nt.links.new(n.outputs['Fac'], mr.inputs['Value']); nt.links.new(mr.outputs['Result'], b.inputs['Roughness'])
    if bump:
        src = n.outputs['Fac']
        if voronoi:
            vo = nt.nodes.new('ShaderNodeTexVoronoi'); vo.inputs['Scale'].default_value = 1.0
            nt.links.new(v, vo.inputs['Vector']); src = vo.outputs['Distance']
        bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = bump
        nt.links.new(src, bp.inputs['Height']); nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])

def ms(socks, name, t='RGBA'):
    """A Mix node socket of one data type (the node carries float, vector and colour sockets under the same names)."""
    return next(s for s in socks if s.name == name and s.type == t)

def stripes(nt, b, c_panel, c_glass, bands):
    """Facade: horizontal bands of white panel and dark glass along object Z (generated coords 0..1)."""
    tc = nt.nodes.new('ShaderNodeTexCoord'); sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(tc.outputs['Generated'], sep.inputs['Vector'])
    mul = nt.nodes.new('ShaderNodeMath'); mul.operation = 'MULTIPLY'; mul.inputs[1].default_value = bands
    nt.links.new(sep.outputs['Z'], mul.inputs[0])
    fr = nt.nodes.new('ShaderNodeMath'); fr.operation = 'FRACT'; nt.links.new(mul.outputs[0], fr.inputs[0])
    st = nt.nodes.new('ShaderNodeMath'); st.operation = 'GREATER_THAN'; st.inputs[1].default_value = 0.45
    nt.links.new(fr.outputs[0], st.inputs[0])
    mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'
    ms(mix.inputs, 'A').default_value, ms(mix.inputs, 'B').default_value = (*c_panel, 1), (*c_glass, 1)
    nt.links.new(st.outputs[0], mix.inputs['Factor']); nt.links.new(ms(mix.outputs, 'Result'), b.inputs['Base Color'])
    rm = nt.nodes.new('ShaderNodeMapRange'); rm.inputs['To Min'].default_value, rm.inputs['To Max'].default_value = 0.45, 0.04
    nt.links.new(st.outputs[0], rm.inputs['Value']); nt.links.new(rm.outputs['Result'], b.inputs['Roughness'])

def rock(nt, b, c):
    """Rock face: large colour patches, dark crack lines (voronoi edges) and faceted bump. Scale in metres."""
    L = nt.links.new; N = nt.nodes.new; v = tex_coord(nt, 1.0)
    n = N('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = 0.06; n.inputs['Detail'].default_value = 8; L(v, n.inputs['Vector'])
    ramp = N('ShaderNodeValToRGB'); e0, e1 = ramp.color_ramp.elements; e0.position, e1.position = 0.3, 0.72
    e0.color, e1.color = (0.24, 0.2, 0.18, 1), (*(c or (0.56, 0.47, 0.42)), 1); L(n.outputs['Fac'], ramp.inputs['Fac'])
    dn = N('ShaderNodeTexNoise'); dn.inputs['Scale'].default_value = 0.08; L(v, dn.inputs['Vector'])  # warp so cracks do not read as cobblestones
    wv = N('ShaderNodeMix'); wv.data_type = 'VECTOR'; wv.inputs['Factor'].default_value = 0.35; L(v, ms(wv.inputs, 'A', 'VECTOR')); L(dn.outputs['Color'], ms(wv.inputs, 'B', 'VECTOR'))
    vo = N('ShaderNodeTexVoronoi'); vo.feature = 'DISTANCE_TO_EDGE'; vo.inputs['Scale'].default_value = 0.07; vo.inputs['Randomness'].default_value = 1.0; L(ms(wv.outputs, 'Result', 'VECTOR'), vo.inputs['Vector'])
    cr = N('ShaderNodeMapRange'); cr.inputs['From Max'].default_value = 0.012; cr.inputs['To Min'].default_value = 0.5; L(vo.outputs['Distance'], cr.inputs['Value'])
    mul = N('ShaderNodeMix'); mul.data_type = 'RGBA'; mul.blend_type = 'MULTIPLY'; mul.inputs['Factor'].default_value = 1.0
    L(ramp.outputs['Color'], ms(mul.inputs, 'A')); L(cr.outputs['Result'], ms(mul.inputs, 'B')); L(ms(mul.outputs, 'Result'), b.inputs['Base Color'])
    f1 = N('ShaderNodeTexVoronoi'); f1.inputs['Scale'].default_value = 0.35; L(v, f1.inputs['Vector'])
    bp = N('ShaderNodeBump'); bp.inputs['Strength'].default_value = 0.7; bp.inputs['Distance'].default_value = 0.6
    L(f1.outputs['Distance'], bp.inputs['Height']); L(bp.outputs['Normal'], b.inputs['Normal'])

def make_material(kind, color=None):
    c = tuple(color) if color else None
    if kind == 'aluminium': m, nt, b = principled(kind, c or (0.8, 0.81, 0.82), 1.0, 0.34); noise_mix(nt, b, c or (0.76, 0.77, 0.78), c or (0.84, 0.85, 0.86), 30, 3, (0.28, 0.42))
    elif kind == 'steel': m, nt, b = principled(kind, c or (0.6, 0.61, 0.62), 1.0, 0.3); noise_mix(nt, b, c or (0.55, 0.56, 0.57), c or (0.66, 0.66, 0.67), 40, 4, (0.25, 0.4))
    elif kind == 'chrome': m, nt, b = principled(kind, c or (0.94, 0.94, 0.95), 1.0, 0.06)
    elif kind == 'dark_metal': m, nt, b = principled(kind, c or (0.16, 0.16, 0.17), 1.0, 0.38)
    elif kind == 'brass': m, nt, b = principled(kind, c or (0.85, 0.65, 0.3), 1.0, 0.25)
    elif kind == 'copper': m, nt, b = principled(kind, c or (0.95, 0.55, 0.38), 1.0, 0.22)
    elif kind == 'paint_white': m, nt, b = principled(kind, c or (0.86, 0.87, 0.89), 0.0, 0.32, Coat_Weight=0.4)
    elif kind == 'paint_blue': m, nt, b = principled(kind, c or (0.03, 0.12, 0.45), 0.0, 0.3, Coat_Weight=0.4)
    elif kind == 'primer': m, nt, b = principled(kind, c or (0.30, 0.38, 0.22), 0.0, 0.55)
    elif kind == 'section': m, nt, b = principled(kind, c or (0.72, 0.67, 0.58), 0.0, 0.55)
    elif kind == 'plastic_yellow': m, nt, b = principled(kind, c or (0.92, 0.6, 0.04), 0.0, 0.35)
    elif kind == 'rubber': m, nt, b = principled(kind, c or (0.03, 0.03, 0.03), 0.0, 0.8)
    elif kind == 'rock': m, nt, b = principled(kind, c or (0.4, 0.36, 0.33), 0.0, 0.85); rock(nt, b, c)
    elif kind == 'concrete': m, nt, b = principled(kind, c or (0.58, 0.55, 0.52), 0.0, 0.9); noise_mix(nt, b, (0.48, 0.46, 0.44), c or (0.64, 0.62, 0.58), 2.0, 6, (0.8, 0.95), 0.1)
    elif kind == 'dirt': m, nt, b = principled(kind, c or (0.35, 0.27, 0.2), 0.0, 0.95); noise_mix(nt, b, (0.25, 0.19, 0.14), c or (0.45, 0.36, 0.27), 1.5, 6, None, 0.3)
    elif kind == 'wood': m, nt, b = principled(kind, c or (0.45, 0.28, 0.14), 0.0, 0.55); noise_mix(nt, b, (0.36, 0.2, 0.09), c or (0.6, 0.4, 0.22), 8, 10, (0.45, 0.65), 0.05)
    elif kind == 'grass': m, nt, b = principled(kind, c or (0.12, 0.24, 0.05), 0.0, 0.95); noise_mix(nt, b, (0.09, 0.16, 0.04), c or (0.24, 0.3, 0.1), 0.6, 8, None, 0.6)
    elif kind == 'glass': m, nt, b = principled(kind, c or (0.9, 0.95, 1.0), 0.0, 0.02, Transmission_Weight=1.0, IOR=1.45)
    elif kind == 'dark_glass': m, nt, b = principled(kind, c or (0.02, 0.04, 0.06), 0.0, 0.04)
    elif kind == 'water': m, nt, b = principled(kind, c or (0.02, 0.1, 0.16), 0.0, 0.04)
    elif kind == 'hot': m, nt, b = principled(kind, (0.2, 0.08, 0.03), 0.0, 0.4, Emission_Color=(*(c or (1.0, 0.32, 0.04)), 1), Emission_Strength=25.0)
    elif kind == 'lamp': m, nt, b = principled(kind, (1, 1, 1), 0.0, 0.4, Emission_Color=(*(c or (1.0, 0.92, 0.8)), 1), Emission_Strength=20.0)
    elif kind == 'crack': m, nt, b = principled(kind, c or (0.01, 0.01, 0.01), 0.0, 1.0)
    elif kind == 'facade': m, nt, b = principled(kind, (0.9, 0.9, 0.9), 0.0, 0.4); stripes(nt, b, c or (0.88, 0.88, 0.86), (0.02, 0.035, 0.05), 6)
    elif kind == 'cloud_sea':
        m, nt, b = principled(kind, (1, 1, 1), 0.0, 0.9)
        v = tex_coord(nt, spec.get('world', {}).get('cloud_scale', 0.004)); n = nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Detail'].default_value = 12; n.inputs['Roughness'].default_value = 0.6
        nt.links.new(v, n.inputs['Vector'])
        ramp = nt.nodes.new('ShaderNodeValToRGB'); e0, e1 = ramp.color_ramp.elements
        e0.position, e1.position = 0.5, 0.62; e0.color, e1.color = (0.02, 0.09, 0.22, 1), (0.95, 0.96, 0.98, 1)
        nt.links.new(n.outputs['Fac'], ramp.inputs['Fac']); nt.links.new(ramp.outputs['Color'], b.inputs['Base Color'])
    else:
        m, nt, b = principled(kind, c or (0.7, 0.7, 0.7), 0.0, 0.5)
    return m

MATS = {}; CUTTER = [None]  # CUTTER[0]: the section object while a "cut" object is being built
def mat(kind, color=None, unique=False):
    key = (kind, tuple(color) if color else None, CUTTER[0] is not None)
    if unique or key not in MATS:
        m = make_material(kind, color)
        if CUTTER[0] is not None: section_shader(m, CUTTER[0])
        if unique: return m
        MATS[key] = m
    return MATS[key]

def section_shader(m, cutter):
    """Cross-section in the shader, not a boolean (8 s/frame): everything in front of the cutter's plane (its local y < 0) is
    transparent, and the back faces seen through the opening are shaded as one flat cap facing -Y, so the part reads as solid."""
    nt = m.node_tree; L = nt.links.new; N = nt.nodes.new; b = nt.nodes[m['bsdf']]; out = nt.nodes['Material Output']
    tc = N('ShaderNodeTexCoord'); tc.object = cutter; sp = N('ShaderNodeSeparateXYZ'); L(tc.outputs['Object'], sp.inputs['Vector'])
    keep = N('ShaderNodeMath'); keep.operation = 'GREATER_THAN'; keep.inputs[1].default_value = 0.0; L(sp.outputs['Y'], keep.inputs[0])
    cap = N('ShaderNodeBsdfDiffuse'); cap.inputs['Normal'].default_value = (0, -1, 0)
    if b.inputs['Base Color'].links: L(b.inputs['Base Color'].links[0].from_socket, cap.inputs['Color'])
    else: cap.inputs['Color'].default_value = b.inputs['Base Color'].default_value
    geo = N('ShaderNodeNewGeometry'); face = N('ShaderNodeMixShader'); L(geo.outputs['Backfacing'], face.inputs['Fac'])
    L(b.outputs['BSDF'], face.inputs[1]); L(cap.outputs['BSDF'], face.inputs[2])
    tr = N('ShaderNodeBsdfTransparent'); clip = N('ShaderNodeMixShader'); L(keep.outputs[0], clip.inputs['Fac'])
    L(tr.outputs['BSDF'], clip.inputs[1]); L(face.outputs['Shader'], clip.inputs[2]); L(clip.outputs['Shader'], out.inputs['Surface'])
    m.use_backface_culling = False
    for k, v in (('surface_render_method', 'DITHERED'), ('use_transparent_shadow', True)):
        try: setattr(m, k, v)
        except Exception: pass

# ---------------------------------------------------------------- mesh building (bmesh, one mesh per spec object)
class MB:
    def __init__(self): self.bm = bmesh.new(); self.mats = []
    def slot(self, m):
        if m not in self.mats: self.mats.append(m)
        return self.mats.index(m)
    def _tag(self, before, m, smooth):
        i = self.slot(m)
        new = [f for f in self.bm.faces if f not in before]
        for f in new:
            f.material_index = i
            f.smooth = smooth and len(f.verts) <= 4
        if smooth:  # caps stay flat: their rim edges are marked sharp
            for f in new:
                if len(f.verts) > 4:
                    for e in f.edges: e.smooth = False
        return new
    def cyl(self, m, r1, depth, mtx=Matrix(), r2=None, segs=48, smooth=True, caps=True):
        before = set(self.bm.faces)
        bmesh.ops.create_cone(self.bm, cap_ends=caps, cap_tris=False, segments=segs, radius1=r1, radius2=r1 if r2 is None else r2, depth=depth, matrix=mtx)
        return self._tag(before, m, smooth)
    def box(self, m, size, mtx=Matrix()):
        before = set(self.bm.faces)
        bmesh.ops.create_cube(self.bm, size=1.0, matrix=mtx @ Matrix.Diagonal((*size, 1)))
        return self._tag(before, m, False)
    def sphere(self, m, r, mtx=Matrix(), segs=48):
        before = set(self.bm.faces)
        bmesh.ops.create_uvsphere(self.bm, u_segments=segs, v_segments=segs // 2, radius=r, matrix=mtx)
        return self._tag(before, m, True)
    def ico(self, m, r, subdiv, mtx=Matrix()):
        before = set(self.bm.faces)
        bmesh.ops.create_icosphere(self.bm, subdivisions=subdiv, radius=r, matrix=mtx)
        return self._tag(before, m, True)
    def torus(self, m, R, r, mtx=Matrix(), segs=64, rsegs=16):
        pts = [(R * math.cos(2 * math.pi * i / segs), R * math.sin(2 * math.pi * i / segs), 0) for i in range(segs)]
        return self.sweep(m, pts, r, mtx, rsegs, closed=True)
    def sweep(self, m, pts, r, mtx=Matrix(), rsegs=12, closed=False):
        """Tube of radius r along a polyline (springs, rings, wires)."""
        before = set(self.bm.faces); rings = []; n = len(pts)
        for i, p in enumerate(pts):
            p = Vector(p); a = Vector(pts[(i - 1) % n] if (closed or i > 0) else pts[i]); c = Vector(pts[(i + 1) % n] if (closed or i < n - 1) else pts[i])
            t = (c - a).normalized(); u = t.cross(Vector((0, 0, 1)))
            if u.length < 1e-4: u = t.cross(Vector((0, 1, 0)))
            u.normalize(); v = t.cross(u)
            rings.append([self.bm.verts.new(mtx @ (p + r * (math.cos(2 * math.pi * k / rsegs) * u + math.sin(2 * math.pi * k / rsegs) * v))) for k in range(rsegs)])
        for i in range(n if closed else n - 1):
            A, B = rings[i], rings[(i + 1) % n]
            for k in range(rsegs): self.bm.faces.new((A[k], A[(k + 1) % rsegs], B[(k + 1) % rsegs], B[k]))
        if not closed:
            self.bm.faces.new(list(reversed(rings[0]))); self.bm.faces.new(rings[-1])
        return self._tag(before, m, True)
    def pipe(self, m, R, r, L, mtx=Matrix(), segs=64):
        """Closed hollow cylinder along Z (a solid, so section booleans can cut it)."""
        before = set(self.bm.faces); V = self.bm.verts.new
        ring = lambda rad, z: [V(mtx @ Vector((rad * math.cos(2 * math.pi * k / segs), rad * math.sin(2 * math.pi * k / segs), z))) for k in range(segs)]
        o0, o1, i0, i1 = ring(R, -L / 2), ring(R, L / 2), ring(r, -L / 2), ring(r, L / 2)
        for k in range(segs):
            n = (k + 1) % segs
            for f in ((o0[k], o0[n], o1[n], o1[k]), (i0[n], i0[k], i1[k], i1[n]), (o1[k], o1[n], i1[n], i1[k]), (o0[n], o0[k], i0[k], i0[n])): self.bm.faces.new(f)
        new = self._tag(before, m, True)
        for f in new:  # end rings flat
            if abs((f.calc_center_median() - mtx @ Vector((0, 0, 0))).dot((mtx.to_3x3() @ Vector((0, 0, 1))).normalized())) > L / 2 - 1e-4:
                f.smooth = False
                for e in f.edges: e.smooth = False
        return new
    def finish(self, name):
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        me = bpy.data.meshes.new(name); self.bm.to_mesh(me); self.bm.free()
        for m in self.mats: me.materials.append(m)
        return me

def T(x=0, y=0, z=0): return Matrix.Translation((x, y, z))
RX = lambda d: Matrix.Rotation(math.radians(d), 4, 'X')
RY = lambda d: Matrix.Rotation(math.radians(d), 4, 'Y')
RZ = lambda d: Matrix.Rotation(math.radians(d), 4, 'Z')

# Parts. Axis conventions: long parts (nail, screw, rivet, cylinder, spring) run along local Z with the head at the top (z = length);
# sheets/boxes are centred; tube/rails/airplane run along X; door hinges at its local origin (x = 0) and spans +X.
def part_mesh(o):
    p = o['part']; mb = MB(); M = lambda k=None: mat(k or o.get('material', 'steel'), o.get('color'))
    s = o.get('size', [1, 1, 1]); r = o.get('radius', 0.5); L = o.get('length', 1.0)
    if p == 'box': mb.box(M(), s)
    elif p == 'plane': mb.box(M(), [s[0], s[1], 0.001])
    elif p == 'cylinder': mb.cyl(M(), r, L, T(0, 0, L / 2), segs=o.get('segments', 48))
    elif p == 'cone': mb.cyl(M(), r, L, T(0, 0, L / 2), r2=0.0)
    elif p == 'sphere': mb.sphere(M(), r)
    elif p == 'torus': mb.torus(M(), r, o.get('thickness', r * 0.2))
    elif p == 'hex': mb.cyl(M(), r, L, T(0, 0, L / 2), segs=6, smooth=False)
    elif p == 'nail':
        mb.cyl(M(), r, L * 0.9, T(0, 0, L * 0.55))                   # shank
        mb.cyl(M(), 0.0, L * 0.1, T(0, 0, L * 0.05), r2=r)  # point (tip at z=0)
        mb.cyl(M(), r * 2.6, r * 0.5, T(0, 0, L + r * 0.25))          # flat head
    elif p == 'screw':  # threaded shank + hex head
        mb.cyl(M(), r * 0.85, L, T(0, 0, L / 2))
        n = int(L / (r * 0.5))
        for i in range(n): mb.torus(M(), r * 0.85, r * 0.16, T(0, 0, (i + 0.5) * L / n), segs=32, rsegs=8)
        mb.cyl(M(), r * 1.9, r * 1.3, T(0, 0, L + r * 0.65), segs=6, smooth=False)
    elif p == 'nut': mb.cyl(M(), r, o.get('length', r * 0.9), T(0, 0, o.get('length', r * 0.9) / 2), segs=6, smooth=False)
    elif p == 'washer': mb.cyl(M(), r, r * 0.15, T(0, 0, r * 0.075))
    elif p == 'rivet':  # shank + head; head: round (dome) or flush (countersunk cone, top flush at z = L)
        mb.cyl(M(), r, L, T(0, 0, L / 2))
        if o.get('head', 'round') == 'flush': mb.cyl(M(), r, r * 1.0, T(0, 0, L - r * 0.5), r2=r * 2.0)
        else: mb.sphere(M(), r * 1.8, T(0, 0, L) @ Matrix.Diagonal((1, 1, 0.5, 1)))
    elif p == 'hammer':  # handle along Z, head on top along X
        mb.cyl(mat('wood'), r, L, T(0, 0, L / 2), segs=24)
        mb.cyl(mat('steel'), r * 1.9, r * 9, T(0, 0, L) @ RY(90), segs=32)
    elif p == 'torch':  # welding nozzle pointing down -Z
        mb.cyl(mat('copper'), r, L, T(0, 0, L / 2 + r), r2=r * 1.4)
        mb.cyl(mat('dark_metal'), r * 1.5, L * 1.5, T(0, 0, L + r + L * 0.75))
    elif p == 'bead':  # weld seam along X
        mb.cyl(M(), r, L, RY(90), segs=16)
    elif p == 'crack':  # jagged dark line along X, depth Z
        pts = [(x * L / 12 - L / 2, rnd.uniform(-r, r) * 0.6, 0) for x in range(13)]
        mb.sweep(M(), pts, r * 0.25, Matrix.Diagonal((1, 1, 4, 1)), rsegs=4)
    elif p == 'spring':
        turns = o.get('turns', 6); wire = o.get('thickness', r * 0.12); n = int(turns * 32)
        pts = [(r * math.cos(2 * math.pi * turns * i / n), r * math.sin(2 * math.pi * turns * i / n), L * i / n) for i in range(n + 1)]
        mb.sweep(M(), pts, wire, rsegs=10)
    elif p == 'tube':  # hollow tunnel lining along X, inner radius r
        th = o.get('thickness', r * 0.08)
        mb.pipe(M(), r + th, r, L, RY(90))
        mb.box(mat('concrete'), [L, r * 1.6, th], T(0, 0, -r * 0.62))  # flat floor
    elif p == 'rails':  # along X
        for y in (-0.72, 0.72): mb.box(mat('steel'), [L, 0.07, 0.15], T(0, y, 0.2))
        for i in range(int(L / 0.7)): mb.box(mat('wood', (0.3, 0.22, 0.15)), [0.25, 2.2, 0.12], T(-L / 2 + 0.35 + i * 0.7, 0, 0.06))
    elif p == 'door':  # round vault door in the XZ plane, thickness along Y, hinge at x = 0
        th = o.get('thickness', r * 0.25); m = M('steel'); C = T(r, 0, 0) @ RX(90)
        mb.cyl(m, r, th, C, segs=64)
        mb.torus(mat('dark_metal'), r * 0.92, th * 0.18, T(r, -th / 2, 0) @ RX(90))
        mb.cyl(mat('dark_metal'), r * 0.22, th * 1.4, C, segs=32)
        for k in range(6): mb.box(mat('chrome'), [r * 1.4, th * 0.2, r * 0.05], T(r, -th * 0.65, 0) @ RY(k * 30))
        for z in (-0.55, 0.55): mb.box(mat('dark_metal'), [r * 0.3, th, r * 0.22], T(r * 0.05, 0, r * z))  # hinges
    elif p == 'frame':  # door frame ring in XZ
        mb.torus(M('concrete'), r, o.get('thickness', r * 0.12), RX(90), rsegs=12)
    elif p == 'building':  # facade box (bands of windows) on a slab
        mb.box(mat('facade', o.get('color')), s, T(0, 0, s[2] / 2))
        mb.box(mat('dark_metal'), [s[0] * 1.02, s[1] * 1.02, s[2] * 0.03], T(0, 0, s[2]))
    elif p == 'mountain':  # rough rock massif, base at z = 0 (half below)
        mb.ico(M('rock'), 1.0, 6, Matrix.Diagonal((s[0] / 2, s[1] / 2, s[2], 1)))
    elif p == 'airplane':  # airliner along +X (nose), wings along Y, ~L long
        k = L / 38.0; w = mat('paint_white'); bl = mat('paint_blue', o.get('color')); dk = mat('dark_glass')
        mb.cyl(w, 2.0 * k, 26 * k, RY(90))
        mb.sphere(w, 2.0 * k, T(13 * k, 0, 0) @ Matrix.Diagonal((2.2, 1, 1, 1)))
        mb.cyl(w, 2.0 * k, 9 * k, T(-17.5 * k, 0, 0.5 * k) @ RY(-90), r2=0.5 * k)
        mb.box(dk, [1.6 * k, 2.6 * k, 0.5 * k], T(16.6 * k, 0, 0.9 * k) @ RY(18))   # cockpit windows
        for sgn in (1, -1):
            wing = mb.box(w, [6 * k, 17 * k, 0.5 * k], T(-1 * k, sgn * 10 * k, -1.2 * k) @ RZ(sgn * 25))
            mb.cyl(mat('dark_metal'), 1.1 * k, 4 * k, T(2.5 * k, sgn * 6 * k, -2.4 * k) @ RY(90), segs=32)
            mb.cyl(w, 1.25 * k, 3.6 * k, T(2.6 * k, sgn * 6 * k, -2.4 * k) @ RY(90), segs=32, caps=False)
            mb.box(w, [3 * k, 6 * k, 0.3 * k], T(-19 * k, sgn * 3.2 * k, 0.8 * k) @ RZ(sgn * 25))
        mb.box(bl, [5 * k, 0.4 * k, 7 * k], T(-18.5 * k, 0, 4.2 * k) @ RY(-30))
    elif p == 'tree':  # low-poly conifer
        mb.cyl(mat('wood', (0.25, 0.16, 0.09)), r * 0.12, L * 0.3, T(0, 0, L * 0.15), segs=8)
        for i, (z, rr) in enumerate(((0.25, 1.0), (0.5, 0.75), (0.72, 0.5))):
            mb.cyl(mat('grass', (0.06, 0.16, 0.06)), r * rr, L * 0.45, T(0, 0, L * z + L * 0.2), r2=0.0, segs=9, smooth=False)
    elif p == 'lamp': mb.box(mat('lamp', o.get('color')), s)
    else: raise SystemExit(f"unknown part {p}")
    return mb.finish(o['id'])

# ---------------------------------------------------------------- world
wspec = spec.get('world', {})
world = bpy.data.worlds.new('world'); world.use_nodes = True; scene.world = world
wn = world.node_tree; bg = wn.nodes['Background']
SUN_EL, SUN_ROT = wspec.get('sun_elevation', 35), wspec.get('sun_rotation', 140)
if wspec.get('hdri'):
    env = wn.nodes.new('ShaderNodeTexEnvironment'); env.image = bpy.data.images.load(os.path.abspath(wspec['hdri']))
    wn.links.new(env.outputs['Color'], bg.inputs['Color'])
else:
    sky = wn.nodes.new('ShaderNodeTexSky')
    try: sky.sky_type = 'MULTIPLE_SCATTERING'
    except Exception: pass
    sky.sun_elevation, sky.sun_rotation = math.radians(SUN_EL), math.radians(SUN_ROT)
    sky.sun_disc = False
    sky.air_density, sky.aerosol_density = wspec.get('air', 1.0), wspec.get('haze', 1.0)
    wn.links.new(sky.outputs['Color'], bg.inputs['Color'])
bg.inputs['Strength'].default_value = wspec.get('sky_strength', 0.35)
g = wspec.get('ground', 'grass')
if g == 'clouds':  # an endless cloud deck below the horizon, drawn in the world shader (a plane that far away breaks the clip range)
    L = wn.links.new; N = wn.nodes.new
    tc = N('ShaderNodeTexCoord'); sp = N('ShaderNodeSeparateXYZ'); L(tc.outputs['Generated'], sp.inputs['Vector'])
    nz = N('ShaderNodeMath'); nz.operation = 'MINIMUM'; nz.inputs[1].default_value = -0.002; L(sp.outputs['Z'], nz.inputs[0])
    ix = N('ShaderNodeMath'); ix.operation = 'DIVIDE'; L(sp.outputs['X'], ix.inputs[0]); L(nz.outputs[0], ix.inputs[1])
    iy = N('ShaderNodeMath'); iy.operation = 'DIVIDE'; L(sp.outputs['Y'], iy.inputs[0]); L(nz.outputs[0], iy.inputs[1])
    cb = N('ShaderNodeCombineXYZ'); L(ix.outputs[0], cb.inputs['X']); L(iy.outputs[0], cb.inputs['Y'])
    mp = N('ShaderNodeMapping'); mp.inputs['Scale'].default_value = [wspec.get('cloud_scale', 1.2)] * 3; L(cb.outputs['Vector'], mp.inputs['Vector'])
    ns = N('ShaderNodeTexNoise'); ns.inputs['Detail'].default_value = 10; ns.inputs['Roughness'].default_value = 0.62; ns.inputs['Distortion'].default_value = 0.4
    L(mp.outputs['Vector'], ns.inputs['Vector'])
    rp = N('ShaderNodeValToRGB'); e0, e1 = rp.color_ramp.elements; e0.position, e1.position = 0.48, 0.66
    e0.color, e1.color = (0.015, 0.06, 0.16, 1), (0.85, 0.87, 0.9, 1)
    L(ns.outputs['Fac'], rp.inputs['Fac'])
    cbg = N('ShaderNodeBackground'); cbg.inputs['Strength'].default_value = wspec.get('cloud_strength', 1.0); L(rp.outputs['Color'], cbg.inputs['Color'])
    hz = N('ShaderNodeMapRange'); hz.inputs['From Min'].default_value, hz.inputs['From Max'].default_value = -0.08, 0.0  # haze into the horizon
    L(sp.outputs['Z'], hz.inputs['Value'])
    mx = N('ShaderNodeMixShader'); L(hz.outputs['Result'], mx.inputs['Fac']); L(cbg.outputs['Background'], mx.inputs[1]); L(bg.outputs['Background'], mx.inputs[2])
    L(mx.outputs['Shader'], wn.nodes['World Output'].inputs['Surface'])
    g = 'none'
sun =bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy = wspec.get('sun_strength', 4.0); sun.data.angle = math.radians(1.5)
sun.data.color = wspec.get('sun_color', (1.0, 0.96, 0.9))
sun.rotation_euler = Euler((math.radians(90 - SUN_EL), 0, math.radians(SUN_ROT + 90)))
scene.collection.objects.link(sun)
if g != 'none':
    gs = wspec.get('ground_size', 4000); gz = wspec.get('ground_z', 0.0)
    me = bpy.data.meshes.new('ground'); bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=gs / 2); bm.to_mesh(me); bm.free()
    me.materials.append(mat({'grass': 'grass', 'clouds': 'cloud_sea', 'rock': 'rock', 'dirt': 'dirt', 'concrete': 'concrete', 'water': 'water'}.get(g, 'grass')))
    go = bpy.data.objects.new('ground', me); go.location.z = gz; scene.collection.objects.link(go)

# ---------------------------------------------------------------- objects
OBJ = {}; STATE = {}; UNIQUE = {}
section = spec.get('section')  # {"y": 0}: objects with "cut": true lose everything in front of this plane (y < value)
cutter = None
if section is not None:
    # the cut plane is the cutter's local y = 0; actions on id "section" move it (slide it in for a cutaway reveal, out to end it)
    cm = MB(); cm.box(mat('section'), [20000, 20000, 20000], T(0, -10000, 0))
    cutter = bpy.data.objects.new('section', cm.finish('section')); scene.collection.objects.link(cutter)
    cutter.hide_render = True; cutter.hide_viewport = True; cutter.location.y = section.get('y', 0)
    OBJ['section'] = cutter; STATE['section'] = {'loc': Vector(cutter.location), 'rot': Vector((0, 0, 0)), 'scale': Vector((1, 1, 1))}

SHADER_CUT = {'box', 'plane', 'mountain', 'tube', 'building', 'rails', 'floor'}
needs_unique = {a['id'] for b in spec['beats'] for a in b.get('actions', []) if a['do'] in ('glow', 'color', 'cool')}
for o in spec['objects']:
    if o['part'] == 'light':
        ld = bpy.data.lights.new(o['id'], o.get('kind', 'POINT').upper()); ld.energy = o.get('energy', 500); ld.color = o.get('color', (1, 0.95, 0.85))
        if ld.type == 'AREA': ld.size = o.get('radius', 2)
        ob = bpy.data.objects.new(o['id'], ld)
    else:
        # big, many-holed parts are cut in the shader (free per frame); small parts get a real boolean so their cap is a true solid face
        # in front of overlapping hole walls (a rivet in a sheet's hole)
        shader_cut = o.get('cut') and cutter and o['part'] in SHADER_CUT
        CUTTER[0] = cutter if shader_cut else None
        if o['id'] in needs_unique:  # per-object material so its colour/glow can be keyed alone
            m0 = mat(o.get('material', 'steel'), o.get('color'), unique=True); UNIQUE[o['id']] = m0
            MATS_SAVE = dict(MATS); MATS[(o.get('material', 'steel'), tuple(o['color']) if o.get('color') else None, CUTTER[0] is not None)] = m0
            ob = bpy.data.objects.new(o['id'], part_mesh(o)); MATS.clear(); MATS.update(MATS_SAVE)
        else:
            ob = bpy.data.objects.new(o['id'], part_mesh(o))
        CUTTER[0] = None
    scene.collection.objects.link(ob)
    ob.location = o.get('loc', [0, 0, 0]); ob.rotation_euler = Euler([math.radians(a) for a in o.get('rot', [0, 0, 0])])
    sc = o.get('scale', 1); ob.scale = sc if isinstance(sc, list) else [sc] * 3
    if o.get('parent'): ob.parent = OBJ[o['parent']]
    if ob.type == 'MESH':
        if o['part'] == 'mountain':
            tx = bpy.data.textures.new(o['id'] + '_n', 'CLOUDS'); tx.noise_scale = o.get('noise', 0.25) * max(o.get('size', [1, 1, 1])); tx.noise_depth = 6
            d = ob.modifiers.new('rough', 'DISPLACE'); d.texture = tx; d.strength = o.get('roughness', 0.06) * max(o.get('size', [1, 1, 1])); d.mid_level = 0.5
            d.texture_coords = 'LOCAL'
        if o.get('array'):
            a = ob.modifiers.new('array', 'ARRAY'); a.count = o['array']['count']
            a.use_relative_offset = False; a.use_constant_offset = True; a.constant_offset_displace = o['array']['offset']
        if o.get('bevel'):
            bv = ob.modifiers.new('bevel', 'BEVEL'); bv.width = o['bevel']; bv.segments = 3; bv.limit_method = 'ANGLE'; bv.angle_limit = math.radians(40)
            bv.harden_normals = False
        if o.get('holes'):  # [[x, y], ...] through the local Z thickness; countersunk for flush rivets
            hm = MB(); hr = o.get('hole_radius', 0.05); th = o.get('size', [1, 1, 1])[2]
            for h in o['holes']:  # [x, y] or [x, y, 1] = countersunk on the top face
                x, y = h[0], h[1]
                hm.cyl(mat('section'), hr, th * 3, T(x, y, 0), segs=32)
                if o.get('countersink') or (len(h) > 2 and h[2]): hm.cyl(mat('section'), hr, hr, T(x, y, th / 2 - hr / 2 + 0.0005), r2=hr * 2.0, segs=32)
            ho = bpy.data.objects.new(o['id'] + '_holes', hm.finish(o['id'] + '_holes')); scene.collection.objects.link(ho)
            ho.parent = ob; ho.hide_render = ho.hide_viewport = True
            bo = ob.modifiers.new('holes', 'BOOLEAN'); bo.object = ho; bo.operation = 'DIFFERENCE'; bo.solver = 'EXACT'
        if o.get('cut') and cutter and not shader_cut:
            bo = ob.modifiers.new('section', 'BOOLEAN'); bo.object = cutter; bo.operation = 'DIFFERENCE'; bo.solver = 'EXACT'
            try: bo.solver = os.environ.get('BLEND_SOLVER', 'MANIFOLD')  # Blender 4.5+: ~10x faster than EXACT; re-evaluated every frame (and blur step)
            except Exception: bo.use_self = True; bo.use_hole_tolerant = True
    sc_ = o.get('scatter')  # {"count", "area": [x0, y0, x1, y1], "avoid": [[x, y, r]], "scale": [a, b]}: linked copies (forests, rocks)
    if sc_:
        x0, y0, x1, y1 = sc_['area']; n = 0; tries = 0
        while n < sc_['count'] and tries < sc_['count'] * 20:
            tries += 1; x, y = rnd.uniform(x0, x1), rnd.uniform(y0, y1)
            if any((x - ax) ** 2 + (y - ay) ** 2 < ar ** 2 for ax, ay, ar in sc_.get('avoid', [])): continue
            c = bpy.data.objects.new(f"{o['id']}_{n}", ob.data); scene.collection.objects.link(c); n += 1
            c.location = (x, y, ob.location.z); c.rotation_euler.z = rnd.uniform(0, 6.3); c.scale = [rnd.uniform(*sc_.get('scale', [0.7, 1.3]))] * 3
    OBJ[o['id']] = ob
    STATE[o['id']] = {'loc': Vector(ob.location), 'rot': Vector(ob.rotation_euler), 'scale': Vector(ob.scale)}
    if o.get('hidden'): STATE[o['id']]['hidden'] = True

# carving: an object with "carve": "<target id>" is a hidden boolean cutter on the target (tunnels in a mountain)
for o in spec['objects']:
    if o.get('carve'):
        c = OBJ[o['id']]; c.hide_render = c.hide_viewport = True
        tgt = OBJ[o['carve']]; bo = tgt.modifiers.new('carve_' + o['id'], 'BOOLEAN'); bo.object = c; bo.operation = 'DIFFERENCE'; bo.solver = 'EXACT'

# bake every static modifier (holes, carves, bevels, arrays, displacement) into the mesh once: an animated object would otherwise
# re-run its exact booleans on every frame (8.6 s/frame on the rivet demo).
dg = bpy.context.evaluated_depsgraph_get()
for ob in list(OBJ.values()):
    live = ob.modifiers.get('section')
    if ob.type != 'MESH' or ob.name == 'section' or not [m for m in ob.modifiers if m != live]: continue
    if live: live.show_viewport = live.show_render = False
    dg.update(); ob.data = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    for m in [m for m in ob.modifiers if m != live]: ob.modifiers.remove(m)
    if live: live.show_viewport = live.show_render = True
for o in spec['objects']:  # cutters are baked in now
    if o.get('holes'): bpy.data.objects.remove(bpy.data.objects[o['id'] + '_holes'])
    if o.get('carve'): bpy.data.objects.remove(OBJ.pop(o['id'])); STATE.pop(o['id'])

# ---------------------------------------------------------------- object animation
def key_state(oid, frame):
    ob, st = OBJ[oid], STATE[oid]
    ob.location, ob.rotation_euler, ob.scale = st['loc'], Euler(st['rot']), st['scale']
    for path in ('location', 'rotation_euler', 'scale'): ob.keyframe_insert(path, frame=frame)

def key_visible(oid, frame, visible):
    ob = OBJ[oid]; ob.hide_render = not visible; ob.hide_viewport = not visible
    ob.keyframe_insert('hide_render', frame=frame); ob.keyframe_insert('hide_viewport', frame=frame)

def key_mat(oid, frame, sock, value):
    m = UNIQUE.get(oid)
    if not m: return
    b = m.node_tree.nodes[m['bsdf']]
    if sock in b.inputs:
        b.inputs[sock].default_value = value; b.inputs[sock].keyframe_insert('default_value', frame=frame)

# a single visibility key would hold for the whole timeline: every object that is shown/hidden later gets its start state keyed at frame 0
toggled = {a['id'] for b in spec['beats'] for a in b.get('actions', []) if a['do'] in ('show', 'hide')}
for oid, st in STATE.items():
    if st.get('hidden') or oid in toggled: key_visible(oid, 0, not st.get('hidden'))

AXIS = {'x': 0, 'y': 1, 'z': 2}
for b in spec['beats']:
    t0b, t1b = b['start'], b['end']; dur = t1b - t0b
    for a in b.get('actions', []):
        oid = a['id']; st = STATE[oid]; do = a['do']
        fa, fb = a.get('at', [0.15, 0.85])
        f0, f1 = sec(t0b + fa * dur), max(sec(t0b + fa * dur) + 1, sec(t0b + fb * dur))
        if do == 'show': key_visible(oid, f0, True); continue
        if do == 'hide': key_visible(oid, f1, False); continue
        if do in ('glow', 'cool', 'color'):
            m = UNIQUE[oid]; bs = m.node_tree.nodes[m['bsdf']]
            sock, val = ('Base Color', (*a['to'], 1)) if do == 'color' else ('Emission Strength', a.get('to', 0.0 if do == 'cool' else 25.0))
            key_mat(oid, f0, sock, tuple(bs.inputs[sock].default_value) if do == 'color' else bs.inputs[sock].default_value)
            key_mat(oid, f1, sock, val); continue
        if do == 'shake':  # baked jitter, ends where it started
            amp = a.get('amount', 0.02); base = Vector(st['loc']); ax = a.get('axis')
            for f in range(f0, f1 + 1):
                d = Vector((rnd.uniform(-amp, amp), rnd.uniform(-amp, amp), rnd.uniform(-amp, amp) * 0.5))
                if ax: d = Vector([d[i] if i == AXIS[ax] else 0 for i in range(3)]) * 2
                st['loc'] = base + (d if f < f1 else Vector()); key_state(oid, f)
            st['loc'] = base; continue
        key_state(oid, f0)
        if do == 'move': st['loc'] = Vector(a['to']) if 'to' in a else st['loc'] + Vector(a['by'])
        elif do == 'rotate': st['rot'] = Vector([math.radians(x) for x in a['to']]) if 'to' in a else st['rot'] + Vector([math.radians(x) for x in a['by']])
        elif do == 'scale': v = a['to']; st['scale'] = Vector(v if isinstance(v, list) else [v] * 3)
        elif do == 'spin':  # turns about a local axis, optionally travelling along it (unscrewing nut)
            i = AXIS[a.get('axis', 'z')]; r = Vector(st['rot']); r[i] += 2 * math.pi * a.get('turns', 1); st['rot'] = r
            if 'by' in a: st['loc'] = st['loc'] + Vector(a['by'])
        elif do == 'squash':  # shorter along Z, fatter in X/Y (bucked rivet tail)
            k = a.get('amount', 0.5); s = Vector(st['scale']); st['scale'] = Vector((s.x * (1 + k), s.y * (1 + k), s.z * (1 - k)))
        elif do == 'grow':  # from nothing along one axis (crack, weld bead)
            i = AXIS[a.get('axis', 'x')]; s = Vector(st['scale']); s0 = Vector(s); s0[i] = 0.001
            st['scale'] = s0; key_state(oid, f0); st['scale'] = s
        elif do == 'appear':
            s = Vector(st['scale']); st['scale'] = s * 0.001; key_state(oid, f0); st['scale'] = s
        elif do == 'vanish': st['scale'] = Vector(st['scale']) * 0.001
        elif do == 'open':  # door swing about its hinge (local Z)
            r = Vector(st['rot']); r[2] += math.radians(a.get('amount', -100)); st['rot'] = r
        else: raise SystemExit(f'unknown action {do}')
        key_state(oid, f1)


# ---------------------------------------------------------------- camera: one continuous path, baked per frame
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); scene.collection.objects.link(cam); scene.camera = cam
cam.data.sensor_width = 36; cam.data.clip_start = 0.005; cam.data.clip_end = 20000
beats = spec['beats']; END = beats[-1]['end']

def pose(shot, u):
    """Camera pose for a beat's shot at progress u (0..1): a slow dolly-in and orbit keep the camera always moving."""
    tg = Vector(shot['target']); d = shot['dist'] * (1 - shot.get('drift', 0.08) * u)
    yaw = math.radians(shot.get('yaw', 0) + shot.get('orbit', 6) * u); pit = math.radians(shot.get('pitch', 10) + shot.get('rise', 0) * u)
    return tg, d, yaw, pit, shot.get('lens', 35), shot.get('roll', 0)

def smooth(x): x = min(1, max(0, x)); return x * x * x * (x * (x * 6 - 15) + 10)

def blend(p, q, k):
    tg = p[0].lerp(q[0], k); d = math.exp(math.log(p[1]) * (1 - k) + math.log(q[1]) * k)
    dy = (q[2] - p[2] + math.pi) % (2 * math.pi) - math.pi
    return tg, d, p[2] + dy * k, p[3] + (q[3] - p[3]) * k, p[4] + (q[4] - p[4]) * k, p[5] + (q[5] - p[5]) * k

def cam_at(t):
    for i, b in enumerate(beats):
        if t <= b['end'] or i == len(beats) - 1: break
    b = beats[i]; u = lambda bb, tt: (tt - bb['start']) / max(1e-3, bb['end'] - bb['start'])
    here = pose(b['shot'], u(b, t))
    # transition centred on a beat boundary: glide (default, ref C) or whip (fast, motion blurred, ref A/E)
    for j in (i - 1, i):
        if 0 <= j < len(beats) - 1:
            nb = beats[j + 1]; T = {'whip': 0.32, 'cut': 0.0}.get(nb.get('move', 'glide'), nb.get('glide', 0.9))
            bnd = beats[j]['end']
            if T and bnd - T / 2 <= t <= bnd + T / 2:
                p = pose(beats[j]['shot'], u(beats[j], bnd - T / 2)); q = pose(nb['shot'], u(nb, bnd + T / 2))
                k = (t - (bnd - T / 2)) / T
                k = smooth(k) if nb.get('move', 'glide') != 'whip' else (math.sin((k - 0.5) * math.pi) + 1) / 2
                return blend(p, q, k)
    return here

fstop = spec.get('fstop')
if fstop: cam.data.dof.use_dof = True; cam.data.dof.aperture_fstop = fstop
scene.frame_start, scene.frame_end = 1, sec(END)
for f in range(scene.frame_start, scene.frame_end + 1):
    tg, d, yaw, pit, lens, roll = cam_at((f - 1) / FPS)
    loc = tg + d * Vector((math.sin(yaw) * math.cos(pit), -math.cos(yaw) * math.cos(pit), math.sin(pit)))
    cam.location = loc
    cam.rotation_euler = (tg - loc).to_track_quat('-Z', 'Y').to_euler()
    cam.rotation_euler.rotate_axis('Z', math.radians(roll))
    cam.data.lens = lens
    cam.data.clip_start, cam.data.clip_end = d * 0.01, d * 20000  # clip range follows the shot scale (5 cm close-ups and a 65 m plane shot)
    cam.keyframe_insert('location', frame=f); cam.keyframe_insert('rotation_euler', frame=f)
    for p in ('lens', 'clip_start', 'clip_end'): cam.data.keyframe_insert(p, frame=f)
    if fstop: cam.data.dof.focus_distance = d; cam.data.dof.keyframe_insert('focus_distance', frame=f)
for fc in (cam.animation_data.action.fcurves if hasattr(cam.animation_data.action, 'fcurves') else []):
    for kp in fc.keyframe_points: kp.interpolation = 'LINEAR'

# ---------------------------------------------------------------- render
if os.environ.get('BLEND_SAVE'): bpy.ops.wm.save_as_mainfile(filepath=os.environ['BLEND_SAVE'])
scene.render.image_settings.file_format = 'JPEG'; scene.render.image_settings.quality = 92
if STILL is not None:  # --still 2.0 or --still 2,7.5,30 -> <out>-2.0.png ...
    scene.render.image_settings.file_format = 'PNG'
    for s in STILL:
        scene.frame_set(sec(s)); scene.render.filepath = f"{OUT.removesuffix('.png')}-{s:05.1f}.png"
        bpy.ops.render.render(write_still=True)
    sys.exit(0)

frames_dir = OUT + '.frames'; os.makedirs(frames_dir, exist_ok=True)
a, z = (map(int, FRAMES.split('-')) if FRAMES else (scene.frame_start, scene.frame_end))
import time; t_start = time.time(); n = 0
for f in range(a, min(z, scene.frame_end) + 1):
    fp = os.path.join(frames_dir, f'{f:05d}.jpg')
    if os.path.exists(fp): continue
    scene.frame_set(f); scene.render.filepath = fp; bpy.ops.render.render(write_still=True); n += 1
if n: print(f'RENDERED {n} frames in {time.time() - t_start:.1f}s ({(time.time() - t_start) / n:.2f}s/frame)')
done = all(os.path.exists(os.path.join(frames_dir, f'{f:05d}.jpg')) for f in range(scene.frame_start, scene.frame_end + 1))
if done and '--no-encode' not in argv:
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(FPS), '-start_number', '1', '-i', os.path.join(frames_dir, '%05d.jpg'),
                    '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', OUT], check=True)
    print('WROTE', OUT)
elif not done: print('PARTIAL: run again to continue')
