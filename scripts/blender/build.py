"""Headless 3D explainer renderer: one modelled world, one flying camera, per-beat object states.

  Blender -b -P scripts/blender/build.py -- spec.json out.mp4 [--preview] [--still SECONDS] [--frames A-B] [--no-encode]

Frames go to <out>.frames/ as JPEG and are skipped when they already exist, so a long render can be split into several
calls (--frames) and resumed; the mp4 is encoded with ffmpeg at the end. --still writes one PNG at that second (<out>.png).
The spec format (parts, materials, actions) is documented in docs/BLENDER.md and validated by src/blender/spec.ts.
"""
import bpy, bmesh, json, math, os, random, re, subprocess, sys
from mathutils import Vector, Matrix, Euler
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.dont_write_bytecode = True  # no __pycache__ in the repo
import motion  # pure curves (scripts/blender/motion.py)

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

# shot presets (variety between beats): a beat's shot {"preset": "macro", ...} takes these defaults; its own keys win.
# dist stays explicit (it carries the world's unit scale). Mirror: SHOT_PRESETS in src/blender/spec.ts.
SHOT_PRESETS = {
    'wide':     {'pitch': 18, 'lens': 28, 'orbit': 8, 'drift': 0.1},
    'medium':   {'pitch': 12, 'lens': 50, 'orbit': 10},
    'close':    {'pitch': 8, 'lens': 85, 'orbit': 6, 'drift': 0.06},
    'macro':    {'pitch': 3, 'lens': 100, 'orbit': 4, 'drift': 0.05},
    'overhead': {'pitch': 72, 'lens': 35, 'orbit': 20, 'drift': 0.05},
    'low':      {'pitch': -14, 'lens': 35, 'orbit': 10, 'rise': 6},
    'section':  {'yaw': 0, 'pitch': 1, 'lens': 85, 'orbit': 4},
    'dutch':    {'pitch': 10, 'lens': 40, 'orbit': 12, 'roll': 12},
}
for b_ in spec.get('beats', []):
    for k_ in ('shot', 'intro'):
        if b_.get(k_, {}).get('preset'): b_[k_] = {**SHOT_PRESETS[b_[k_]['preset']], **b_[k_]}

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
             'use_fast_gi': True, 'fast_gi_method': 'GLOBAL_ILLUMINATION', 'motion_blur_steps': 1, 'motion_blur_max': 96, 'volumetric_samples': 48,
             'volumetric_start': 0.5, 'volumetric_end': 2500, 'volumetric_tile_size': '8', 'use_volumetric_shadows': True}.items():  # default end 100 m clipped a smoke column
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
if spec.get('toon'):  # stylised comedy track (ref G): flat colours with ink outlines (below), no photo textures / wear / grain / handheld drift
    for k_, v_ in (('textures', False), ('wear', 0), ('film', False), ('handheld', 0.0)): spec.setdefault(k_, v_)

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
    # per-object offset (Object Info random): five barrels of one material showed the same rust stain at the same spot
    oi = nt.nodes.new('ShaderNodeObjectInfo'); vm = nt.nodes.new('ShaderNodeVectorMath'); vm.operation = 'MULTIPLY_ADD'
    nt.links.new(oi.outputs['Random'], vm.inputs[0]); vm.inputs[1].default_value = (13.7, 29.3, 41.9); nt.links.new(tc.outputs['Object'], vm.inputs[2])
    nt.links.new(vm.outputs['Vector'], mp.inputs['Vector']); return mp.outputs['Vector']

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
    # window columns (generated X and Y both run 0..1 across the faces): glass only between the piers -> a grid of windows, not stripes
    for ax in ('X', 'Y'):
        cm = nt.nodes.new('ShaderNodeMath'); cm.operation = 'MULTIPLY'; cm.inputs[1].default_value = bands * 1.3; nt.links.new(sep.outputs[ax], cm.inputs[0])
        cf = nt.nodes.new('ShaderNodeMath'); cf.operation = 'FRACT'; nt.links.new(cm.outputs[0], cf.inputs[0])
        cg = nt.nodes.new('ShaderNodeMath'); cg.operation = 'GREATER_THAN'; cg.inputs[1].default_value = 0.22; nt.links.new(cf.outputs[0], cg.inputs[0])
        if ax == 'X': gx = cg
        else:
            mx_ = nt.nodes.new('ShaderNodeMath'); mx_.operation = 'MAXIMUM'; nt.links.new(gx.outputs[0], mx_.inputs[0]); nt.links.new(cg.outputs[0], mx_.inputs[1])  # the face's varying axis wins
    an = nt.nodes.new('ShaderNodeMath'); an.operation = 'MINIMUM'; nt.links.new(st.outputs[0], an.inputs[0]); nt.links.new(mx_.outputs[0], an.inputs[1]); st = an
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
    if kind == 'aluminium':  # brushed: anisotropic highlight, streaky roughness
        m, nt, b = principled(kind, c or (0.8, 0.81, 0.82), 1.0, 0.3, Anisotropic=0.7)
        v = tex_coord(nt, 1.0); st_ = nt.nodes.new('ShaderNodeMapping'); st_.inputs['Scale'].default_value = (2, 60, 60); nt.links.new(v, st_.inputs['Vector'])
        n_ = nt.nodes.new('ShaderNodeTexNoise'); n_.inputs['Scale'].default_value = 4; n_.inputs['Detail'].default_value = 8; nt.links.new(st_.outputs['Vector'], n_.inputs['Vector'])
        mr_ = nt.nodes.new('ShaderNodeMapRange'); mr_.inputs['To Min'].default_value, mr_.inputs['To Max'].default_value = 0.2, 0.42
        nt.links.new(n_.outputs['Fac'], mr_.inputs['Value']); nt.links.new(mr_.outputs['Result'], b.inputs['Roughness'])
    elif kind == 'steel': m, nt, b = principled(kind, c or (0.6, 0.61, 0.62), 1.0, 0.3); noise_mix(nt, b, c or (0.55, 0.56, 0.57), c or (0.66, 0.66, 0.67), 40, 4, (0.25, 0.4))
    elif kind == 'chrome': m, nt, b = principled(kind, c or (0.94, 0.94, 0.95), 1.0, 0.06)
    elif kind == 'matte_alu': m, nt, b = principled(kind, c or (0.72, 0.73, 0.74), 1.0, 0.55); noise_mix(nt, b, c or (0.64, 0.65, 0.66), c or (0.76, 0.77, 0.78), 30, 4, (0.48, 0.66))  # bead-blasted: no mirror highlights, shape reads by shading
    elif kind == 'dark_metal': m, nt, b = principled(kind, c or (0.16, 0.16, 0.17), 1.0, 0.38)
    elif kind == 'brass': m, nt, b = principled(kind, c or (0.85, 0.65, 0.3), 1.0, 0.25)
    elif kind == 'copper': m, nt, b = principled(kind, c or (0.95, 0.55, 0.38), 1.0, 0.22)
    elif kind == 'paint_white': m, nt, b = principled(kind, c or (0.7, 0.71, 0.73), 0.0, 0.45)
    elif kind == 'paint_blue': m, nt, b = principled(kind, c or (0.03, 0.12, 0.45), 0.0, 0.3, Coat_Weight=0.4)
    elif kind == 'primer': m, nt, b = principled(kind, c or (0.13, 0.19, 0.07), 0.0, 0.5); noise_mix(nt, b, (0.11, 0.16, 0.06), c or (0.15, 0.21, 0.08), 3, 4, (0.42, 0.6))
    elif kind == 'section': m, nt, b = principled(kind, c or (0.8, 0.64, 0.44), 0.0, 0.6)
    elif kind in ('hickory', 'forged'):  # varnished tool-handle wood with grain along local Z / blued forged steel with hammer-scale mottling
        wood = kind == 'hickory'
        m, nt, b = principled(kind, c or ((0.62, 0.38, 0.18) if wood else (0.11, 0.115, 0.125)), 0.0 if wood else 1.0, 0.4, Coat_Weight=0.5 if wood else 0.0)
        v = tex_coord(nt, 1.0); mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (9, 9, 0.5) if wood else (3, 3, 3); nt.links.new(v, mp.inputs['Vector'])
        n_ = nt.nodes.new('ShaderNodeTexNoise'); n_.inputs['Scale'].default_value = 3 if wood else 6; n_.inputs['Detail'].default_value = 10; n_.inputs['Distortion'].default_value = 0.6 if wood else 0.2
        nt.links.new(mp.outputs['Vector'], n_.inputs['Vector'])
        rp = nt.nodes.new('ShaderNodeValToRGB'); e0, e1 = rp.color_ramp.elements; e0.position, e1.position = 0.35, 0.65
        lo, hi = ((0.36, 0.19, 0.08), c or (0.72, 0.47, 0.24)) if wood else ((0.05, 0.05, 0.06), c or (0.2, 0.2, 0.21))
        e0.color, e1.color = (*lo, 1), (*hi, 1); nt.links.new(n_.outputs['Fac'], rp.inputs['Fac']); nt.links.new(rp.outputs['Color'], b.inputs['Base Color'])
        mr = nt.nodes.new('ShaderNodeMapRange'); mr.inputs['To Min'].default_value, mr.inputs['To Max'].default_value = (0.3, 0.55) if wood else (0.3, 0.7)
        nt.links.new(n_.outputs['Fac'], mr.inputs['Value']); nt.links.new(mr.outputs['Result'], b.inputs['Roughness'])
        bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = 0.08 if wood else 0.25; nt.links.new(n_.outputs['Fac'], bp.inputs['Height']); nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    elif kind == 'plastic_yellow': m, nt, b = principled(kind, c or (0.92, 0.6, 0.04), 0.0, 0.35)
    elif kind == 'rubber': m, nt, b = principled(kind, c or (0.03, 0.03, 0.03), 0.0, 0.8)
    elif kind == 'rock': m, nt, b = principled(kind, c or (0.4, 0.36, 0.33), 0.0, 0.85); rock(nt, b, c)
    elif kind == 'concrete': m, nt, b = principled(kind, c or (0.58, 0.55, 0.52), 0.0, 0.9); noise_mix(nt, b, (0.48, 0.46, 0.44), c or (0.64, 0.62, 0.58), 2.0, 6, (0.8, 0.95), 0.1)
    elif kind == 'asphalt':  # fine dark grain, faint lighter patches (roads, runways)
        cc = c or (0.055, 0.055, 0.06); m, nt, b = principled(kind, cc, 0.0, 0.85)
        noise_mix(nt, b, tuple(x * 0.85 for x in cc), tuple(min(1, x * 1.25) for x in cc), 9, 10, (0.75, 0.95), 0.25)
    elif kind == 'dirt': m, nt, b = principled(kind, c or (0.35, 0.27, 0.2), 0.0, 0.95); noise_mix(nt, b, (0.25, 0.19, 0.14), c or (0.45, 0.36, 0.27), 1.5, 6, None, 0.3)
    elif kind == 'wood': m, nt, b = principled(kind, c or (0.45, 0.28, 0.14), 0.0, 0.55); noise_mix(nt, b, (0.36, 0.2, 0.09), c or (0.6, 0.4, 0.22), 8, 10, (0.45, 0.65), 0.05)
    elif kind == 'grass': m, nt, b = principled(kind, c or (0.12, 0.24, 0.05), 0.0, 0.95); noise_mix(nt, b, (0.09, 0.16, 0.04), c or (0.24, 0.3, 0.1), 0.6, 8, None, 0.6)
    elif kind == 'glass':  # see-through glass that reads in EEVEE, preview too (Transmission rendered as opaque white there): tinted
        # transparency mixed with sharp fresnel reflections; `color` tints it (a liquid inside a bottle)
        m, nt, b = principled(kind, c or (0.9, 0.95, 1.0), 0.0, 0.02, Transmission_Weight=1.0, IOR=1.45); N = nt.nodes.new; L = nt.links.new
        tr = N('ShaderNodeBsdfTransparent'); tr.inputs['Color'].default_value = (*([v * v for v in c] if c else (0.93, 0.96, 1.0)), 1)  # tinted = denser (a liquid read as clear)
        gl = N('ShaderNodeBsdfGlossy'); gl.inputs['Roughness'].default_value = 0.03; lw = N('ShaderNodeLayerWeight'); lw.inputs['Blend'].default_value = 0.3
        body = tr.outputs['BSDF']
        if c:  # a tinted liquid: half its own colour, so it reads as coloured, not as clear glass
            b.inputs['Transmission Weight'].default_value = 0.0; lq = N('ShaderNodeMixShader'); lq.inputs['Fac'].default_value = 0.55
            L(tr.outputs['BSDF'], lq.inputs[1]); L(b.outputs['BSDF'], lq.inputs[2]); body = lq.outputs['Shader']
        mx = N('ShaderNodeMixShader'); L(lw.outputs['Fresnel'], mx.inputs['Fac']); L(body, mx.inputs[1]); L(gl.outputs['BSDF'], mx.inputs[2])
        L(mx.outputs['Shader'], nt.nodes['Material Output'].inputs['Surface'])
        for k_, v_ in (('surface_render_method', 'BLENDED'), ('use_transparent_shadow', True), ('show_transparent_back', True)):  # False = only the front shell: the liquid inside vanished
            try: setattr(m, k_, v_)
            except Exception: pass
    elif kind == 'dark_glass': m, nt, b = principled(kind, c or (0.02, 0.04, 0.06), 0.0, 0.04)
    elif kind == 'water': m, nt, b = principled(kind, c or (0.02, 0.1, 0.16), 0.0, 0.04)
    elif kind == 'hot': m, nt, b = principled(kind, (0.2, 0.08, 0.03), 0.0, 0.4, Emission_Color=(*(c or (1.0, 0.32, 0.04)), 1), Emission_Strength=25.0)
    elif kind == 'lamp': m, nt, b = principled(kind, (1, 1, 1), 0.0, 0.4, Emission_Color=(*(c or (1.0, 0.92, 0.8)), 1), Emission_Strength=20.0)
    elif kind == 'sun_glow': m, nt, b = principled(kind, (1, 0.9, 0.7), 0.0, 0.5, Emission_Color=(*(c or (1.0, 0.97, 0.92)), 1), Emission_Strength=8.0)  # the Sun is white, not yellow (40 + bloom swallowed the Earth beside it)
    elif kind == 'earth':  # space: deep blue oceans, green / tan continents (constant ramp = sharp coasts), white polar caps
        m, nt, b = principled(kind, (0.03, 0.12, 0.35), 0.0, 0.45); v = tex_coord(nt, 1.4)
        n = nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Detail'].default_value = 8; nt.links.new(v, n.inputs['Vector'])
        ramp = nt.nodes.new('ShaderNodeValToRGB'); cr = ramp.color_ramp; cr.interpolation = 'CONSTANT'
        cr.elements[0].position, cr.elements[0].color = 0.0, (0.02, 0.1, 0.32, 1); cr.elements[1].position, cr.elements[1].color = 0.53, (0.13, 0.32, 0.09, 1)
        e = cr.elements.new(0.62); e.color = (0.46, 0.38, 0.22, 1)
        nt.links.new(n.outputs['Fac'], ramp.inputs['Fac'])
        sep = nt.nodes.new('ShaderNodeSeparateXYZ'); tc = nt.nodes.new('ShaderNodeTexCoord'); nt.links.new(tc.outputs['Normal'], sep.inputs['Vector'])
        ab = nt.nodes.new('ShaderNodeMath'); ab.operation = 'ABSOLUTE'; nt.links.new(sep.outputs['Z'], ab.inputs[0])
        cap = nt.nodes.new('ShaderNodeMath'); cap.operation = 'GREATER_THAN'; cap.inputs[1].default_value = 0.95; nt.links.new(ab.outputs[0], cap.inputs[0])
        mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; nt.links.new(cap.outputs[0], mx.inputs['Factor'])
        nt.links.new(ramp.outputs['Color'], ms(mx.inputs, 'A')); ms(mx.inputs, 'B').default_value = (0.92, 0.94, 0.96, 1); nt.links.new(ms(mx.outputs, 'Result'), b.inputs['Base Color'])
    elif kind == 'moon': m, nt, b = principled(kind, c or (0.5, 0.5, 0.48), 0.0, 0.95); noise_mix(nt, b, (0.22, 0.22, 0.22), c or (0.62, 0.62, 0.6), 2.5, 8, None, 0.5, voronoi=True)
    elif kind == 'crack': m, nt, b = principled(kind, c or (0.01, 0.01, 0.01), 0.0, 1.0)
    elif kind == 'dark_wood': m, nt, b = principled(kind, c or (0.12, 0.06, 0.03), 0.0, 0.35, Coat_Weight=0.3); noise_mix(nt, b, (0.07, 0.035, 0.018), c or (0.18, 0.09, 0.045), 3, 12, (0.3, 0.45), 0.03)
    elif kind == 'velvet': m, nt, b = principled(kind, c or (0.45, 0.02, 0.04), 0.0, 0.8, Sheen_Weight=1.0)
    elif kind == 'pastry': m, nt, b = principled(kind, c or (0.75, 0.45, 0.16), 0.0, 0.45, Subsurface_Weight=0.2); noise_mix(nt, b, (0.55, 0.28, 0.08), c or (0.85, 0.58, 0.25), 20, 4, None, 0.2)
    elif kind == 'foil':  # crumpled kitchen foil: mirror metal with facet bump
        m, nt, b = principled(kind, c or (0.9, 0.9, 0.92), 1.0, 0.18)
        v = tex_coord(nt, 6.0); vo = nt.nodes.new('ShaderNodeTexVoronoi'); nt.links.new(v, vo.inputs['Vector'])
        bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = 0.5; nt.links.new(vo.outputs['Distance'], bp.inputs['Height']); nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    elif kind == 'facade': m, nt, b = principled(kind, (0.9, 0.9, 0.9), 0.0, 0.4); stripes(nt, b, c or (0.88, 0.88, 0.86), (0.02, 0.035, 0.05), 6)
    # photo PBR sets (MATERIAL_TEX) with a procedural fallback colour when the texture is not downloaded
    elif kind == 'rust': m, nt, b = principled(kind, c or (0.32, 0.14, 0.06), 0.35, 0.8); noise_mix(nt, b, (0.22, 0.09, 0.04), c or (0.45, 0.22, 0.09), 6, 8, (0.7, 0.95), 0.2)
    elif kind == 'brick': m, nt, b = principled(kind, c or (0.42, 0.14, 0.08), 0.0, 0.85)
    elif kind == 'corrugated': m, nt, b = principled(kind, c or (0.55, 0.56, 0.57), 0.8, 0.45)
    elif kind == 'painted_steel': m, nt, b = principled(kind, c or (0.12, 0.3, 0.2), 0.1, 0.55)
    elif kind == 'galvanized':  # hot-dip zinc: crystal spangle cells, each a slightly different grey and roughness
        m, nt, b = principled(kind, c or (0.7, 0.72, 0.73), 1.0, 0.35)
        vo = nt.nodes.new('ShaderNodeTexVoronoi'); vo.inputs['Scale'].default_value = 110; nt.links.new(tex_coord(nt, 1.0), vo.inputs['Vector'])
        mr_ = nt.nodes.new('ShaderNodeMapRange'); mr_.inputs['To Min'].default_value, mr_.inputs['To Max'].default_value = 0.22, 0.5
        nt.links.new(vo.outputs['Color'], mr_.inputs['Value']); nt.links.new(mr_.outputs['Result'], b.inputs['Roughness'])
        rp = nt.nodes.new('ShaderNodeValToRGB'); e0, e1 = rp.color_ramp.elements; cc = c or (0.7, 0.72, 0.73)
        e0.color, e1.color = (*(x * 0.8 for x in cc), 1), (*cc, 1); nt.links.new(vo.outputs['Color'], rp.inputs['Fac']); nt.links.new(rp.outputs['Color'], b.inputs['Base Color'])
    elif kind == 'cast_iron':  # sand-cast: near-black, rough, fine pitted bump (manhole covers, engine blocks)
        m, nt, b = principled(kind, c or (0.08, 0.08, 0.085), 0.85, 0.7); noise_mix(nt, b, (0.05, 0.05, 0.055), c or (0.12, 0.115, 0.11), 60, 6, (0.6, 0.85), 0.35)
    # everyday / historical scenes (medieval_kitchen world): organic, cloth, paper, precious metal; stone + flagstone get photo sets
    elif kind == 'meat':  # raw muscle: dark red with thin cream fat veins (a narrow ramp band, linear mixing read as pink soap), wet sheen, fibre bump
        cc = c or (0.36, 0.035, 0.03); m, nt, b = principled(kind, cc, 0.0, 0.6 if c else 0.3, Subsurface_Weight=0.2); L = nt.links.new  # a tinted (spoiled/cured) cut is dull
        n_ = nt.nodes.new('ShaderNodeTexNoise'); n_.inputs['Scale'].default_value = 3.5; n_.inputs['Detail'].default_value = 10; n_.inputs['Distortion'].default_value = 2.5
        L(tex_coord(nt, 1.0), n_.inputs['Vector']); rp = nt.nodes.new('ShaderNodeValToRGB'); els = rp.color_ramp.elements
        vein = (0.85, 0.75, 0.6) if not c else tuple(min(1, x * 1.6 + 0.12) for x in c)
        for pos_, col in ((0.0, tuple(x * 0.7 for x in cc)), (0.46, cc), (0.5, vein), (0.54, cc), (1.0, tuple(min(1, x * 1.25) for x in cc))):
            e = els.new(pos_) if pos_ not in (0.0, 1.0) else (els[0] if pos_ == 0.0 else els[-1]); e.position = pos_; e.color = (*col, 1)
        L(n_.outputs['Fac'], rp.inputs['Fac']); L(rp.outputs['Color'], b.inputs['Base Color'])
        f2 = nt.nodes.new('ShaderNodeTexWave'); f2.inputs['Scale'].default_value = 40; f2.inputs['Distortion'].default_value = 6; L(tex_coord(nt, 1.0), f2.inputs['Vector'])
        bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = 0.25; L(f2.outputs['Fac'], bp.inputs['Height']); L(bp.outputs['Normal'], b.inputs['Normal'])
    elif kind == 'fat': m, nt, b = principled(kind, c or (0.88, 0.8, 0.66), 0.0, 0.4, Subsurface_Weight=0.3); noise_mix(nt, b, (0.8, 0.7, 0.55), c or (0.93, 0.87, 0.75), 6, 4, None, 0.1)
    elif kind == 'gold':
        m, nt, b = principled(kind, c or (1.0, 0.71, 0.29), 1.0, 0.22); noise_mix(nt, b, (0.85, 0.58, 0.22), c or (1.0, 0.76, 0.36), 30, 4, (0.15, 0.35), 0.05)
    elif kind == 'parchment': m, nt, b = principled(kind, c or (0.8, 0.67, 0.45), 0.0, 0.8); noise_mix(nt, b, (0.62, 0.47, 0.28), c or (0.86, 0.75, 0.55), 2.5, 8, None, 0.04)
    elif kind == 'burlap': m, nt, b = principled(kind, c or (0.2, 0.14, 0.07), 0.0, 0.95); noise_mix(nt, b, (0.12, 0.08, 0.04), c or (0.24, 0.17, 0.09), 40, 3, None, 0.15)  # strong fine bump shaded as grey fuzz
    elif kind == 'terracotta': m, nt, b = principled(kind, c or (0.55, 0.26, 0.14), 0.0, 0.75); noise_mix(nt, b, (0.45, 0.2, 0.1), c or (0.62, 0.33, 0.19), 5, 6, (0.65, 0.85), 0.08)
    elif kind == 'leather': m, nt, b = principled(kind, c or (0.22, 0.1, 0.05), 0.0, 0.55); noise_mix(nt, b, (0.15, 0.07, 0.03), c or (0.3, 0.15, 0.07), 25, 6, (0.45, 0.7), 0.2)
    elif kind == 'stone': m, nt, b = principled(kind, c or (0.42, 0.38, 0.33), 0.0, 0.9); rock(nt, b, c)
    elif kind == 'flagstone': m, nt, b = principled(kind, c or (0.36, 0.34, 0.31), 0.0, 0.85); noise_mix(nt, b, (0.28, 0.26, 0.24), c or (0.44, 0.41, 0.37), 1.5, 8, (0.7, 0.9), 0.2)
    elif kind == 'plaster': m, nt, b = principled(kind, c or (0.8, 0.72, 0.6), 0.0, 0.9); noise_mix(nt, b, tuple(x * 0.85 for x in (c or (0.8, 0.72, 0.6))), c or (0.8, 0.72, 0.6), 1.2, 6, None, 0.1)
    elif kind == 'paving': m, nt, b = principled(kind, c or (0.5, 0.48, 0.45), 0.0, 0.85); noise_mix(nt, b, (0.4, 0.38, 0.36), c or (0.55, 0.53, 0.5), 2, 6, None, 0.2)
    elif kind == 'worn_paint':  # road marking: paint worn through to the asphalt in patches and along the wheel tracks
        m, nt, b = principled(kind, c or (0.85, 0.83, 0.75), 0.0, 0.6)
        n_ = nt.nodes.new('ShaderNodeTexNoise'); n_.inputs['Scale'].default_value = 3.0; n_.inputs['Detail'].default_value = 12; nt.links.new(tex_coord(nt, 1.0), n_.inputs['Vector'])
        rp = nt.nodes.new('ShaderNodeValToRGB'); e0, e1 = rp.color_ramp.elements; e0.position, e1.position = 0.42, 0.56
        e0.color, e1.color = (0.07, 0.07, 0.075, 1), (*(c or (0.85, 0.83, 0.75)), 1); nt.links.new(n_.outputs['Fac'], rp.inputs['Fac']); nt.links.new(rp.outputs['Color'], b.inputs['Base Color'])
    elif kind == 'puddle': m, nt, b = principled(kind, c or (0.02, 0.025, 0.03), 0.0, 0.12)  # standing water: a dark, slightly blurred mirror
    elif kind == 'cloud_sea':
        m, nt, b = principled(kind, (1, 1, 1), 0.0, 0.9)
        v = tex_coord(nt, spec.get('world', {}).get('cloud_scale', 0.004)); n = nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Detail'].default_value = 12; n.inputs['Roughness'].default_value = 0.6
        nt.links.new(v, n.inputs['Vector'])
        ramp = nt.nodes.new('ShaderNodeValToRGB'); e0, e1 = ramp.color_ramp.elements
        e0.position, e1.position = 0.5, 0.62; e0.color, e1.color = (0.02, 0.09, 0.22, 1), (0.95, 0.96, 0.98, 1)
        nt.links.new(n.outputs['Fac'], ramp.inputs['Fac']); nt.links.new(ramp.outputs['Color'], b.inputs['Base Color'])
    else:
        m, nt, b = principled(kind, c or (0.7, 0.7, 0.7), 0.0, 0.5)
    if kind in MATERIAL_TEX and spec.get('textures', True): photo_tex(nt, b, *MATERIAL_TEX[kind], c)
    return m

# photo textures (CC0 Poly Haven, scripts/blender/assets.json tex_*): kind -> (texture set, metres per tile, tint).
# Box-mapped in object space; the procedural look stays when the set is not downloaded or spec "textures": false.
MATERIAL_TEX = {'asphalt': ('tex_asphalt', 3.0, None), 'concrete': ('tex_concrete', 2.5, None), 'rock': ('tex_rock', 6.0, None),
                'wood': ('tex_wood', 1.2, None), 'dark_wood': ('tex_wood', 1.2, (0.15, 0.15, 0.15)),
                'rust': ('tex_rust', 1.5, None), 'brick': ('tex_brick', 2.0, None), 'corrugated': ('tex_corrugated', 2.0, None),
                'painted_steel': ('tex_paint_metal', 1.5, None), 'stone': ('tex_stone', 2.5, None), 'flagstone': ('tex_flagstone', 3.0, None),
                'plaster': ('tex_plaster', 3.0, None), 'paving': ('tex_paving', 2.0, None)}  # grass: tex_grass tiled visibly over km-wide terrain, kept procedural

def photo_tex(nt, b, name, tile, tint, c):
    d = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cache', name)
    if not os.path.exists(os.path.join(d, 'diff.jpg')): return
    k = spec.get('tex_scale', 1.0) / tile; v = tex_coord(nt, k); L = nt.links.new
    def img(f, color=True):
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = bpy.data.images.load(os.path.join(d, f), check_existing=True)
        if not color: t.image.colorspace_settings.name = 'Non-Color'
        t.projection = 'BOX'; t.projection_blend = 0.25; L(v, t.inputs['Vector']); return t
    col = img('diff.jpg')
    tn = tint or (c if name in ('tex_asphalt', 'tex_concrete') else None)
    if name == 'tex_plaster' and c:  # plaster keeps its colour: the photo gives the grain, the spec the paint
        mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs['Factor'].default_value = 1.0
        L(col.outputs['Color'], ms(mx.inputs, 'A')); ms(mx.inputs, 'B').default_value = (*(min(1.0, x * 1.4) for x in c), 1)
        L(ms(mx.outputs, 'Result'), b.inputs['Base Color']); L(img('rough.jpg', False).outputs['Color'], b.inputs['Roughness'])
        nm = nt.nodes.new('ShaderNodeNormalMap'); nm.inputs['Strength'].default_value = 0.8; L(img('nor.jpg', False).outputs['Color'], nm.inputs['Color']); L(nm.outputs['Normal'], b.inputs['Normal']); return  # spec colours tune brightness of floors; grass/rock colours were tuned for the procedural look
    if tn:
        mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs['Factor'].default_value = 1.0
        L(col.outputs['Color'], ms(mx.inputs, 'A'))
        g_ = min(2.0, sum(tn) / 3 / 0.4); ms(mx.inputs, 'B').default_value = (g_, g_, g_, 1); L(ms(mx.outputs, 'Result'), b.inputs['Base Color'])  # brightness only: keep the photo's own hue
    else: L(col.outputs['Color'], b.inputs['Base Color'])
    L(img('rough.jpg', False).outputs['Color'], b.inputs['Roughness'])
    nm = nt.nodes.new('ShaderNodeNormalMap'); nm.inputs['Strength'].default_value = 0.8; L(img('nor.jpg', False).outputs['Color'], nm.inputs['Color']); L(nm.outputs['Normal'], b.inputs['Normal'])

def screen_material(path, glow=3.0):
    """A device screen: the PNG as emission (reads in a dark room) over a glossy black glass."""
    m, nt, b = principled('screen', (0.01, 0.01, 0.01), 0.0, 0.05)
    if path and os.path.exists(path):
        im = nt.nodes.new('ShaderNodeTexImage'); im.image = bpy.data.images.load(os.path.abspath(path)); im.extension = 'EXTEND'
        nt.links.new(im.outputs['Color'], b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = glow
    else: print('screen image missing:', path)
    return m

def smoke_material(density=0.6, color=(0.35, 0.35, 0.36)):
    """Rising smoke column for a cylinder: noise-shaped density that fades out at the sides and top; W is keyed so it churns."""
    m = bpy.data.materials.new('smoke'); m.use_nodes = True; nt = m.node_tree; L = nt.links.new; N = nt.nodes.new
    nt.nodes.remove(nt.nodes['Principled BSDF']); out = nt.nodes['Material Output']
    vol = N('ShaderNodeVolumePrincipled'); vol.inputs['Color'].default_value = (*color, 1)
    tc = N('ShaderNodeTexCoord'); n = N('ShaderNodeTexNoise'); n.noise_dimensions = '4D'; n.inputs['Scale'].default_value = 0.035; n.inputs['Detail'].default_value = 5
    n.inputs['Roughness'].default_value = 0.45; L(tc.outputs['Object'], n.inputs['Vector']);  # object space in metres: ~30 m billows
    vol.inputs['Anisotropy'].default_value = 0.3; n.inputs['W'].default_value = 0; n.inputs['W'].keyframe_insert('default_value', frame=1)
    n.inputs['W'].default_value = 3; n.inputs['W'].keyframe_insert('default_value', frame=2400)
    sp = N('ShaderNodeSeparateXYZ'); L(tc.outputs['Generated'], sp.inputs['Vector'])
    # radial falloff from the axis (generated x,y in 0..1) and fade toward the top
    cx = N('ShaderNodeMath'); cx.operation = 'SUBTRACT'; cx.inputs[1].default_value = 0.5; L(sp.outputs['X'], cx.inputs[0])
    cy = N('ShaderNodeMath'); cy.operation = 'SUBTRACT'; cy.inputs[1].default_value = 0.5; L(sp.outputs['Y'], cy.inputs[0])
    cb = N('ShaderNodeCombineXYZ'); L(cx.outputs[0], cb.inputs['X']); L(cy.outputs[0], cb.inputs['Y'])
    ln = N('ShaderNodeVectorMath'); ln.operation = 'LENGTH'; L(cb.outputs['Vector'], ln.inputs[0])
    rad = N('ShaderNodeMapRange'); rad.inputs['From Min'].default_value, rad.inputs['From Max'].default_value = 0.5, 0.1; L(ln.outputs['Value'], rad.inputs['Value'])
    top = N('ShaderNodeMapRange'); top.inputs['From Min'].default_value, top.inputs['From Max'].default_value = 1.0, 0.3; L(sp.outputs['Z'], top.inputs['Value'])
    m1 = N('ShaderNodeMath'); m1.operation = 'MULTIPLY'; L(rad.outputs['Result'], m1.inputs[0]); L(top.outputs['Result'], m1.inputs[1])
    nn = N('ShaderNodeMapRange'); nn.inputs['From Min'].default_value, nn.inputs['From Max'].default_value = 0.42, 0.7; L(n.outputs['Fac'], nn.inputs['Value'])
    m2 = N('ShaderNodeMath'); m2.operation = 'MULTIPLY'; L(m1.outputs[0], m2.inputs[0]); L(nn.outputs['Result'], m2.inputs[1])
    m3 = N('ShaderNodeMath'); m3.operation = 'MULTIPLY'; m3.inputs[1].default_value = density; L(m2.outputs[0], m3.inputs[0])
    L(m3.outputs[0], vol.inputs['Density']); L(vol.outputs['Volume'], out.inputs['Volume'])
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
    def dots(self, m, pts, r, flat=1.0, segs=8):
        """Many small low-poly spheres (rivet heads) at once, built vertex by vertex: per-dot bmesh.ops / sphere() calls scan the whole mesh
        each time (O(n^2): 80 s for an airliner's rivets)."""
        before = set(self.bm.faces); V, F = self.bm.verts.new, self.bm.faces.new
        unit = [(math.cos(e) * math.cos(a), math.cos(e) * math.sin(a), math.sin(e) * flat) for e in (1.05, 0.0, -1.05) for a in (2 * math.pi * k / segs for k in range(segs))]
        for p in pts:
            top, bot = V((p[0], p[1], p[2] + r * flat)), V((p[0], p[1], p[2] - r * flat))
            rg = [V((p[0] + r * u[0], p[1] + r * u[1], p[2] + r * u[2])) for u in unit]
            for k in range(segs):
                n = (k + 1) % segs; F((top, rg[k], rg[n]))
                for j in (0, 1): F((rg[j * segs + k], rg[(j + 1) * segs + k], rg[(j + 1) * segs + n], rg[j * segs + n]))
                F((bot, rg[2 * segs + n], rg[2 * segs + k]))
        return self._tag(before, m, True)
    def ico(self, m, r, subdiv, mtx=Matrix()):
        before = set(self.bm.faces)
        bmesh.ops.create_icosphere(self.bm, subdivisions=subdiv, radius=r, matrix=mtx)
        return self._tag(before, m, True)
    def torus(self, m, R, r, mtx=Matrix(), segs=64, rsegs=16):
        pts = [(R * math.cos(2 * math.pi * i / segs), R * math.sin(2 * math.pi * i / segs), 0) for i in range(segs)]
        return self.sweep(m, pts, r, mtx, rsegs, closed=True)
    def sweep(self, m, pts, r, mtx=Matrix(), rsegs=12, closed=False, r1=None, smooth=True):
        """Tube of radius r along a polyline (springs, rings, wires); r1 = radius at the last point (tapered claws, crack tips)."""
        before = set(self.bm.faces); rings = []; n = len(pts); r0 = r
        for i, p in enumerate(pts):
            if r1 is not None: r = r0 + (r1 - r0) * i / max(1, n - 1)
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
        return self._tag(before, m, smooth)
    def screen(self, m, w, h, mtx=Matrix()):
        """One quad in the XZ plane facing -Y, UV-mapped 0..1 (device screens)."""
        uv = self.bm.loops.layers.uv.verify(); before = set(self.bm.faces)
        vs = [self.bm.verts.new(mtx @ Vector(p)) for p in ((-w / 2, 0, -h / 2), (w / 2, 0, -h / 2), (w / 2, 0, h / 2), (-w / 2, 0, h / 2))]
        f = self.bm.faces.new(vs)
        for loop, c in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))): loop[uv].uv = c
        self._tag(before, m, False); return f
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

def strip(mb, m, prof, x0, x1):
    """A surface: profile [(y, z), ...] extruded along X from x0 to x1 (cycloramas, corrugated walls)."""
    before = set(mb.bm.faces); V = mb.bm.verts.new
    rows = [[V((x, y, z)) for (y, z) in prof] for x in (x0, x1)]
    for j in range(len(prof) - 1): mb.bm.faces.new((rows[0][j], rows[1][j], rows[1][j + 1], rows[0][j + 1]))
    return mb._tag(before, m, True)

def terrain(mb, m_lo, m_hi, w, d, amp, back, n=64):
    """Rolling ground w x d (centred, top near z = 0) with fractal noise; rises by `back` towards +Y. Faces above amp*0.6 take m_hi (rock)."""
    from mathutils import noise
    V = mb.bm.verts.new; before = set(mb.bm.faces); grid = []
    for i in range(n + 1):
        row = []
        for j in range(n + 1):
            x, y = (i / n - 0.5) * w, (j / n - 0.5) * d; flat = max(0.0, 1 - (x * x + y * y) ** 0.5 / (min(w, d) * 0.12))  # flat pad in the middle
            h = noise.fractal(Vector((x / w * 6, y / d * 6, 0.3)), 0.7, 2.0, 6) * amp * (1 - flat) + back * max(0.0, y / (d / 2)) ** 2
            row.append(V((x, y, h)))
        grid.append(row)
    for i in range(n):
        for j in range(n): mb.bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
    new = mb._tag(before, m_lo, True); hi = mb.slot(m_hi)
    for f in new:
        if f.calc_center_median().z > amp * 0.6: f.material_index = hi

def stage_mesh(mb, o, s):
    """Somewhere for the scene to stand (no floating in the sky): floor top at z = 0, centred on the origin, backdrop towards +Y.
    size [w, d] = the acting area; the set dressing scales with it. Presets: studio, workshop, hangar, runway, street, mountain, cave.
    The lighting rig (key, rim, fill) is added by the object loop (STAGE_LIGHT)."""
    w = s[0]; d = s[1] if len(s) > 1 else w; kind = o.get('preset', 'studio'); c = o.get('color')
    def floor(m, size, mtx):  # the walkable slab: a separate clean box when it needs holes (booleans on the whole set mesh break)
        if o.get('holes'): STAGE_FLOOR[o['id']] = (m, size, mtx)
        else: mb.box(m, size, mtx)
    if kind == 'studio':  # seamless cyclorama: the floor curves up into a back wall (product-shot look, no horizon)
        # coloured gradient sweep (deep floor -> lighter wall, in bands up the curve) under a round white display plinth the props stand on
        # (the flat grey void read as "plain gray background, no objects" to the vision check: s3-parfume 12-01)
        R = d * 0.4; ph = w * 0.035; lo = c or (0.07, 0.1, 0.17); hi = tuple(min(1, v * 3.2 + 0.08) for v in lo)
        yo = max(0, w * 0.55 - (d / 2 - R))  # the curve starts behind the plinth (it cut the disc in half)
        prof = [(-d * 2, -ph)] + [(yo + d / 2 - R + R * math.sin(a * math.pi / 32), R - R * math.cos(a * math.pi / 32) - ph) for a in range(17)] + [(yo + d / 2, d * 2.5)]
        for k in range(len(prof) - 1):
            u = k / (len(prof) - 2); strip(mb, mat('paint_white', tuple(a + (b - a) * u for a, b in zip(lo, hi))), prof[k:k + 2], -w * 2, w * 2)
        mb.cyl(mat('paint_white', (0.86, 0.86, 0.85)), w * 0.5, ph, T(0, 0, -ph / 2), segs=96)
        mb.torus(mat('gold'), w * 0.5, ph * 0.12, T(0, 0, -ph * 0.12), segs=96, rsegs=8)  # thin brass edge catches the rim light
    elif kind == 'lab':  # bright lab / vanity counter (props stand on its top at z = 0): pale worktop, dark cabinet front, white tiled wall,
        # a glass shelf of tinted bottles with gold / black caps; everyday-object topics (perfume, chemistry, cosmetics) get a real place
        t = w * 0.04; by = d * 0.75; H = w * 1.3; ts = w * 0.12
        W4 = w * 4  # wide enough that a wide shot never sees past the wall's end
        floor(mat('paint_white', c or (0.84, 0.82, 0.78)), [W4, d * 1.4 + by, t], T(0, (by - d * 0.7) / 2, -t / 2))
        mb.box(mat('dark_wood', (0.16, 0.1, 0.07)), [W4, t, w * 0.9], T(0, -d * 0.7 + t * 0.6, -t - w * 0.45))
        mb.box(mat('paint_white', (0.42, 0.43, 0.44)), [W4, t * 0.5, H], T(0, by + t * 0.3, H / 2))  # grout
        tile = mat('paint_white', (0.9, 0.92, 0.93))
        for i in range(int(W4 / ts)):
            for j in range(int(H / ts)): mb.box(tile, [ts * 0.95, t * 0.2, ts * 0.95], T(-W4 / 2 + ts * (i + 0.5), by, ts * (j + 0.5)))
        sz = w * 0.45; sy = by - d * 0.1
        mb.box(mat('glass'), [w * 1.6, d * 0.18, t * 0.3], T(0, sy, sz))
        for x in (-w * 0.7, w * 0.7): mb.box(mat('gold'), [t * 0.3, d * 0.18, t * 1.2], T(x, sy, sz - t * 0.6))
        rr = random.Random(7); x = -w * 0.72
        while x < w * 0.72:
            br = rr.uniform(0.02, 0.045) * w; bh = rr.uniform(0.08, 0.2) * w; z0 = sz + t * 0.15
            col = rr.choice(((1, 0.6, 0.2), (0.55, 0.28, 0.1), (0.92, 0.95, 1), (0.45, 0.8, 0.6), (0.95, 0.55, 0.65), (0.4, 0.55, 0.95)))
            mb.cyl(mat('glass', col), br, bh, T(x, sy, z0 + bh / 2), segs=8 if rr.random() < 0.5 else 24, smooth=False)
            mb.cyl(mat('gold' if rr.random() < 0.5 else 'dark_metal'), br * 0.55, bh * 0.18, T(x, sy, z0 + bh * 1.09), segs=16)
            x += br * 2 + rr.uniform(0.015, 0.05) * w
        mb.box(mat('paint_white', (0.25, 0.25, 0.26)), [w * 8, d * 8, t], T(0, 0, -w * 0.95 - t))  # floor far below
    elif kind == 'office':  # a home-office desk by a window (props stand on its top at z = 0): walnut top, warm plaster wall, a window of soft
        # evening sky with a cross frame, a wall shelf of book spines and a framed picture (money / savings / paperwork topics get a real place)
        t = w * 0.04; by = d * 0.75; H = w * 2.5; W4 = w * 4  # tall: a wide shot never sees over the wall into the sky
        floor(mat('dark_wood', c or (0.3, 0.18, 0.1)), [W4, d * 1.4 + by, t], T(0, (by - d * 0.7) / 2, -t / 2))
        mb.box(mat('dark_wood', (0.18, 0.1, 0.06)), [W4, t, w * 0.9], T(0, -d * 0.7 + t * 0.6, -t - w * 0.45))  # desk front
        wall = mat('plaster', (0.78, 0.7, 0.6)); wx, ww, wh, wz = -w * 0.55, w * 0.7, w * 0.6, w * 0.25
        for x0, x1 in ((-W4 / 2, wx - ww / 2), (wx + ww / 2, W4 / 2)): mb.box(wall, [x1 - x0, t, H], T((x0 + x1) / 2, by, H / 2))
        mb.box(wall, [ww, t, wz], T(wx, by, wz / 2)); mb.box(wall, [ww, t, H - wz - wh], T(wx, by, (H + wz + wh) / 2))
        mb.box(mat('lamp', (1.0, 0.82, 0.62)), [ww, t * 0.2, wh], T(wx, by + t * 2, wz + wh / 2))  # the evening sky through the glass
        fr = mat('paint_white', (0.92, 0.9, 0.85))
        for sx in (-0.5, 0, 0.5): mb.box(fr, [t * 0.7, t * 1.4, wh], T(wx + sx * ww, by - t * 0.2, wz + wh / 2))
        for sz in (0, 0.5, 1): mb.box(fr, [ww + t * 0.7, t * 1.4, t * 0.7], T(wx, by - t * 0.2, wz + sz * wh))
        sx0, sz = w * 0.05, w * 0.62; mb.box(mat('dark_wood', (0.25, 0.15, 0.08)), [w * 0.8, d * 0.16, t * 0.5], T(sx0 + w * 0.4, by - d * 0.08, sz))
        rr = random.Random(11); x = sx0 + w * 0.03
        while x < sx0 + w * 0.6:  # book spines
            bw = rr.uniform(0.018, 0.035) * w; bh = rr.uniform(0.12, 0.2) * w
            col = rr.choice(((0.45, 0.08, 0.06), (0.1, 0.2, 0.35), (0.12, 0.28, 0.16), (0.55, 0.42, 0.2), (0.15, 0.12, 0.1), (0.6, 0.55, 0.45)))
            mb.box(mat('velvet', col), [bw, d * 0.12, bh], T(x + bw / 2, by - d * 0.08, sz + t * 0.25 + bh / 2)); x += bw + rr.uniform(0.001, 0.006) * w
        mb.box(mat('dark_wood', (0.12, 0.08, 0.05)), [w * 0.3, t * 0.4, w * 0.22], T(w * 0.75, by - t * 0.5, w * 0.35))  # picture frame
        mb.box(mat('paint_blue', (0.35, 0.5, 0.42)), [w * 0.26, t * 0.2, w * 0.18], T(w * 0.75, by - t * 0.75, w * 0.35))  # a green landscape in it
        mb.box(mat('dark_wood', (0.14, 0.09, 0.06)), [w * 8, d * 8, t], T(0, 0, -w * 0.95 - t))  # floor far below
    elif kind == 'workshop':  # wooden workbench with a pegboard wall and a tool shelf behind
        t = w * 0.05; wood = mat('wood', (0.5, 0.33, 0.18)); ply = mat('paint_white', c or (0.55, 0.45, 0.32))  # painted hardboard: wood grain at this scale read as sponge
        floor(wood, [w * 1.6, d * 1.2, t], T(0, d * 0.1, -t / 2))
        for x in (-w * 0.75, w * 0.75): mb.box(wood, [t * 1.5, t * 1.5, w * 0.8], T(x, -d * 0.4, -t - w * 0.4))
        mb.box(ply, [w * 2.4, t * 0.5, w * 1.1], T(0, d * 0.7, w * 0.55 - t))
        for i in range(-4, 5):  # pegboard holes rows read as texture
            for j in range(1, 8): mb.cyl(mat('dark_metal', (0.05, 0.04, 0.03)), w * 0.006, t * 0.1, T(i * w * 0.12, d * 0.7 - t * 0.26, j * w * 0.12) @ RX(90), segs=8)
        mb.box(wood, [w * 1.4, d * 0.18, t * 0.4], T(w * 0.2, d * 0.6, w * 0.62))  # shelf
        for k, col in enumerate(((0.7, 0.08, 0.05), (0.08, 0.25, 0.6), (0.9, 0.6, 0.05))):
            mb.box(mat('plastic_yellow', col), [w * 0.16, d * 0.14, w * 0.09], T(w * (k * 0.2), d * 0.6, w * 0.67))
        mb.box(mat('concrete', (0.3, 0.29, 0.28)), [w * 6, d * 6, t], T(0, 0, -w * 0.8 - t * 1.5))  # floor far below
    elif kind == 'hangar':  # polished concrete floor with safety lines, corrugated back wall, roof trusses, lamp strips
        floor_m = mat('concrete', c or (0.26, 0.27, 0.28)); H = w * 0.9
        floor(floor_m, [w * 4, d * 7, w * 0.02], T(0, -d, -w * 0.01))  # runs far towards the camera: wide shots stand well back
        for y in (-d * 0.55, d * 0.55): mb.box(mat('plastic_yellow'), [w * 3, w * 0.025, w * 0.002], T(0, y, 0.0005 * w))
        wall = mat('paint_white', (0.32, 0.36, 0.4)); by = d * 1.6  # back wall close behind the props (at 2.5 d the wide was half empty floor)
        for i in range(-60, 61):  # corrugation: alternating vertical slats
            mb.box(wall, [w * 0.034, w * 0.012, H], T(i * w * 0.033, by + (w * 0.012 if i % 2 else 0), H / 2))
        for i in range(-6, 7):  # a row of high, cold clerestory windows (the hangar's light mood: cool daylight from above)
            mb.box(mat('lamp', (0.62, 0.76, 1.0)), [w * 0.32, w * 0.01, H * 0.16], T(i * w * 0.4, by - w * 0.012, H * 0.8))
        for sx in (-1, 1):  # side walls: the open end showed sky and sea
            mb.box(mat('corrugated', (0.3, 0.33, 0.37)), [w * 0.02, by + d * 4, H], T(sx * w * 1.6, (by - d * 4) / 2, H / 2))
        rack, steel_, crate_ = mat('painted_steel', (0.12, 0.22, 0.42)), mat('dark_metal'), [mat('wood', (0.5, 0.36, 0.2)), mat('painted_steel', (0.45, 0.42, 0.12)), mat('corrugated')]
        for k, x in enumerate((-w * 1.05, -w * 0.4, w * 0.4, w * 1.05)):  # pallet racks along the back wall: parts boxes fill the background of a wide
            rw, rd, rh = min(w * 0.55, 2.2), min(d * 0.22, 0.6), min(H * 0.62, 2.4); y0 = by - rd / 2 - 0.1  # real metres: next to an airliner a 40 m rack read as a building
            for px in (-rw / 2, rw / 2):
                for py in (-rd / 2, rd / 2): mb.box(rack, [rw * 0.027, rw * 0.027, rh], T(x + px, y0 + py, rh / 2))
            for j in range(3):
                z = rh * (0.08 + j * 0.42); mb.box(steel_, [rw, rd, rw * 0.018], T(x, y0, z))
                for n in range(2 + (k + j) % 2):  # 2-3 boxes per shelf, varied
                    bw = rw / 3.4; bh = rh * (0.22 + 0.08 * ((k + j + n) % 3))
                    mb.box(crate_[(k + j + n) % 3], [bw, rd * 0.8, bh], T(x - rw / 2 + bw * 0.7 + n * bw * 1.1, y0, z + rw * 0.009 + bh / 2))
        for i in range(-4, 5):  # trusses + lamp strips
            mb.box(mat('dark_metal'), [w * 0.04, d * 5, w * 0.06], T(i * w * 0.45, d * 0.5, H)); mb.box(mat('lamp'), [w * 0.02, d * 3, w * 0.01], T(i * w * 0.45 + w * 0.2, d * 0.5, H - w * 0.04))
    elif kind == 'runway':  # dark asphalt strip with centre dashes and edge lights in grass; sky beyond
        asph = mat('asphalt', c); paint = mat('paint_white', (0.85, 0.85, 0.82))
        mb.box(mat('grass'), [w * 12, d * 12, w * 0.01], T(0, 0, -w * 0.006))
        floor(asph, [w * 12, d * 1.2, w * 0.01], T(0, 0, -w * 0.004))
        for i in range(-12, 13): mb.box(paint, [w * 0.25, d * 0.03, w * 0.002], T(i * w * 0.5, 0, w * 0.0015))
        for sy in (-1, 1):
            mb.box(paint, [w * 12, d * 0.02, w * 0.002], T(0, sy * d * 0.55, w * 0.0015))
            for i in range(-6, 7): mb.sphere(mat('lamp', (1, 0.85, 0.5)), w * 0.008, T(i * w, sy * d * 0.62, w * 0.008), segs=8)
    elif kind == 'street':  # a real-size city street (metres): worn asphalt road with patches, cracks, puddles and worn lane paint, granite
        # kerbs, paved sidewalks, a row of brick / plaster facades with shopfronts, street lamps; props stand in the near lane (y = 0)
        R = max(3.6, d * 0.5); X = max(40.0, w * 6); D = max(3.4, w * 0.45); rr = random.Random(3)
        asph = mat('asphalt', c); floor(asph, [X * 2, R * 2, D], T(0, 0, -D / 2))  # deep: a cutaway shows the ground around a shaft
        paint = mat('worn_paint'); patch = mat('asphalt', (0.035, 0.035, 0.04)); crack = mat('crack', (0.015, 0.015, 0.015)); pud = mat('puddle')
        for i in range(-int(X / 6), int(X / 6) + 1): mb.box(paint, [3.0, 0.14, 0.004], T(i * 6.0, -R * 0.42, 0.002))     # centre dashes in front of the props
        for sy in (-1, 1): mb.box(paint, [X * 2, 0.12, 0.004], T(0, sy * (R - 0.35), 0.002))                              # edge lines
        busy = lambda x, y: abs(x) < 3.5 and abs(y) < 1.6                                                                   # keep the props' patch of road clean
        for _ in range(9):
            x, y = rr.uniform(-X * 0.4, X * 0.4), rr.uniform(-R * 0.8, R * 0.8)
            if not busy(x, y): mb.box(patch, [rr.uniform(0.8, 2.5), rr.uniform(0.6, 1.6), 0.006], T(x, y, 0.003) @ RZ(rr.uniform(-8, 8)))
        for _ in range(0 if spec.get('toon') else 18):  # hairline cracks read as scribbles in the cartoon look
            x, y = rr.uniform(-X * 0.4, X * 0.4), rr.uniform(-R * 0.9, R * 0.9); pts = [(x, y, 0.002)]
            for _ in range(6): x += rr.uniform(-0.25, 0.4); y += rr.uniform(-0.2, 0.2); pts.append((x, y, 0.002))
            mb.sweep(crack, pts, 0.004, rsegs=4)
        for _ in range(6):  # puddles only in the far lane away from the props: a mirror in the foreground read as a white hole
            x, y = rr.choice((-1, 1)) * rr.uniform(4.5, X * 0.3), rr.uniform(R * 0.25, R * 0.8)
            mb.cyl(pud, 1.0, 0.004, T(x, y, 0.003) @ Matrix.Diagonal((rr.uniform(0.3, 0.9), rr.uniform(0.2, 0.45), 1, 1)), segs=24)
        kerb = mat('concrete', (0.62, 0.6, 0.57)); pav = mat('paving'); SW = 3.2
        for sy in (-1, 1):
            for i in range(int(X * 2)): mb.box(kerb, [0.98, 0.3, 0.3], T(-X + i + 0.5, sy * (R + 0.15), -0.15 + 0.14))           # granite kerb stones
            mb.box(pav, [X * 2, SW, 0.3], T(0, sy * (R + 0.3 + SW / 2), -0.15 + 0.14))                                            # paved sidewalk
            mb.box(mat('concrete', (0.3, 0.29, 0.27)), [X * 2, 30, 0.1], T(0, sy * (R + 0.3 + SW + 15), -0.05))
        fy = R + 0.3 + SW; x = -X
        cols = ((0.86, 0.78, 0.62), (0.78, 0.55, 0.42), (0.9, 0.86, 0.78), (0.62, 0.68, 0.7), (0.8, 0.66, 0.45))
        while x < X:
            bw = rr.uniform(6.5, 10.5); bh = rr.choice((10.5, 13.6, 16.7)); brick = rr.random() < 0.45
            STAGE_EXTRA.setdefault(o['id'], []).append({'id': f"{o['id']}_bld{int(x)}", 'part': 'facade', 'size': [bw, 10.0, bh], 'loc': [x + bw / 2, fy + 5.0, 0.14],
                'material': 'brick' if brick else 'plaster', 'seed': int(x * 7) & 0xffff, **({} if brick else {'color': rr.choice(cols)})})
            x += bw
        for i in range(-int(X / 12), int(X / 12) + 1):                                                                       # street lamps on the kerb side
            lx = i * 12.0 + 4; pole = mat('dark_metal', (0.05, 0.055, 0.06)); mb.cyl(pole, 0.07, 6.0, T(lx, R + 0.7, 3.14), segs=12)
            mb.box(pole, [1.2, 0.08, 0.08], T(lx - 0.6, R + 0.7, 6.1)); mb.box(mat('lamp', (1, 0.82, 0.55)), [0.45, 0.2, 0.06], T(lx - 1.1, R + 0.7, 6.03))
    elif kind == 'mountain':  # rolling rocky terrain rising to a ridge behind, pines scattered
        terrain(mb, mat('grass', (0.06, 0.1, 0.035)), mat('rock', (0.22, 0.2, 0.19)), w * 12, d * 12, w * 0.1, w * 1.2)
        rr = random.Random(5); wood = mat('wood', (0.25, 0.15, 0.08)); pine = mat('grass', (0.05, 0.12, 0.05))
        for _ in range(90):
            x, y = rr.uniform(-w * 4, w * 4), rr.uniform(-d * 1, d * 4)
            if abs(x) < w * 0.8 and abs(y) < d * 0.8: continue
            hh = min(w * 0.25, 20) * rr.uniform(0.6, 1.2); z0 = max(0.0, w * 1.2 * max(0.0, y / (d * 6)) ** 2) - hh * 0.05  # pines stay pine-sized (metres)
            mb.cyl(wood, hh * 0.03, hh * 0.3, T(x, y, z0 + hh * 0.15), segs=6)
            for k in range(3): mb.cyl(pine, hh * (0.22 - k * 0.05), hh * 0.45, T(x, y, z0 + hh * (0.35 + k * 0.2)), r2=0.0, segs=8)
    elif kind == 'cave':  # diorama cave: rock floor under a rock arch that covers the back and the roof, open towards the camera (-Y)
        rk = mat('rock', c or (0.36, 0.33, 0.3)); R = d * 0.75; zc = R * 0.3
        mb.box(rk, [w * 3, d * 1.6, w * 0.04], T(0, 0, -w * 0.02))
        strip(mb, rk, [(R * math.cos(math.radians(a)), zc + R * math.sin(math.radians(a))) for a in range(-25, 131, 6)], -w * 1.5, w * 1.5)
        for i in range(-4, 5): mb.box(mat('lamp', (1, 0.8, 0.55)), [w * 0.06, w * 0.03, w * 0.01], T(i * w * 0.35, R * 0.2, zc + R * 0.97))
    elif kind == 'space':  # outer space: no floor, a sphere of stars of mixed size and tint all round (any yaw sees stars), a faint Milky Way band
        rr = random.Random(5); R = w * 8; cols = ((1, 1, 1), (0.8, 0.88, 1), (1, 0.9, 0.75))
        for ci, col in enumerate(cols):
            pts = []
            for _ in range(900):
                z = rr.uniform(-1, 1); a = rr.uniform(0, 2 * math.pi); q = math.sqrt(1 - z * z)
                band = rr.random() < 0.35  # crowd a third of them into a tilted band
                if band: z = rr.gauss(0, 0.12); q = math.sqrt(max(0.0, 1 - z * z))
                pts.append((R * q * math.cos(a), R * q * math.sin(a), R * (z * 0.9 + q * math.cos(a) * 0.3 if band else z)))
            mb.dots(mat('lamp', col), pts, R * 0.0018 * (1.4 if ci == 0 else 1.0), segs=6)
    elif kind == 'room':  # interior corner (bedroom / kitchen / office): plank floor, back + left wall, a bright window, skirting
        H = w * 0.75; wall = mat('paint_white', c or (0.93, 0.8, 0.55)); fl_ = mat('wood', (0.55, 0.35, 0.2))
        floor(fl_, [w * 1.6, d * 2.4, w * 0.02], T(0, -d * 0.5, -w * 0.01))
        for i in range(-8, 9): mb.box(mat('dark_wood', (0.3, 0.18, 0.1)), [w * 1.6, w * 0.004, w * 0.001], T(0, i * w * 0.1, w * 0.0005))  # plank seams
        mb.box(wall, [w * 1.6, w * 0.04, H], T(0, d * 0.7, H / 2)); mb.box(wall, [w * 0.04, d * 2.4, H], T(-w * 0.8, -d * 0.5, H / 2))
        mb.box(mat('paint_white', (0.98, 0.98, 0.96)), [w * 1.6, w * 0.05, w * 0.05], T(0, d * 0.68, w * 0.025))                  # skirting
        mb.box(mat('lamp', (0.75, 0.9, 1.0)), [w * 0.34, w * 0.01, w * 0.28], T(w * 0.3, d * 0.68, H * 0.58))                    # window glow
        for x_ in (-0.17, 0, 0.17): mb.box(mat('paint_white', (0.98, 0.98, 0.96)), [w * 0.015, w * 0.02, w * 0.3], T(w * (0.3 + x_), d * 0.67, H * 0.58))
        mb.box(mat('paint_white', (0.98, 0.98, 0.96)), [w * 0.36, w * 0.02, w * 0.015], T(w * 0.3, d * 0.67, H * 0.58))
    elif kind == 'kitchen':  # medieval stone kitchen (real metres): flagstone floor, rough stone back wall with a hearth arch (fire inside,
        # timber lintel), a deep window, a plank shelf of clay jars, a short left wall, dark ceiling beams; the fire's point light is in stage_lights
        H, back, left, hx, hw, hh = kitchen_dims(w, d); st = mat('stone', c); t = 0.4; dw = mat('dark_wood'); x1 = -left; front = -8.0  # a closed room: no void in any shot
        floor(mat('flagstone'), [x1 - left + 2, back - front + 2, 0.1], T(0, (back + front) / 2, -0.05))
        for sx in (left - t / 2, x1 + t / 2): mb.box(st, [t, back - front, H], T(sx, (back + front) / 2, H / 2))  # side walls
        mb.box(mat('dark_wood', (0.08, 0.05, 0.03)), [x1 - left + 2 * t, back - front, 0.08], T(0, (back + front) / 2, H + 0.04))  # plank ceiling
        mb.box(st, [hx - hw / 2 - left, t, H], T((left + hx - hw / 2) / 2, back + t / 2, H / 2))                # back wall left of the hearth
        mb.box(st, [x1 - hx - hw / 2, t, H], T((hx + hw / 2 + x1) / 2, back + t / 2, H / 2))                   # ... right of it
        mb.box(st, [hw, t, H - hh], T(hx, back + t / 2, hh + (H - hh) / 2))                                   # above the opening
        mb.box(mat('stone', (0.06, 0.05, 0.045)), [hw, 0.2, hh], T(hx, back + t + 0.6, hh / 2))                # sooty back of the recess
        for sx in (-1, 1): mb.box(mat('stone', (0.1, 0.09, 0.08)), [0.05, 0.8, hh], T(hx + sx * hw / 2, back + t / 2 + 0.2, hh / 2))
        for sx in (-1, 1): mb.box(st, [0.32, 0.5, hh + 0.12], T(hx + sx * (hw / 2 + 0.16), back - 0.1, (hh + 0.12) / 2))  # stone jambs
        mb.box(mat('stone', (0.36, 0.32, 0.28)), [hw + 1.0, 0.5, 0.34], T(hx, back - 0.1, hh + 0.17))          # stone lintel (glossy timber mirrored the area light)
        mb.box(st, [hw + 0.7, 0.7, 0.1], T(hx, back - 0.1, 0.05))                                              # hearth stone
        wx = left + 0.9                                                                                       # deep window, cool daylight
        mb.box(mat('lamp', (0.62, 0.76, 1.0)), [0.55, 0.05, 0.85], T(wx, back + t * 0.6, H * 0.6))
        mb.box(st, [0.75, 0.3, 0.08], T(wx, back - 0.1, H * 0.6 - 0.46))
        for dx, dz, sw, sh in ((0, 0, 0.05, 0.85), (0, 0, 0.55, 0.05)): mb.box(dw, [sw, 0.06, sh], T(wx + dx, back + t * 0.5, H * 0.6 + dz))
        sx0, sx1 = left + 1.6, hx - hw / 2 - 0.55                                                              # plank shelf with clay jars
        if sx1 - sx0 > 0.6:
            rr = random.Random(12)
            for z in (1.25, 1.75):
                mb.box(dw, [sx1 - sx0, 0.32, 0.04], T((sx0 + sx1) / 2, back - 0.16, z))
                x = sx0 + 0.12
                while x < sx1 - 0.12:
                    jr = rr.uniform(0.06, 0.1); jh = rr.uniform(0.16, 0.3); jm = mat('terracotta', rr.choice(((0.55, 0.26, 0.14), (0.3, 0.33, 0.2), (0.62, 0.48, 0.25), (0.42, 0.2, 0.12))))
                    mb.sphere(jm, 1.0, T(x, back - 0.16, z + 0.02 + jh * 0.42) @ Matrix.Diagonal((jr, jr, jh * 0.42, 1)), segs=20)
                    mb.cyl(jm, jr * 0.5, jh * 0.2, T(x, back - 0.16, z + 0.02 + jh * 0.9), segs=16); x += jr * 2 + rr.uniform(0.04, 0.1)
            for sx in (sx0 + 0.05, sx1 - 0.05): mb.box(dw, [0.05, 0.05, 0.6], T(sx, back - 0.05, 1.45))
        for i in range(0, int((back - front) / 1.3)): mb.box(dw, [x1 - left, 0.22, 0.28], T(0, back - 0.3 - i * 1.3, H - 0.14))  # ceiling beams
        STAGE_EXTRA.setdefault(o['id'], []).append({'id': f"{o['id']}_fire", 'part': 'fire', 'radius': 0.3, 'loc': [hx, back + t / 2 + 0.2, 0.1]})
    elif kind == 'water':  # open water (river, harbour, sea): a wide water surface with soft wave bumps, a quay strip at the back
        wm = mat('water', c); mb.box(wm, [w * 14, d * 14, w * 0.02], T(0, 0, -w * 0.01))
        rr = random.Random(6)
        for _ in range(140): mb.sphere(wm, 1.0, T(rr.uniform(-w * 4, w * 4), rr.uniform(-d * 2, d * 5), 0) @ Matrix.Diagonal((w * 0.05, w * 0.012, w * 0.004, 1)), segs=12)
        mb.box(mat('concrete', (0.55, 0.53, 0.5)), [w * 14, d * 0.6, w * 0.08], T(0, d * 2.5, w * 0.02))
    else: raise SystemExit(f'unknown stage preset {kind}')

# key / rim / fill area lights per stage preset: (energy per w^2 for key, rim, fill; key colour; rim colour)
STAGE_FLOOR = {}  # stage id -> (material, size, matrix) of a floor slab that gets holes
STAGE_EXTRA = {}  # stage id -> part specs built as child objects (local loc)
STAGE_LIGHT = {'studio': (60, 80, 12, (1, 0.9, 0.78), (0.6, 0.75, 1)), 'lab': (50, 70, 14, (1, 0.93, 0.84), (0.7, 0.82, 1)),
               'office': (45, 50, 10, (1, 0.82, 0.6), (0.65, 0.75, 1)),  # warm desk-lamp key, cool window rim
               'workshop': (50, 60, 10, (1, 0.82, 0.6), (0.6, 0.72, 1)),
               'hangar': (18, 30, 5, (0.8, 0.88, 1), (0.62, 0.74, 1)),  # cold: the light is the high windows' daylight
               'runway': (10, 25, 0, (1, 0.9, 0.75), (0.7, 0.8, 1)),  # (was swallowed by the comment above: a runway stage threw KeyError)
               'street': (5, 20, 10, (1, 0.8, 0.6), (0.55, 0.68, 1)),  # weak key: the low sun casts the shadows, a cool sky fill lifts them
               'mountain': (8, 25, 0, (1, 0.85, 0.65), (0.6, 0.7, 1)),
               'cave': (40, 40, 10, (1, 0.78, 0.5), (0.5, 0.65, 1)), 'room': (45, 40, 14, (1, 0.9, 0.75), (0.7, 0.8, 1)),
               'water': (6, 0, 0, (1, 0.92, 0.8), (0.7, 0.8, 1)),  # no rim on water: its mirror image read as a white card
               'space': (30, 6, 0, (1, 0.98, 0.94), (0.45, 0.6, 1)),  # one hard white "sun" key from the side (day / night halves), a faint blue rim, no fill
               'kitchen': (12, 5, 3, (1, 0.72, 0.48), (0.55, 0.68, 1))}  # dim warm key + cool window rim; the hearth fire is the main light (key 30 drowned it)

def stage_lights(ob, o):
    w = o.get('size', [10])[0]; ek, er, ef, ck, cr = STAGE_LIGHT[o.get('preset', 'studio')]; k = o.get('light', 1.0)
    for name, pos, e, col, size in (('key', (-0.7, -0.9, 1.0), ek, ck, 0.6), ('rim', (0.8, 1.0, 0.7), er, cr, 0.4), ('fill', (1.0, -0.6, 0.35), ef, cr if o.get('preset') == 'street' else (1, 1, 1), 1.0)):
        if not e: continue
        ld = bpy.data.lights.new(f"{o['id']}_{name}", 'AREA'); ld.energy = e * w * w * k; ld.color = col; ld.size = w * size
        lo = bpy.data.objects.new(f"{o['id']}_{name}", ld); scene.collection.objects.link(lo); lo.parent = ob
        lo.location = Vector(pos) * w * 1.2
        if o.get('preset') == 'kitchen': lo.location = Vector({'key': (-2.2, -2.8, 2.9), 'rim': (2.6, 1.0, 2.7), 'fill': (2.8, -2.6, 1.6)}[name]); ld.size = 1.2  # inside the closed room
        lo.rotation_euler = (Vector((0, 0, 0.8)) - lo.location).to_track_quat('-Z', 'Y').to_euler() if o.get('preset') == 'kitchen' else (-lo.location).to_track_quat('-Z', 'Y').to_euler()
    if o.get('preset') == 'kitchen':  # firelight from the hearth: warm, flickering a little (keyed energy)
        H, back, left, hx, hw, hh = kitchen_dims(w, o.get('size', [w, w])[1] if len(o.get('size', [])) > 1 else w)
        ld = bpy.data.lights.new(f"{o['id']}_fire_light", 'POINT'); ld.color = (1, 0.5, 0.18); ld.shadow_soft_size = 0.35
        lo = bpy.data.objects.new(f"{o['id']}_fire_light", ld); scene.collection.objects.link(lo); lo.parent = ob; lo.location = (hx, back + 0.1, 0.6)
        rr = random.Random(2)
        for f in range(1, int(spec['beats'][-1]['end'] * FPS) + 2, 5): ld.energy = 260 * k * rr.uniform(0.8, 1.1); ld.keyframe_insert('energy', frame=f)  # 150 read as a lit room, not a hearth

def grip(t):
    """Where a hand holds tool spec t: (matrix in the tool's local space, handle radius)."""
    p, r, L = t['part'], t.get('radius', 0.5), t.get('length', 1.0)
    if p == 'hammer': return T(0, 0, L * 0.28) @ RZ(180), r * 1.0
    if p == 'rivet_gun': return T(r * 1.9, 0, L * 0.86) @ RY(68) @ RZ(180), r * 0.5
    if p == 'torch':
        a = 0.81; R_ = L * 0.9; e = Vector((-R_ * (1 - math.cos(a)), 0, r * 0.7 + L * 0.5 + R_ * math.sin(a))); dv = Vector((-math.sin(a), 0, math.cos(a)))
        return T(*(e + dv * L * 0.75)) @ dv.to_track_quat('Z', 'Y').to_matrix().to_4x4() @ RZ(180), r * 0.85
    if p == 'wrench': return T(L * 0.75, 0, 0) @ RY(90), r * 0.45
    if p in ('cylinder', 'nail', 'screw'): return T(0, 0, L * 0.5), r
    return Matrix(), r

# Parts. Axis conventions: long parts (nail, screw, rivet, cylinder, spring) run along local Z with the head at the top (z = length);
# sheets/boxes are centred; tube/rails/airplane run along X; door hinges at its local origin (x = 0) and spans +X.
def cabin_window(mb, x, y, z, r):
    """Rounded cabin window on the skin (y, z) of a fuselage along the X axis: dark glass in a thin grey frame ring, both on the skin normal."""
    n = Vector((0, y, z)).normalized(); tilt = math.copysign(math.degrees(math.atan2(z, abs(y))), y)
    m_ = lambda rr, d, c, q: mb.cyl(c, rr, d, T(x, *q) @ RX(tilt) @ Matrix.Diagonal((1, 1, 1.4, 1)) @ RX(90), segs=20)
    m_(r * 1.3, r * 0.2, mat('paint_white', (0.42, 0.43, 0.45)), (y, z)); m_(r, r * 0.5, mat('dark_glass'), (y - n.y * r * 0.1, z - n.z * r * 0.1))

def kitchen_dims(w, d):  # kitchen stage: wall height, back wall y, left wall x, hearth centre x / opening width / height (metres)
    return max(3.2, w * 0.45), max(1.4, d * 0.55), -max(5.0, w * 1.2), max(0.6, w * 0.2), 1.7, 1.45  # half width + front y=-8 mirrored in plan.ts (camera stays inside)

def balance_ends(L, tilt):  # (x, z) of the beam ends of a 'balance' of height L; + tilt = the -X pan sinks (planner mirrors this in plan.ts)
    h = L * 0.42; a = math.radians(tilt); return [(-h * math.cos(a), L * 0.95 - h * math.sin(a)), (h * math.cos(a), L * 0.95 + h * math.sin(a))]

def part_mesh(o):
    p = o['part']; mb = MB(); M = lambda k=None: mat(k or o.get('material', 'steel'), o.get('color'))
    s = o.get('size', [1, 1, 1]); r = o.get('radius', 0.5); L = o.get('length', 1.0)
    sz = lambda dflt: tuple((list(o['size']) + list(dflt))[:3]) if 'size' in o else dflt
    if p == 'box':
        mb.box(M(), s)
        if o.get('rivets'):  # skin panel: a rivet row along the top face's edges, `rivets` = pitch in world units (painted over: same material)
            sp = o['rivets']; hx, hy, zt = s[0] / 2 - sp * 0.9, s[1] / 2 - sp * 0.9, s[2] / 2; nx, ny = max(1, round(2 * hx / sp)), max(1, round(2 * hy / sp))
            pts = [(-hx + 2 * hx * i / nx, sy * hy) for i in range(nx + 1) for sy in (-1, 1)] + [(sx * hx, -hy + 2 * hy * j / ny) for j in range(1, ny) for sx in (-1, 1)]
            mb.dots(M(), [(x, y, zt) for x, y in pts], sp * 0.13, 0.4, 12)
    elif p == 'plane': mb.box(M(), [s[0], s[1], 0.001])
    elif p == 'cylinder': mb.cyl(M(), r, L, T(0, 0, L / 2), segs=o.get('segments', 48))
    elif p == 'cone': mb.cyl(M(), r, L, T(0, 0, L / 2), r2=0.0)
    elif p == 'sphere': mb.sphere(M(), r)
    elif p == 'torus': mb.torus(M(), r, o.get('thickness', r * 0.2))
    elif p == 'hex': mb.cyl(M(), r, L, T(0, 0, L / 2), segs=6, smooth=False)
    elif p == 'nail':  # common nail: 4-facet diamond point, round shank, grip grooves under a chamfered flat head
        mb.cyl(M(), r, L * 0.88, T(0, 0, L * 0.56), segs=32)                                  # shank
        mb.cyl(M(), 0.0, L * 0.12, T(0, 0, L * 0.06), r2=r * 1.02, segs=4, smooth=False)      # diamond point (tip at z=0)
        for i in range(3): mb.torus(M(), r * 1.0, r * 0.12, T(0, 0, L - r * (0.5 + 0.45 * i)), segs=24, rsegs=6)
        mb.cyl(M(), r * 2.6, r * 0.3, T(0, 0, L + r * 0.15), segs=40)                         # head
        mb.cyl(M(), r * 2.6, r * 0.14, T(0, 0, L + r * 0.37), r2=r * 2.25, segs=40)           # chamfered rim
    elif p == 'screw':  # threaded shank + hex head
        mb.cyl(M(), r * 0.85, L, T(0, 0, L / 2))
        n = int(L / (r * 0.5))
        for i in range(n): mb.torus(M(), r * 0.85, r * 0.16, T(0, 0, (i + 0.5) * L / n), segs=32, rsegs=8)
        mb.cyl(M(), r * 1.9, r * 1.3, T(0, 0, L + r * 0.65), segs=6, smooth=False)
    elif p == 'nut':  # hex nut with a threaded through hole (bevel on the spec rounds the corners)
        h = o.get('length', r * 0.9); ri = o.get('hole', r * 0.5); n4 = 4; V = mb.bm.verts.new; before = set(mb.bm.faces)
        hexp = [Vector((r * math.cos(math.pi / 3 * k), r * math.sin(math.pi / 3 * k), 0)) for k in range(6)]
        outer = [hexp[k // n4].lerp(hexp[(k // n4 + 1) % 6], (k % n4) / n4) for k in range(6 * n4)]
        inner = [Vector((ri * math.cos(2 * math.pi * k / (6 * n4)), ri * math.sin(2 * math.pi * k / (6 * n4)), 0)) for k in range(6 * n4)]
        o0, o1 = [V(q) for q in outer], [V(q + Vector((0, 0, h))) for q in outer]; i0, i1 = [V(q) for q in inner], [V(q + Vector((0, 0, h))) for q in inner]
        N_ = 6 * n4
        for k in range(N_):
            j = (k + 1) % N_
            for f in ((o0[k], o0[j], o1[j], o1[k]), (i0[j], i0[k], i1[k], i1[j]), (o1[k], o1[j], i1[j], i1[k]), (o0[j], o0[k], i0[k], i0[j])): mb.bm.faces.new(f)
        mb._tag(before, M(), False)
        for k in range(int(h / (ri * 0.35))): mb.torus(mat('dark_metal'), ri * 1.02, ri * 0.08, T(0, 0, (k + 0.5) * ri * 0.35), segs=24, rsegs=6)  # thread
    elif p == 'washer': mb.cyl(M(), r, r * 0.15, T(0, 0, r * 0.075))
    elif p == 'rivet':  # shank + head; head: round (dome) or flush (countersunk cone, top flush at z = L)
        mb.cyl(M(), r, L, T(0, 0, L / 2))
        if o.get('head', 'round') == 'flush': mb.cyl(M(), r, r * 1.0, T(0, 0, L - r * 0.5), r2=r * 2.0)
        else: mb.sphere(M(), r * 1.8, T(0, 0, L) @ Matrix.Diagonal((1, 1, 0.5, 1)))
    elif p == 'hammer':  # claw hammer: oval hickory handle along Z (knob at the bottom), forged head on top along X (polished face +X, claw -X)
        wd, hd, fc = mat('hickory'), mat(o.get('material', 'forged')), mat('chrome')
        mb.cyl(wd, r * 1.05, L, T(0, 0, L / 2) @ Matrix.Diagonal((1, 0.72, 1, 1)), r2=r * 0.82, segs=32)                 # handle (oval, tapers up)
        mb.cyl(wd, r * 1.15, r * 0.9, T(0, 0, r * 0.45) @ Matrix.Diagonal((1, 0.75, 1, 1)), r2=r * 1.05, segs=32)          # knob
        Z = L + r * 0.2
        mb.box(hd, [r * 2.6, r * 1.9, r * 3.0], T(0, 0, Z))                                                               # eye block
        mb.box(mat('dark_wood'), [r * 1.5, r * 1.2, r * 0.12], T(0, 0, Z + r * 1.52))                                    # handle end + wedge
        mb.cyl(hd, r * 1.15, r * 2.9, T(r * 2.7, 0, Z) @ RY(90), r2=r * 1.35, segs=32)                                    # neck
        mb.cyl(fc, r * 1.45, r * 0.55, T(r * 4.4, 0, Z) @ RY(90), r2=r * 1.3, segs=40)                                    # polished face
        for sy in (-1, 1):                                                                                               # split claw, curving down
            pts = [(-r * 1.2 - r * 4.2 * math.sin(a), sy * r * (0.28 + 0.25 * a), Z + r * 0.6 - r * 4.2 * (1 - math.cos(a))) for a in [i * 0.16 for i in range(8)]]
            mb.sweep(hd, pts, r * 0.62, rsegs=6, r1=r * 0.14, smooth=False)
    elif p == 'rivet_gun':  # pneumatic rivet hammer pointing down -Z (rivet set tip at z = 0): barrel, retainer spring, body, side grip, hose
        body = mat(o.get('material', 'plastic_yellow')); dm = mat('dark_metal'); ch = mat('chrome')
        mb.cyl(ch, r * 0.32, L * 0.1, T(0, 0, L * 0.05), r2=r * 0.42)                                                    # rivet set
        pts = [(r * 0.62 * math.cos(2 * math.pi * 5 * i / 160), r * 0.62 * math.sin(2 * math.pi * 5 * i / 160), L * (0.08 + 0.16 * i / 160)) for i in range(161)]
        mb.sweep(mat('steel'), pts, r * 0.07, rsegs=8)                                                                    # retainer spring
        mb.cyl(dm, r * 0.55, L * 0.55, T(0, 0, L * 0.375), segs=40)                                                       # barrel
        for k in range(4): mb.torus(ch, r * 0.56, r * 0.05, T(0, 0, L * (0.42 + 0.05 * k)), segs=40, rsegs=6)            # barrel grip rings
        mb.box(body, [r * 1.6, r * 1.3, L * 0.32], T(r * 0.15, 0, L * 0.8))                                              # body
        mb.cyl(dm, r * 0.62, L * 0.06, T(0, 0, L * 0.635), segs=40)                                                       # collar
        G = T(r * 1.9, 0, L * 0.86) @ RY(68)
        mb.box(body, [r * 0.85, r * 1.0, L * 0.42], G)                                                                   # grip
        mb.box(dm, [r * 0.25, r * 0.4, L * 0.1], T(r * 1.5, 0, L * 0.74) @ RY(68))                                       # trigger
        mb.cyl(mat('brass'), r * 0.2, L * 0.08, T(r * 3.75, 0, L * 0.94) @ RY(68), segs=6, smooth=False)                 # air fitting
        hose = [(r * 3.9 + r * 2.5 * math.sin(a), 0, L * 0.98 + r * 3.5 * (1 - math.cos(a))) for a in [i * 0.12 for i in range(14)]]
        mb.sweep(mat('rubber'), hose, r * 0.17, rsegs=12)                                                                 # air hose
    elif p == 'sparks':  # spray of glowing streaks from the origin (welding / grinding), radius r, o.count streaks
        for _ in range(o.get('count', 40)):
            a = rnd.uniform(0, 2 * math.pi); el = rnd.uniform(0.15, 1.2); ln = r * rnd.uniform(0.25, 1.0); d = Vector((math.cos(a) * math.cos(el), math.sin(a) * math.cos(el), math.sin(el)))
            s0 = d * r * rnd.uniform(0.05, 0.5)
            mb.sweep(M('hot'), [tuple(s0), tuple(s0 + d * ln)], o.get('thickness', r * 0.012), rsegs=4, r1=o.get('thickness', r * 0.012) * 0.3)
    elif p == 'shakelines':  # comic vibration marks ")))" left and right of the origin in the XZ plane (face -Y), r = inner radius
        th = o.get('thickness', r * 0.03)
        for sgn in (-1, 1):
            for k in range(3):
                R = r * (1 + 0.22 * k)
                pts = [(sgn * R * math.cos(math.radians(a)), 0, R * math.sin(math.radians(a))) for a in range(-30, 31, 5)]
                mb.sweep(M(), pts, th, rsegs=6)
    elif p == 'flowlines':  # force / stress lines along X in the XY plane, bending around a hole of half-size r at the origin
        # (`shape` square: sharp kinks that bunch at the corners; round: smooth arcs). Lines near the hole are pushed out to its edge and crowd there.
        th = o.get('thickness', r * 0.03); n = o.get('count', 12); sp = o.get('spacing', r * 0.5); sq = o.get('shape', 'square') == 'square'; g = r * 0.12
        def edge(x):  # how far a line must stay from the axis at this x
            if sq: return (r + g) if abs(x) <= r + g else (r + g) * math.exp(-((abs(x) - r - g) / (r * 0.25)) ** 2)
            return math.sqrt(max(0.0, (r + g) ** 2 - x * x)) if abs(x) < r + g else 0.0
        for k in range(n):
            y0 = (k - (n - 1) / 2) * sp; d = abs(y0); s = 1 if y0 > 0 else -1
            wv = o.get('wave', 0)  # wavy wisps (rising scent / vapour): a sine of this amplitude, two waves per line, each line out of phase
            pts = [(x, s * (d + edge(x) * max(0.0, 1 - d / (r * 3))) + wv * math.sin(4 * math.pi * x / L + k * 2.1), 0) for x in [L * (i / 120 - 0.5) for i in range(121)]]
            mb.sweep(M(), pts, th, rsegs=6)
            if o.get('heads', True): mb.cyl(M(), th * 3, th * 8, T(pts[-1][0] + th * 4, pts[-1][1], 0) @ RY(90), r2=0.0, segs=12)  # arrowhead: a direction, not a neon tube
    elif p == 'torch':  # MIG welding torch pointing down -Z (tip at z = 0): contact tip, copper nozzle, chrome gooseneck bending to -X, ribbed grip, hose
        z0 = r * 0.7; z1 = z0 + L * 0.5
        mb.cyl(mat('brass'), r * 0.22, r * 0.9, T(0, 0, r * 0.45), r2=r * 0.3, segs=16)                                   # contact tip
        mb.cyl(mat('copper'), r * 0.8, L * 0.5, T(0, 0, (z0 + z1) / 2), r2=r * 1.15, segs=40)                            # nozzle
        R_ = L * 0.9; neck = [(-R_ * (1 - math.cos(a)), 0, z1 + R_ * math.sin(a)) for a in [i * 0.09 for i in range(10)]]
        mb.sweep(mat('chrome'), neck, r * 0.5, rsegs=16)                                                                  # gooseneck
        e = Vector(neck[-1]); dv = (e - Vector(neck[-2])).normalized(); rotq = dv.to_track_quat('Z', 'Y').to_matrix().to_4x4()
        mb.cyl(mat('rubber'), r * 0.85, L * 1.3, T(*(e + dv * L * 0.65)) @ rotq, segs=32)                                # grip
        for k in range(6): mb.torus(mat('rubber'), r * 0.86, r * 0.1, T(*(e + dv * L * (0.2 + 0.18 * k))) @ rotq, segs=32, rsegs=6)
        h0 = e + dv * L * 1.3; hose = [tuple(h0 + dv * L * 1.2 * t + Vector((0, 0, -L * 0.6 * t * t))) for t in [i / 8 for i in range(9)]]
        mb.sweep(mat('rubber'), hose, r * 0.45, rsegs=12)                                                                 # hose
    elif p == 'bead':  # weld seam from the origin along +X (so "grow" follows the torch): flattened core + overlapping ripples
        F = Matrix.Diagonal((1, 1, 0.6, 1))
        mb.cyl(M(), r * 0.8, L, F @ T(L / 2, 0, 0) @ RY(90), segs=16)
        for i in range(int(L / (r * 0.6))): mb.sphere(M(), r, F @ T(r * 0.5 + i * r * 0.6, 0, 0) @ Matrix.Diagonal((0.55, 1, 1, 1)), segs=16)
    elif p == 'crack':  # jagged dark line along X, depth Z
        th = o.get('thickness', r * 0.25); D = Matrix.Diagonal((1, 1, o.get('depth', 4), 1))  # depth 1: a surface crack (a dark ridge, not a wall)
        ox = L / 2 if o.get('anchor') == 'start' else 0  # start: the crack runs from the origin along +X, so "grow" creeps out of a corner
        pts = [(x * L / 24 - L / 2 + ox, rnd.uniform(-r, r) * 0.6, 0) for x in range(25)]
        if ox: pts[0] = (0, 0, 0)
        glow = mat('hot', (1.0, 0.22, 0.04)) if o.get('glow') else None  # a red-hot core on top: the crack reads at phone size
        mb.sweep(M(), pts, th, D, rsegs=4, r1=th * 0.3 if ox else None)
        if glow: mb.sweep(glow, [(x, y, th * 0.7) for x, y, _ in pts], th * 0.4, D, rsegs=4, r1=th * 0.1 if ox else None)
        for _ in range(o.get('branches', 0)):  # side cracks forking off the main line, thinning to a point
            i = rnd.randrange(3, 22); x0, y0, _z = pts[i]; sy = rnd.choice((-1, 1)); bl = L * rnd.uniform(0.08, 0.2)
            bp = [(x0 + bl * t * rnd.uniform(0.6, 1.0), y0 + sy * bl * t * 0.8 + rnd.uniform(-r, r) * 0.2, 0) for t in [k / 5 for k in range(6)]]
            mb.sweep(M(), bp, th * 0.8, D, rsegs=4, r1=th * 0.15)
            if glow: mb.sweep(glow, [(x, y, th * 0.6) for x, y, _ in bp], th * 0.3, D, rsegs=4, r1=th * 0.05)
    elif p == 'spring':
        turns = o.get('turns', 6); wire = o.get('thickness', r * 0.12); n = int(turns * 32)
        pts = [(r * math.cos(2 * math.pi * turns * i / n), r * math.sin(2 * math.pi * turns * i / n), L * i / n) for i in range(n + 1)]
        mb.sweep(M(), pts, wire, rsegs=10)
    elif p == 'tube':  # hollow tunnel lining along X, inner radius r
        th = o.get('thickness', r * 0.08)
        mb.pipe(M(), r + th, r, L, RY(90))
        mb.box(mat('concrete'), [L, r * 1.6, th], T(0, 0, -r * 0.62))  # flat floor
        for i in range(o.get('windows', 0)):  # a fuselage section instead of a tunnel: cabin windows along both sides
            for sgn in (1, -1): cabin_window(mb, -L / 2 + (i + 0.5) * L / o['windows'], sgn * (r + th) * 0.982, r * 0.18, r * 0.07)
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
        if o.get('peak'):  # a peaked massif instead of a dome: height falls off as (1 - radius)^peak, ridged by noise
            from mathutils import noise
            for v in mb.bm.verts:
                if v.co.z > 0:
                    rho = min(1.0, math.hypot(v.co.x / (s[0] / 2), v.co.y / (s[1] / 2)))
                    v.co.z = s[2] * (1 - rho) ** o['peak'] * (0.75 + 0.5 * abs(noise.noise(v.co / (s[0] * 0.15))))
    elif p == 'airplane':  # airliner along +X (nose), wings along Y, ~L long
        # lofted fuselage (ogive nose, upswept tapered tail), cabin window row, swept tapered wings with dihedral, high-bypass engines
        # (nacelle, dark fan, spinner), swept fin and stabilisers. k = 1 m for a 38 m airliner.
        k = L / 38.0; w = mat('paint_white'); bl = mat('paint_blue', o.get('color')); dk = mat('dark_glass'); gr = mat('aluminium')
        R = 2.0 * k; x0, x1 = -19 * k, 19 * k
        def prof(t):  # t 0 (tail) .. 1 (nose): radius, centre z
            if t > 0.88: u = (1 - t) / 0.12; return R * math.sqrt(max(0.0, 1 - (1 - u) ** 2)) * 0.98 + 0.02 * R * u, -0.15 * R * (1 - u)
            if t < 0.28: u = t / 0.28; return R * (0.18 + 0.82 * (1 - (1 - u) ** 2)), 0.55 * R * (1 - u)
            return R, 0.0
        rings, n, segs = [], 40, 40
        for i in range(n + 1):
            t = i / n; rr, cz = prof(t); x = x0 + (x1 - x0) * t
            rings.append([mb.bm.verts.new((x, rr * math.cos(2 * math.pi * j / segs), cz + rr * math.sin(2 * math.pi * j / segs))) for j in range(segs)])
        before = set(mb.bm.faces)
        for i in range(n):
            for j in range(segs): mb.bm.faces.new((rings[i][j], rings[i][(j + 1) % segs], rings[i + 1][(j + 1) % segs], rings[i + 1][j]))
        mb.bm.faces.new(list(reversed(rings[0]))); mb._tag(before, w, True)
        for i in range(34):  # cabin windows, both sides
            for sgn in (1, -1): cabin_window(mb, -11 * k + i * 0.62 * k, sgn * R * math.cos(math.asin(0.35)), 0.35 * R, 0.12 * k)
        # skin detail (refs C close-ups): panel seams (frame stations every 2.4 m) with rivet rings, rivet rows along the window belt
        seam = mat('paint_white', (0.5, 0.51, 0.53)); xs = [-8 * k + i * 2.4 * k for i in range(10)]
        for x in xs: mb.torus(seam, R * 1.0015, 0.008 * k, T(x, 0, 0) @ RY(90), segs=64, rsegs=4)
        ring = [(x + 0.09 * k, R * math.cos(2 * math.pi * j / 56), R * math.sin(2 * math.pi * j / 56)) for x in xs for j in range(56)]
        belt = [(-11.5 * k + i * 0.25 * k, sgn * R * math.cos(a), R * math.sin(a)) for i in range(90) for sgn in (1, -1)
                for a in (math.asin((0.35 * R + dz * k) / R) for dz in (-0.42, 0.42))]
        mb.dots(w, ring + belt, 0.022 * k)
        mb.box(dk, [0.9 * k, 2.4 * k, 0.35 * k], T(16.9 * k, 0, 0.55 * R) @ RY(22))  # cockpit glazing
        def slab(m, le0, c0, le1, c1, p0, p1, th, axis='z'):  # tapered wing slab between root point p0 and tip point p1 (leading-edge x given)
            q = []
            for (le, c, p) in ((le0, c0, p0), (le1, c1, p1)):
                for dx in (0, -c):
                    for s in (-1, 1):
                        off = Vector((0, 0, s * th / 2)) if axis == 'z' else Vector((0, s * th / 2, 0))
                        q.append(mb.bm.verts.new(Vector((le + dx, p[1], p[2])) + off))
            b4 = set(mb.bm.faces); a, b_, c_, d, e, f, g, h = q
            for fc in ((a, c_, d, b_), (e, f, h, g), (a, b_, f, e), (c_, g, h, d), (a, e, g, c_), (b_, d, h, f)): mb.bm.faces.new(fc)
            mb._tag(b4, m, False)
        for sgn in (1, -1):
            slab(w, 3.5 * k, 6.5 * k, -5.5 * k, 1.6 * k, (0, sgn * 1.5 * k, -1.0 * k), (0, sgn * 17 * k, 0.4 * k), 0.45 * k)          # wing
            slab(w, -14.2 * k, 3.2 * k, -18.2 * k, 1.2 * k, (0, sgn * 0.8 * k, 0.6 * k), (0, sgn * 6.5 * k, 1.0 * k), 0.22 * k)       # stabiliser
            ex, ey, ez = 3.6 * k, sgn * 5.8 * k, -2.0 * k
            mb.pipe(w, 1.3 * k, 1.12 * k, 4.2 * k, T(ex, ey, ez) @ RY(90), segs=40)                                                    # nacelle
            mb.cyl(mat('dark_metal'), 1.12 * k, 0.1 * k, T(ex + 1.4 * k, ey, ez) @ RY(90), segs=40)                                    # fan face
            mb.cyl(mat('chrome'), 0.38 * k, 0.8 * k, T(ex + 1.5 * k, ey, ez) @ RY(90), r2=0.0, segs=24)                               # spinner
            mb.cyl(gr, 0.6 * k, 1.4 * k, T(ex - 2.6 * k, ey, ez) @ RY(-90), r2=0.3 * k, segs=24)                                       # exhaust cone
            mb.box(w, [3.0 * k, 0.35 * k, 1.0 * k], T(ex - 0.2 * k, ey, ez + 1.2 * k))                                                # pylon
        slab(bl, -13.0 * k, 5.0 * k, -18.3 * k, 2.0 * k, (0, 0, 1.4 * k), (0, 0, 8.2 * k), 0.3 * k, axis='y')                         # fin
        if o.get('split'):  # keep only the front or back part, cut at x = split_x (a jet breaking apart: two objects, open torn ends)
            g_ = list(mb.bm.verts) + list(mb.bm.edges) + list(mb.bm.faces)
            bmesh.ops.bisect_plane(mb.bm, geom=g_, plane_co=(o.get('split_x', 0) * k, 0, 0), plane_no=(1, 0, 0),
                                   clear_inner=o['split'] == 'front', clear_outer=o['split'] == 'back')
    elif p == 'tree':  # tall pine: bare reddish trunk, tiered dark crown in the top half (ref A forest)
        mb.cyl(mat('wood', (0.32, 0.17, 0.09)), r * 0.09, L * 0.95, T(0, 0, L * 0.475), r2=r * 0.03, segs=10)
        for i in range(5):
            z = 0.42 + i * 0.12; rr = 1.0 - i * 0.17
            mb.cyl(mat('grass', (0.035, 0.09, 0.04)), r * rr, L * 0.2, T(0, 0, L * z + L * 0.1), r2=r * rr * 0.15, segs=10, smooth=False)
    elif p == 'cabin':  # log cabin, size [w, d, wall h]; logs along X and Y, gable roof along X, door + windows on the -Y side, chimney
        w, d, h = sz((6.0, 4.5, 2.6)); lr = h / 22; foil = o.get('material') == 'foil'
        wd = M() if foil else M('wood'); dk = mat('dark_glass'); rf = M() if foil else M('dark_metal')
        for i in range(11):
            z = lr + i * 2 * lr
            for y in (-d / 2, d / 2): mb.cyl(wd, lr, w + 4 * lr, T(0, y, z) @ RY(90), segs=12)
            for x in (-w / 2, w / 2): mb.cyl(wd, lr, d + 4 * lr, T(x, 0, z + lr) @ RX(90), segs=12)
        mb.box(wd, [w, d, h], T(0, 0, h / 2))  # inner fill so the walls read solid
        rise = d * 0.42; sl = math.hypot(d / 2, rise) + 0.35; ang = math.degrees(math.atan2(rise, d / 2))
        for sgn in (1, -1): mb.box(rf, [w + 0.8, sl, 0.12], T(0, sgn * d / 4, h + rise / 2) @ RX(-sgn * ang))
        for sgn in (1, -1):  # gable triangles
            vs = [mb.bm.verts.new(Vector(p_)) for p_ in ((sgn * w / 2, -d / 2, h), (sgn * w / 2, d / 2, h), (sgn * w / 2, 0, h + rise))]
            f = mb.bm.faces.new(vs); f.material_index = mb.slot(wd)
        mb.box(wd if foil else mat('wood', (0.2, 0.11, 0.05)), [0.9, 0.1, 1.9], T(-w * 0.15, -d / 2 - lr - 0.02, 0.95))
        for x in (w * 0.22, -w * 0.38): mb.box(dk, [0.9, 0.1, 0.8], T(x, -d / 2 - lr - 0.02, h * 0.6))
        mb.box(M() if foil else M('rock'), [0.7, 0.7, 2.2], T(w * 0.32, d * 0.15, h + rise * 0.6))
    elif p == 'lamp': mb.box(mat('lamp', o.get('color')), s)
    elif p == 'device':  # phone on a stand / monitor / laptop, screen = the spec's PNG; origin on the desk surface, screen faces -Y
        kind = o.get('device', 'phone'); body = mat(o.get('material', 'dark_metal')); scr = screen_material(o.get('screen'))
        if kind == 'phone':
            w, d, h = sz((0.075, 0.009, 0.16)); tilt = RX(-14)
            P = T(0, 0, h * 0.22) @ tilt
            mb.box(body, [w, d, h], P @ T(0, 0, h / 2))
            mb.screen(scr, w * 0.92, h * 0.95, P @ T(0, -d / 2 - 0.0004, h / 2))
            mb.box(mat('dark_metal', (0.08, 0.08, 0.09)), [w * 0.9, h * 0.5, 0.006], T(0, h * 0.12, 0.003))            # stand base
            mb.box(mat('dark_metal', (0.08, 0.08, 0.09)), [w * 0.5, 0.006, h * 0.5], T(0, d * 1.2, h * 0.3) @ RX(-14))  # back support
            mb.box(mat('dark_metal', (0.08, 0.08, 0.09)), [w * 0.9, d * 2.2, h * 0.05], T(0, -d * 0.4, h * 0.2))      # lip
        elif kind == 'monitor':
            w, d, h = sz((0.62, 0.03, 0.37))
            mb.box(body, [w, d, h], T(0, 0, h * 0.5 + 0.12)); mb.screen(scr, w * 0.96, h * 0.93, T(0, -d / 2 - 0.0005, h * 0.5 + 0.12))
            mb.cyl(body, 0.02, 0.12, T(0, d, 0.06), segs=16); mb.box(body, [0.22, 0.16, 0.012], T(0, d, 0.006))
        else:  # laptop
            w, d, h = sz((0.33, 0.23, 0.21))
            mb.box(body, [w, d, 0.016], T(0, 0, 0.008)); H = T(0, d / 2, 0.016) @ RX(-15)
            mb.box(body, [w, 0.008, h], H @ T(0, 0, h / 2)); mb.screen(scr, w * 0.93, h * 0.9, H @ T(0, -0.0045, h / 2))
            mb.box(mat('dark_metal', (0.03, 0.03, 0.03)), [w * 0.86, d * 0.45, 0.002], T(0, -d * 0.08, 0.017))  # keyboard
    elif p == 'desk':  # top surface at z = 0
        w, d, t = sz((1.4, 0.7, 0.04))
        mb.box(M('dark_wood'), [w, d, t], T(0, 0, -t / 2))
        for x in (-w / 2 + 0.05, w / 2 - 0.05):
            for y in (-d / 2 + 0.05, d / 2 - 0.05): mb.box(M('dark_wood'), [0.05, 0.05, 0.74], T(x, y, -t - 0.37))
    elif p == 'stanchion':  # brass queue post, height L
        L = o.get('length', 1.0); m = M('brass')  # proportions scale with the height (desk-size props work too)
        mb.cyl(m, 0.17 * L, 0.03 * L, T(0, 0, 0.015 * L), segs=48); mb.cyl(m, 0.025 * L, L, T(0, 0, L / 2 + 0.03 * L), segs=24); mb.sphere(m, 0.045 * L, T(0, 0, L * 1.06))
    elif p == 'rope':  # velvet rope hanging from x = 0 to x = length (catenary-ish), attach points at z = 0; radius = rope thickness
        L = o.get('length', 1.5); sag = L * 0.18
        pts = [(L * i / 24, 0, -sag * (1 - (2 * i / 24 - 1) ** 2)) for i in range(25)]
        mb.sweep(M('velvet'), pts, o.get('radius', 0.022), rsegs=12)
    elif p == 'drawer':  # open-top tray with a front panel and knob; size [w, d, h]
        w, d, h = sz((0.5, 0.45, 0.14)); m = M('dark_wood'); t = 0.012
        mb.box(m, [w, d, t], T(0, 0, t / 2))
        for y in (-d / 2 + t / 2, d / 2 - t / 2): mb.box(m, [w, t, h], T(0, y, h / 2))
        for x in (-w / 2 + t / 2, w / 2 - t / 2): mb.box(m, [t, d, h], T(x, 0, h / 2))
        mb.box(m, [w * 1.06, 0.02, h * 1.2], T(0, -d / 2 - 0.01, h * 0.55)); mb.sphere(mat('brass'), 0.016, T(0, -d / 2 - 0.03, h * 0.6), segs=16)
    elif p == 'cable':  # a tangle of cables in a box of `size`
        w, d, h = sz((0.4, 0.35, 0.08))
        cols = [(0.02, 0.02, 0.02), (0.9, 0.9, 0.9), (0.02, 0.02, 0.02), (0.6, 0.05, 0.05), (0.03, 0.03, 0.03), (0.05, 0.2, 0.6)]
        for k in range(o.get('turns', 9)):
            pts, x0 = [], rnd.uniform(-w / 2, w / 2)
            for i in range(30):
                a = i / 29 * math.pi * rnd.uniform(2, 4)
                pts.append((max(-w / 2, min(w / 2, x0 + math.sin(a) * w * 0.35)), (i / 29 - 0.5) * d * 0.9, h * (0.2 + 0.6 * rnd.random() * (i % 7 == 0) + 0.25 * math.sin(a * 0.7) ** 2)))
            mb.sweep(mat('rubber', cols[k % len(cols)]), pts, 0.004, rsegs=8)
    elif p == 'pastry':  # a bun / croissant-ish swirl
        r = o.get('radius', 0.06)
        mb.torus(M('pastry'), r * 0.6, r * 0.42, Matrix.Diagonal((1.3, 1, 0.75, 1)) @ T(0, 0, r * 0.4), segs=32, rsegs=16)
    elif p == 'smoke':  # volumetric column (material set by the caller)
        mb.cyl(smoke_material(o.get('density', 0.6), tuple(o.get('color', (0.35, 0.35, 0.36)))), r, L, T(0, 0, L / 2), segs=24)
    elif p == 'stage': stage_mesh(mb, o, s)
    elif p == 'hand':  # stylised work glove gripping a handle of radius r along local Z at the origin: palm behind (+Y), fingers wrap
        # round the front (-Y, towards a yaw-0 camera), thumb over the top finger, cuff + sleeve forearm along +X (length L)
        gl = mat(o.get('material', 'rubber'), o.get('color', (0.85, 0.42, 0.06))); sl = mat('velvet', o.get('sleeve', (0.05, 0.08, 0.2)))
        # fingers are three tapered phalanges with a knuckle bump at each joint (one fat tube per finger read as "sausage fingers")
        fr = r * 0.46; W = 8.2 * fr; R_ = r + fr * 1.0; PL = 3.2 * r
        mb.sphere(gl, 1.0, T(PL * 0.42, r + fr * 1.2, 0) @ Matrix.Diagonal((PL * 0.78, fr * 1.05, W * 0.54, 1)), segs=32)          # palm / back of hand
        arc = lambda a, z, R=R_: (R * math.cos(math.radians(a)), R * math.sin(math.radians(a)), z)
        for k, (a1, th) in enumerate([(296, 0.82), (322, 0.97), (330, 1.0), (318, 0.95)]):  # pinky (bottom) .. index (top): middle finger longest
            z = (k - 1.5) * 1.95 * fr; a0 = 112; joints = [a0, a0 + (a1 - a0) * 0.45, a0 + (a1 - a0) * 0.75, a1]
            rad = [fr * th * 1.08 * (1 - 0.22 * i / 3) for i in range(4)]                                                  # taper to the tip
            for i in range(3):
                A, B = joints[i], joints[i + 1]
                mb.sweep(gl, [arc(A + (B - A) * j / 6, z) for j in range(7)], rad[i] * 0.95, rsegs=12, r1=rad[i + 1] * 0.9)
            for i in (1, 2): mb.sphere(gl, rad[i] * 0.98, T(*arc(joints[i], z, R_ + rad[i] * 0.08)), segs=16)            # PIP / DIP knuckles
            mb.sphere(gl, rad[3] * 0.86, T(*arc(a1, z)), segs=16)                                                               # finger tip
            mb.sphere(gl, fr * th * 0.95, T(*arc(a0 - 14, z, R_ + fr * 0.75)), segs=16)                                          # MCP knuckle ridge on the back
        tp = [(R_ * 1.02 * math.cos(math.radians(a)), R_ * 1.02 * math.sin(math.radians(a)), W / 2 - fr * 0.2 + fr * 0.5 * (a - 70) / -150) for a in range(70, -81, -10)]
        h_ = len(tp) // 2
        mb.sweep(gl, tp[:h_ + 1], fr * 1.05, rsegs=12, r1=fr * 0.9); mb.sweep(gl, tp[h_:], fr * 0.88, rsegs=12, r1=fr * 0.72)      # thumb, two phalanges
        mb.sphere(gl, fr * 0.93, T(*tp[h_]), segs=16); mb.sphere(gl, fr * 0.72, T(*tp[-1]), segs=16)
        mb.cyl(gl, W * 0.45, fr * 2.4, T(PL * 1.1, r + fr * 0.7, 0) @ RY(90), r2=W * 0.5, segs=32)                                 # cuff
        mb.cyl(sl, W * 0.43, L, T(PL * 1.1 + fr * 1.2 + L / 2, r + fr * 0.7, 0) @ RY(90), r2=W * 0.5, segs=32)                       # sleeve
    elif p == 'wrench':  # open-end spanner along X (jaw at the origin opening to -X), r = jaw size
        m = M('chrome'); mb.box(m, [L, r * 0.9, r * 0.28], T(L / 2 + r * 0.9, 0, 0))
        for sy in (-1, 1): mb.box(m, [r * 1.1, r * 0.55, r * 0.32], T(0, sy * r * 0.75, 0) @ RZ(sy * 15))
        mb.cyl(m, r * 1.05, r * 0.32, T(r * 0.6, 0, 0), segs=32); mb.cyl(m, r * 0.85, r * 0.32, T(L + r * 1.5, 0, 0), segs=6, smooth=False)
    elif p == 'arrow':  # flat block arrow along +X in the XY plane (direction / force / airflow), L long, r wide
        th = o.get('thickness', r * 0.25); V = mb.bm.verts.new; before = set(mb.bm.faces)
        outline = [(0, -r * 0.3), (L * 0.62, -r * 0.3), (L * 0.62, -r * 0.7), (L, 0), (L * 0.62, r * 0.7), (L * 0.62, r * 0.3), (0, r * 0.3)]
        bot = [V((x, y, -th / 2)) for x, y in outline]; top = [V((x, y, th / 2)) for x, y in outline]
        mb.bm.faces.new(top); mb.bm.faces.new(list(reversed(bot)))
        for i in range(len(outline)): j = (i + 1) % len(outline); mb.bm.faces.new((bot[i], bot[j], top[j], top[i]))
        mb._tag(before, M('paint_blue'), False)
    elif p == 'manhole':  # cast-iron cover (round, or `shape` square) with a raised grip pattern, top at z = 0, radius / half-side r
        m = M('dark_metal'); th = o.get('thickness', r * 0.12)
        if o.get('shape') == 'square':
            mb.box(m, [2 * r, 2 * r, th], T(0, 0, -th / 2))
            for i in range(-3, 4): mb.box(m, [2 * r * 0.86, r * 0.05, th * 0.25], T(0, i * r * 0.25, th * 0.12))
        else:
            mb.cyl(m, r, th, T(0, 0, -th / 2), segs=64)
            for k in (0.35, 0.62, 0.88): mb.torus(m, r * k, r * 0.025, T(0, 0, 0), segs=64, rsegs=6)
            for k in range(8): mb.box(m, [r * 1.7, r * 0.04, th * 0.25], T(0, 0, th * 0.1) @ RZ(k * 22.5))
    elif p == 'shaft':  # open concrete shaft going down from z = 0 (under a manhole): lining, dark floor, ladder rungs; r = inner radius
        cm = M('concrete'); dk = mat('dark_metal', (0.02, 0.02, 0.02))
        if o.get('shape') == 'square':
            t = r * 0.2
            for sy in (-1, 1): mb.box(cm, [2 * r + 2 * t, t, L], T(0, sy * (r + t / 2), -L / 2))
            for sx in (-1, 1): mb.box(cm, [t, 2 * r, L], T(sx * (r + t / 2), 0, -L / 2))
        else: mb.pipe(cm, r * 1.2, r, L, T(0, 0, -L / 2), segs=48)
        mb.cyl(dk, r * 1.1, r * 0.05, T(0, 0, -L), segs=32)
        for k in range(int(L / (r * 0.6))): mb.box(mat('steel'), [r * 0.7, r * 0.05, r * 0.05], T(0, r * 0.9, -r * 0.4 - k * r * 0.6))
    elif p == 'caliper':  # vernier caliper: beam along +X, fixed jaw at x = 0 pointing -Y, length L
        m = M('chrome'); mb.box(m, [L, L * 0.06, L * 0.012], T(L / 2, 0, 0)); mb.box(m, [L * 0.05, L * 0.28, L * 0.016], T(0, -L * 0.14, 0))
    elif p == 'text':  # extruded label in the XZ plane facing -Y (reads from a yaw-0 camera), centred on the origin, letter height r
        cu = bpy.data.curves.new(o['id'] + '_txt', 'FONT'); cu.body = o.get('text', '?'); cu.size = r; cu.extrude = r * 0.08
        cu.align_x = 'CENTER'; cu.align_y = 'CENTER'
        fp_ = next((f for f in FONT_PATHS if os.path.exists(f)), None)
        if fp_: cu.font = bpy.data.fonts.load(fp_, check_existing=True)
        to_ = bpy.data.objects.new(o['id'] + '_txt', cu); scene.collection.objects.link(to_); bpy.context.view_layer.update()
        me_ = bpy.data.meshes.new_from_object(to_.evaluated_get(bpy.context.evaluated_depsgraph_get())); bpy.data.objects.remove(to_)
        before, vb = set(mb.bm.faces), set(mb.bm.verts); mb.bm.from_mesh(me_); bpy.data.meshes.remove(me_)
        bmesh.ops.transform(mb.bm, matrix=RX(90), verts=[v for v in mb.bm.verts if v not in vb])
        mb._tag(before, M('paint_white'), False)
    elif p == 'splash':  # water burst around the origin (rim radius r, height L): droplets flung along ballistic arcs from the rim, each
        # stretched along its flight and smaller further out, a fine mist and a thin ripple ring (18 thick swept jets read as plaster tubes)
        wm = mat(o.get('material', 'paint_white'), o.get('color', (0.78, 0.9, 1.0))); rr = random.Random(o.get('seed', 4))
        for k in range(60):
            a = 2 * math.pi * (k + rr.uniform(-0.4, 0.4)) / 60; c_, s_ = math.cos(a), math.sin(a)
            vh, vz = r * rr.uniform(0.4, 1.0), L * rr.uniform(2.2, 4.0)  # horizontal reach, launch speed (apex = vz / 4: 0.55..1 L)
            for j in range(rr.randint(4, 8)):
                t = 0.12 + 0.13 * j + rr.uniform(-0.04, 0.04); z = vz * t - vz * t * t
                if z <= 0: break
                vel = Vector((c_ * vh, s_ * vh, vz * (1 - 2 * t))); rad = r * 0.024 * (1 - 0.1 * j) * rr.uniform(0.6, 1.2)
                rot = Vector((0, 0, 1)).rotation_difference(vel).to_matrix().to_4x4()
                mb.sphere(wm, 1.0, T(c_ * (r + vh * t), s_ * (r + vh * t), z) @ rot @ Matrix.Diagonal((rad, rad, rad * 2.6, 1)), segs=8)
        for _ in range(90):  # mist: tiny drops inside the crown
            a = rr.uniform(0, 2 * math.pi); d_ = r * rr.uniform(0.2, 1.6); q = r * rr.uniform(0.008, 0.018)
            mb.sphere(wm, q, T(math.cos(a) * d_, math.sin(a) * d_, L * rr.uniform(0.05, 0.6)), segs=6)
    elif p == 'gauge':  # round dial facing -Y (thermometer / pressure insert): rim, face, ticks with a red zone; the needle is a separate box
        fm_ = mat('paint_white', (0.95, 0.94, 0.9)); mb.cyl(M('chrome'), r * 1.12, r * 0.3, RX(90), segs=64); mb.cyl(fm_, r, r * 0.32, RX(90), segs=64)
        for k in range(11):
            a = math.radians(-135 + 27 * k); red = k >= 8
            mb.box(mat('paint_white', (0.85, 0.08, 0.05) if red else (0.08, 0.08, 0.1)), [r * 0.05, r * 0.02, r * (0.2 if k % 5 == 0 else 0.12)], T(math.sin(a) * r * 0.78, -r * 0.17, math.cos(a) * r * 0.78) @ RY(math.degrees(a)))
        mb.cyl(mat('dark_metal'), r * 0.09, r * 0.4, RX(90), segs=24)
    elif p == 'bicycle':  # side-on bike along X on z = 0 (wheel radius r): two wheels with spokes, diamond frame, saddle, handlebar
        fm_, tm = M('paint_white'), mat('rubber', (0.04, 0.04, 0.04)); t_ = r * 0.06
        for x in (-r * 1.25, r * 1.25):
            mb.torus(tm, r, r * 0.08, T(x, 0, r) @ RX(90), segs=40, rsegs=8)
            for k in range(6): mb.box(mat('chrome'), [r * 1.9, t_ * 0.3, t_ * 0.3], T(x, 0, r) @ RY(k * 30))
        sd, hb_ = (-r * 0.35, 0, r * 2.05), (r * 0.95, 0, r * 2.2)
        for a_, b_ in (((-r * 1.25, 0, r), (0, 0, r * 0.9)), ((0, 0, r * 0.9), sd), (sd, (-r * 1.25, 0, r)), ((0, 0, r * 0.9), (r * 0.9, 0, r * 1.95)),
                       (sd, (r * 0.9, 0, r * 1.95)), ((r * 0.9, 0, r * 1.95), (r * 1.25, 0, r))):
            mb.sweep(fm_, [a_, b_], t_, rsegs=8)
        mb.box(mat('rubber', (0.05, 0.05, 0.05)), [r * 0.45, r * 0.2, r * 0.08], T(sd[0], 0, sd[2] + r * 0.06))                 # saddle
        mb.sweep(mat('chrome'), [(hb_[0], -r * 0.4, hb_[2]), (hb_[0], r * 0.4, hb_[2])], t_ * 0.8, rsegs=8)                   # handlebar
        mb.sweep(fm_, [(r * 0.9, 0, r * 1.95), hb_], t_, rsegs=8)
    # ---- everyday / historical props (medieval_kitchen world): origin = base centre, z up, real metres
    elif p == 'meat':  # a raw cut (r = half length) with a fat rim; `bone`: a cured ham with its shank bone sticking out +X
        bone = o.get('bone'); mm = M('meat'); fm_ = mat('fat'); bn = mat('fat', (0.93, 0.9, 0.82))
        mb.sphere(mm, 1.0, T(0, 0, r * 0.25) @ Matrix.Diagonal((r, r * 0.72, r * 0.3, 1)), segs=40)
        mb.sphere(mm, 1.0, T(-r * 0.35, -r * 0.15, r * 0.24) @ Matrix.Diagonal((r * 0.6, r * 0.5, r * 0.28, 1)), segs=32)  # second lobe: a cut, not an egg
        mb.sphere(fm_, 1.0, T(0, r * 0.42, r * 0.26) @ Matrix.Diagonal((r * 0.92, r * 0.32, r * 0.27, 1)), segs=40)  # fat band along the back edge
        if bone:
            mb.sphere(mm, 1.0, T(r * 0.7, 0, r * 0.3) @ Matrix.Diagonal((r * 0.55, r * 0.45, r * 0.3, 1)), segs=32)  # tapering shank
            mb.cyl(bn, r * 0.1, r * 0.7, T(r * 1.35, 0, r * 0.32) @ RY(90), segs=16); mb.sphere(bn, r * 0.15, T(r * 1.72, 0, r * 0.32), segs=16)
    elif p == 'coins':  # a stack of `count` coins (radius r, slight jitter) + loose coins fanned round it; gold unless `material` says (the video's one coin metal)
        gm = M(o.get('material') or 'gold'); n = o.get('count', 12); th = r * 0.15; rr = random.Random(o.get('seed', 7))
        for i in range(n):
            x, y = rr.uniform(-1, 1) * r * 0.07, rr.uniform(-1, 1) * r * 0.07
            mb.cyl(gm, r, th * 0.9, T(x, y, th * (i + 0.5)), segs=40); mb.torus(gm, r * 0.86, th * 0.12, T(x, y, th * (i + 0.95)), segs=40, rsegs=6)
        for _ in range(6):
            a = rr.uniform(0, 2 * math.pi); d_ = r * rr.uniform(1.6, 3.2); mb.cyl(gm, r, th * 0.9, T(math.cos(a) * d_, math.sin(a) * d_, th * 0.5) @ RX(rr.uniform(-6, 6)), segs=40)
    elif p == 'pile':  # a heap of small grains (radius r, height L, grain size `thickness`): peppercorns, salt, cloves; `color` + `material`
        g = o.get('thickness', r * 0.07); rr = random.Random(o.get('seed', 3)); pts = []
        for _ in range(min(4000, int(2.2 * (r / g) ** 2))):
            u = r * math.sqrt(rr.random()); a = rr.uniform(0, 2 * math.pi); zt = L * (1 - (u / r) ** 1.6)
            pts.append((math.cos(a) * u, math.sin(a) * u, g * 0.6 + max(0.0, zt - g) * rr.uniform(0.85, 1.0)))
        mb.dots(mat(o.get('material', 'rubber'), o.get('color', (0.07, 0.05, 0.035))), pts, g, 0.9, 8)
    elif p == 'sack':  # burlap sack (radius r, height L), rolled rim, open top heaped with its contents (`fill` colour, e.g. peppercorns)
        bm_ = M('burlap')
        mb.sphere(bm_, 1.0, T(0, 0, L * 0.4) @ Matrix.Diagonal((r, r * 0.93, L * 0.42, 1)), segs=40)
        mb.cyl(bm_, r * 0.95, L * 0.35, T(0, 0, L * 0.68), r2=r * 0.86, segs=40, caps=False)
        mb.torus(bm_, r * 0.88, r * 0.09, T(0, 0, L * 0.86), segs=48, rsegs=10)
        if o.get('fill'):
            rr = random.Random(5); g = r * 0.05; pts = [(math.cos(a) * u, math.sin(a) * u, L * 0.8 + r * 0.55 * (1 - (u / (r * 0.85)) ** 2) * rr.uniform(0.9, 1.0)) for a, u in ((rr.uniform(0, 6.283), r * 0.85 * math.sqrt(rr.random())) for _ in range(1400))]
            mb.dots(mat('rubber', tuple(o['fill'])), pts, g, 0.9, 8); mb.cyl(mat('rubber', tuple(o['fill'])), r * 0.86, r * 0.02, T(0, 0, L * 0.79), segs=40)
    elif p == 'map':  # parchment map lying flat (size [w, d]) with rolled ends, inked lands and a dotted red route from India (+X) to Europe (-X)
        w, d, _ = sz((0.6, 0.42, 0)); pm = M('parchment'); t = 0.003; land = mat('parchment', (0.55, 0.42, 0.24)); ink = mat('paint_white', (0.6, 0.06, 0.04))
        mb.box(pm, [w, d, t], T(0, 0, t / 2))
        for sx in (-1, 1): mb.cyl(pm, d * 0.045, d * 1.01, T(sx * w / 2, 0, d * 0.045) @ RX(90), segs=24)
        for x, y, a, b_ in ((-0.3, 0.24, 0.17, 0.16), (-0.12, 0.3, 0.12, 0.1), (-0.17, -0.22, 0.13, 0.22), (0.04, 0.02, 0.09, 0.12), (0.27, 0.2, 0.18, 0.18), (0.31, -0.08, 0.06, 0.13)):
            mb.cyl(land, 1.0, t * 0.5, T(x * w, y * d, t * 1.2) @ Matrix.Diagonal((a * w, b_ * d, 1, 1)), segs=40)
        route = [(0.31, -0.14), (0.2, -0.05), (0.08, -0.08), (0.0, 0.05), (-0.1, 0.14), (-0.22, 0.2), (-0.32, 0.24)]
        pts = []
        for (x0, y0), (x1, y1) in zip(route, route[1:]):
            for i in range(6): u = i / 6; pts.append(((x0 + (x1 - x0) * u) * w, (y0 + (y1 - y0) * u) * d, t * 1.8))
        mb.dots(ink, pts, d * 0.011, 0.35, 8)
        for x, y in (route[0], route[-1]): mb.cyl(ink, d * 0.025, t, T(x * w, y * d, t * 1.8), segs=24)
    elif p == 'balance':  # brass beam balance, height L: wooden foot, post, beam tilted `tilt` degrees (+ = the -X pan sinks), pans on three cords
        br = M('brass'); wd = mat('dark_wood'); tl = math.radians(o.get('tilt', 0)); cord = mat('dark_metal', (0.08, 0.07, 0.06))
        mb.box(wd, [L * 0.55, L * 0.3, L * 0.06], T(0, 0, L * 0.03)); mb.cyl(br, L * 0.025, L * 0.9, T(0, 0, L * 0.51), segs=24); mb.sphere(br, L * 0.045, T(0, 0, L * 0.97), segs=24)
        for ex, ez in balance_ends(L, o.get('tilt', 0)):
            mb.sweep(br, [(0, 0, L * 0.95), (ex, 0, ez)], L * 0.013, rsegs=10); mb.sphere(br, L * 0.02, T(ex, 0, ez), segs=12)
            pz = ez - L * 0.45; mb.cyl(br, L * 0.17, L * 0.025, T(ex, 0, pz), r2=L * 0.2, segs=48)
            for k in range(3): a = k * 2.094; mb.sweep(cord, [(ex, 0, ez), (ex + math.cos(a) * L * 0.18, math.sin(a) * L * 0.18, pz + L * 0.012)], L * 0.003, rsegs=6)
    elif p == 'book':  # open book lying flat (size [w, d] when open): leather cover, two page blocks tilted up to the spine, ink lines
        w, d, _ = sz((0.36, 0.26, 0)); pg = mat('parchment', (0.88, 0.82, 0.68)); ink = mat('paint_white', (0.1, 0.07, 0.05))
        mb.box(M('leather'), [w * 1.05, d * 1.07, 0.008], T(0, 0, 0.004))
        for sx in (-1, 1):
            tilt = T(sx * w * 0.25, 0, 0.02) @ RY(-sx * 4)
            mb.box(pg, [w * 0.48, d, 0.024], tilt)
            for i in range(13): mb.box(ink, [w * 0.36 * (0.55 if i % 6 == 5 else 1), d * 0.011, 0.001], tilt @ T(0, d * (0.4 - i * 0.065), 0.0125))
    elif p == 'bread':  # a round crusty loaf (radius r) with three scores across the top
        mb.sphere(M('pastry'), 1.0, T(0, 0, r * 0.5) @ Matrix.Diagonal((r * 1.25, r, r * 0.6, 1)), segs=40)
        for k in (-1, 0, 1): mb.box(mat('pastry', (0.92, 0.78, 0.52)), [r * 0.12, r * 1.2, r * 0.05], T(k * r * 0.45, 0, r * 1.08 - abs(k) * r * 0.12) @ RY(-k * 22))
    elif p == 'fire':  # open fire (radius r): crossed logs, glowing embers, a cluster of flame tongues (light it with a point light)
        lg = mat('dark_wood', (0.07, 0.045, 0.03)); rr = random.Random(o.get('seed', 9))
        for k in range(4): mb.cyl(lg, r * 0.12, r * 1.8, T(0, 0, r * 0.14) @ RZ(k * 45 + 10) @ RY(90), segs=12)
        mb.dots(mat('hot', (1, 0.22, 0.03)), [(rr.uniform(-0.7, 0.7) * r, rr.uniform(-0.7, 0.7) * r, r * 0.04) for _ in range(50)], r * 0.06, 0.6, 8)
        for k in range(13):
            a = rr.uniform(0, 2 * math.pi); d_ = r * rr.uniform(0, 0.5); hh = r * rr.uniform(0.8, 2.1) * (1.2 if d_ < r * 0.2 else 1)
            mb.cyl(mat('hot', (1.0, 0.75, 0.3) if k % 3 == 0 else (1.0, 0.42, 0.08)), r * rr.uniform(0.12, 0.24), hh, T(math.cos(a) * d_, math.sin(a) * d_, r * 0.2 + hh / 2) @ RX(rr.uniform(-10, 10)), r2=0.0, segs=12)
    elif p == 'jar':  # glazed clay spice jar (radius r, height L): belly, neck, lip, wooden stopper
        tc = M('terracotta')
        mb.sphere(tc, 1.0, T(0, 0, L * 0.42) @ Matrix.Diagonal((r, r, L * 0.42, 1)), segs=40)
        mb.cyl(tc, r * 0.55, L * 0.2, T(0, 0, L * 0.86), r2=r * 0.5, segs=32); mb.torus(tc, r * 0.52, r * 0.07, T(0, 0, L * 0.96), segs=32, rsegs=8)
        mb.cyl(mat('wood'), r * 0.45, L * 0.1, T(0, 0, L * 1.0), segs=24)
    elif p == 'coin':  # one coin lying in XY (radius r, thickness L): raised rim on both faces, a portrait boss, `count` reeded ridges round the
        # edge; `clip` = a clipped coin: a 70 deg sector of the edge shaved smooth and flat, no ridges (the whole point of a reeded edge)
        m_ = M(); n = int(o.get('count', 120)); clip = o.get('clip'); flat = r * 0.86
        disc = mb.cyl(m_, r * 0.975, L, T(0, 0, 0), segs=128)
        if clip:  # shave the disc flat along the chord y = flat (the clipped sector, 55..125 deg)
            for v in {v for f in disc for v in f.verts}:
                if v.co.y > flat: v.co.y = flat
        for sz in (-1, 1):
            rim = mb.torus(m_, r * 0.9, L * 0.14, T(0, 0, sz * L * 0.5), segs=96, rsegs=8)
            if clip and rim:  # the raised face rim is shaved with the disc (it stood above the flat as an arc)
                for v in {v for f in rim for v in f.verts}:
                    if v.co.y > flat: v.co.y = flat
            mb.sphere(m_, 1.0, T(0, 0, sz * L * 0.5) @ Matrix.Diagonal((r * 0.42, r * 0.42, L * 0.22, 1)), segs=32)
        for k in range(n):
            a = 2 * math.pi * k / n
            if clip and math.radians(55) < a < math.radians(125): continue  # the shaved sector is at local +Y: the top once the coin stands up
            # real reeding: fine shallow grooves (~2.5 % of the radius proud) that read through the light, not depth (48 deep teeth read as a gear)
            mb.box(m_, [r * 0.05, 2 * math.pi * r / n * 0.5, L * 0.92], T(math.cos(a) * r * 0.975, math.sin(a) * r * 0.975, 0) @ RZ(math.degrees(a)))
        # the bright shaved facet: exactly the chord of the flat (sin 35 deg overhung the round rim like a blade on top)
        if clip: mb.box(mat('section', (0.75, 0.75, 0.74)), [r * 0.02, 2 * math.sqrt(r * r * 0.975 ** 2 - flat * flat) * 0.96, L * 0.9], T(0, flat, 0) @ RZ(90))
    elif p == 'file':  # metal file along +Z (handle at the bottom, like the hammer, so a hand / strike holds it): wooden handle, ferrule, flat
        # tapered steel blade (`radius` = half its width) with diagonal cut teeth on both faces
        hw = r; blade = L * 0.64; hl = L - blade; st = M('steel'); dk = mat('dark_metal', (0.08, 0.08, 0.09))
        mb.cyl(mat('wood', (0.42, 0.24, 0.1)), hw * 0.75, hl * 0.9, T(0, 0, hl * 0.45), r2=hw * 0.6, segs=24)
        mb.cyl(mat('brass'), hw * 0.62, hl * 0.12, T(0, 0, hl * 0.94), segs=24)
        mb.box(st, [hw * 2, hw * 0.35, blade], T(0, 0, hl + blade / 2))
        for i in range(int(blade / (hw * 0.18))):
            for sy in (-1, 1): mb.box(dk, [hw * 2.02, hw * 0.02, hw * 0.035], T(0, sy * hw * 0.18, hl + hw * 0.1 + i * hw * 0.18) @ RY(25))
    elif p == 'perfume':  # perfume bottle (radius r = half width, height L): faceted flat glass body, tinted scent inside (`color`), gold collar + cap
        flat = Matrix.Diagonal((1, 0.62, 1, 1)); body = L * 0.66
        mb.cyl(mat('glass'), r, body, T(0, 0, body / 2) @ flat, segs=8, smooth=False)
        mb.cyl(mat('glass', o.get('color') or (1.0, 0.58, 0.2)), r * 0.84, body * 0.78, T(0, 0, body * 0.08 + body * 0.39) @ flat, segs=8, smooth=False)
        mb.cyl(mat('gold'), r * 0.3, L * 0.07, T(0, 0, body + L * 0.035), segs=24)
        mb.cyl(mat('gold'), r * 0.46, L * 0.27, T(0, 0, body + L * 0.07 + L * 0.135), segs=8, smooth=False)
    elif p == 'beaker':  # lab beaker (radius r, height L): thin open glass wall + base, rim lip, tinted liquid to 55 % (`color`), white graduation marks
        gl = mat('glass')
        mb.cyl(gl, r, L, T(0, 0, L / 2), caps=False); mb.cyl(gl, r, L * 0.03, T(0, 0, L * 0.015)); mb.torus(gl, r, r * 0.035, T(0, 0, L), segs=48, rsegs=8)
        mb.cyl(mat('glass', o.get('color') or (0.35, 0.7, 1.0)), r * 0.96, L * 0.55, T(0, 0, L * 0.03 + L * 0.275))
        for i in range(1, 7): mb.box(mat('paint_white', (0.95, 0.95, 0.95)), [r * (0.5 if i % 2 else 0.25), r * 0.02, L * 0.01], T(0, -r * 1.005, L * 0.12 * i))
    elif p == 'dropper':  # glass pipette (radius r of the tube, height L): tapered tip, tinted oil inside (`color`), black rubber bulb on top
        gl = mat('glass'); rub = mat('rubber', (0.03, 0.03, 0.03))
        mb.cyl(gl, r * 0.25, L * 0.2, T(0, 0, L * 0.1), r2=r, segs=24); mb.cyl(gl, r, L * 0.58, T(0, 0, L * 0.2 + L * 0.29), segs=24)
        mb.cyl(mat('glass', o.get('color') or (1.0, 0.62, 0.15)), r * 0.8, L * 0.28, T(0, 0, L * 0.16 + L * 0.14), segs=24)
        mb.cyl(rub, r * 1.25, L * 0.05, T(0, 0, L * 0.8), segs=24); mb.sphere(rub, 1.0, T(0, 0, L * 0.9) @ Matrix.Diagonal((r * 1.5, r * 1.5, L * 0.12, 1)), segs=24)
    elif p == 'bus':  # city bus along X (L = length, r = half width): red body, dark window band both sides + windscreen, a door, six wheels,
        # a lit destination sign (the comedy "bus" was a white sedan from the car asset)
        # deep red: (0.75, 0.08, 0.06) glowed pink in the golden-hour sun
        W_ = 2 * r; H_ = L * 0.27; body = mat('paint_blue', o.get('color') or (0.5, 0.04, 0.03)); gl = mat('dark_glass'); rub = mat('rubber', (0.03, 0.03, 0.03))
        mb.box(body, [L, W_, H_ * 0.82], T(0, 0, H_ * 0.18 + H_ * 0.41))
        mb.box(mat('paint_white', (0.92, 0.92, 0.9)), [L * 1.002, W_ * 1.002, H_ * 0.06], T(0, 0, H_ * 0.62))  # white stripe under the windows
        for sy in (-1, 1): mb.box(gl, [L * 0.86, W_ * 0.02, H_ * 0.3], T(-L * 0.02, sy * W_ * 0.505, H_ * 0.8))
        mb.box(gl, [W_ * 0.02, W_ * 0.9, H_ * 0.4], T(L * 0.505, 0, H_ * 0.72))  # windscreen
        mb.box(mat('lamp', (1, 0.75, 0.2)), [W_ * 0.02, W_ * 0.6, H_ * 0.08], T(L * 0.507, 0, H_ * 0.95))  # destination sign
        mb.box(gl, [L * 0.07, W_ * 0.02, H_ * 0.6], T(L * 0.38, -W_ * 0.507, H_ * 0.5))  # front door
        for x in (-0.33, -0.22, 0.33):
            for sy in (-1, 1): mb.cyl(rub, H_ * 0.16, W_ * 0.12, T(x * L, sy * W_ * 0.47, H_ * 0.16) @ RX(90), segs=24)
    # office world (money / paperwork topics): every part stands on z = 0, the long side along X so a yaw-0 camera sees it side-on
    elif p == 'piggy_bank':  # glossy pink piggy bank (r = half its body length, L = height): egg body, snout with nostrils, ears, legs, tail, coin slot
        pk = mat('plastic_yellow', o.get('color') or (0.98, 0.36, 0.5)); dk = mat('rubber', (0.05, 0.03, 0.03)); bz = L * 0.5; ry = r * 0.78
        mb.sphere(pk, 1.0, T(0, 0, bz) @ Matrix.Diagonal((r, ry, L * 0.42, 1)), segs=48)
        mb.cyl(pk, ry * 0.36, r * 0.22, T(r * 0.98, 0, bz - L * 0.02) @ RY(90), segs=32)  # snout
        for sy in (-1, 1):
            mb.sphere(dk, 1.0, T(r * 1.09, sy * ry * 0.13, bz - L * 0.02) @ Matrix.Diagonal((r * 0.02, ry * 0.07, L * 0.06, 1)), segs=12)  # nostrils
            mb.sphere(dk, r * 0.06, T(r * 0.62, sy * ry * 0.62, bz + L * 0.16), segs=16)  # eyes
            mb.cyl(pk, r * 0.16, L * 0.18, T(r * 0.45, sy * ry * 0.5, bz + L * 0.36) @ RX(-sy * 20), r2=0.0, segs=16)  # ears
            for sx in (-1, 1): mb.cyl(pk, r * 0.14, bz - L * 0.3, T(sx * r * 0.5, sy * ry * 0.5, (bz - L * 0.3) / 2), segs=20)  # legs
        mb.torus(pk, r * 0.07, r * 0.025, T(-r * 1.02, 0, bz + L * 0.08) @ RY(90), segs=24, rsegs=8)  # curly tail
        mb.box(dk, [r * 0.5, ry * 0.1, L * 0.05], T(-r * 0.05, 0, bz + L * 0.41))  # coin slot
    elif p == 'banknotes':  # a stack of green bills (r = half the bill width, L = stack height) with a paper band and a printed face on top
        bill = (2 * r, 2 * r * 0.43); g_ = mat('paint_white', o.get('color') or (0.62, 0.74, 0.55))
        mb.box(g_, [bill[0], bill[1], L], T(0, 0, L / 2))
        mb.box(mat('paint_white', (0.32, 0.45, 0.3)), [bill[0] * 0.9, bill[1] * 0.82, L * 0.02], T(0, 0, L * 1.005))  # the print border
        mb.box(g_, [bill[0] * 0.84, bill[1] * 0.7, L * 0.03], T(0, 0, L * 1.01))
        mb.sphere(mat('paint_white', (0.4, 0.52, 0.36)), 1.0, T(0, 0, L * 1.02) @ Matrix.Diagonal((bill[1] * 0.26, bill[1] * 0.3, L * 0.02, 1)), segs=24)  # portrait oval
        mb.box(mat('paint_white', (0.93, 0.9, 0.82)), [bill[0] * 0.14, bill[1] * 1.02, L * 1.04], T(0, 0, L * 0.52))  # paper band
    elif p == 'calculator':  # desk calculator (r = half its width, L = thickness): dark body, grey LCD, 4 x 5 keys, an orange equals key
        D_ = r * 2 * 1.35; mb.box(mat('plastic_yellow', (0.12, 0.12, 0.13)), [2 * r, D_, L], T(0, 0, L / 2))
        mb.box(mat('paint_white', (0.62, 0.68, 0.6)), [2 * r * 0.8, D_ * 0.2, L * 0.1], T(0, D_ * 0.3, L * 1.02))
        for i in range(4):
            for j in range(5):
                col = (0.95, 0.45, 0.1) if (i, j) == (3, 0) else (0.75, 0.75, 0.72) if i < 3 else (0.35, 0.35, 0.37)
                mb.box(mat('plastic_yellow', col), [2 * r * 0.17, D_ * 0.1, L * 0.25], T((i - 1.5) * 2 * r * 0.22, D_ * (0.1 - j * 0.13), L * 1.08))
    elif p == 'pencil':  # yellow hex pencil lying along X (r = radius, L = length): sharpened wood cone, graphite tip, ferrule, pink eraser
        y_ = mat('plastic_yellow', o.get('color') or (0.98, 0.75, 0.1)); b0 = L * 0.78
        mb.cyl(y_, r, b0, T(-L / 2 + L * 0.1 + b0 / 2, 0, r) @ RY(90), segs=6, smooth=False)
        mb.cyl(mat('wood', (0.85, 0.65, 0.42)), r * 0.95, L * 0.1, T(-L / 2 + L * 0.88 + L * 0.05, 0, r) @ RY(90), r2=r * 0.25, segs=24)
        mb.cyl(mat('dark_metal', (0.08, 0.08, 0.09)), r * 0.25, L * 0.03, T(L / 2 - L * 0.015, 0, r) @ RY(90), r2=0.0, segs=16)  # graphite, not lead
        mb.cyl(mat('brass'), r * 1.02, L * 0.05, T(-L / 2 + L * 0.075, 0, r) @ RY(90), segs=24)
        mb.cyl(mat('rubber', (0.9, 0.45, 0.5)), r * 0.98, L * 0.05, T(-L / 2 + L * 0.025, 0, r) @ RY(90), segs=24)
    elif p == 'paper':  # a sheet of A4 lying on the desk (r = half width, along X): white, grey text lines, a bold title line
        a4 = (2 * r, 2 * r * 1.414); mb.box(mat('paint_white', o.get('color') or (0.95, 0.94, 0.9)), [a4[0], a4[1], r * 0.004], T(0, 0, r * 0.002))
        ink = mat('paint_white', (0.35, 0.35, 0.38))
        for j in range(14): mb.box(ink, [a4[0] * (0.5 if j == 0 else 0.78 if j % 4 else 0.5), a4[1] * (0.025 if j == 0 else 0.012), r * 0.002], T(-a4[0] * (0.14 if j == 0 else 0.0), a4[1] * (0.4 - j * 0.058), r * 0.0045))
    elif p == 'envelope':  # a cream envelope lying flat (r = half width): body, the flap's V seams and a red wax seal
        e_ = (2 * r, 2 * r * 0.55); mb.box(mat('paint_white', o.get('color') or (0.93, 0.88, 0.76)), [e_[0], e_[1], r * 0.012], T(0, 0, r * 0.006))
        sm = mat('paint_white', (0.75, 0.7, 0.58))
        for sx in (-1, 1): mb.box(sm, [math.hypot(e_[0] / 2, e_[1] / 2), r * 0.008, r * 0.003], T(sx * e_[0] / 4, e_[1] / 4 - e_[1] * 0.0, r * 0.013) @ RZ(-sx * math.degrees(math.atan2(e_[1] / 2, e_[0] / 2))))
        mb.cyl(mat('plastic_yellow', (0.65, 0.06, 0.05)), r * 0.09, r * 0.02, T(0, 0, r * 0.012), segs=24)
    elif p == 'facade':  # city building (size [w, d, h] metres) facing -Y: brick / plaster PBR wall, stone plinth, string course per floor,
        # cornice, framed windows (sill, mullion, dark reflective glass, a few lit warm) and a ground-floor shopfront (glazing, door, awning, sign)
        W_, D_, H_ = s; rr = random.Random(o.get('seed', 1)); wall = mat(o.get('material', 'brick'), o.get('color')); fy = -D_ / 2
        trim = mat('concrete', (0.8, 0.77, 0.7)); frame = mat('paint_white', rr.choice(((0.92, 0.9, 0.86), (0.12, 0.14, 0.13), (0.35, 0.22, 0.12))))
        glass = mat('dark_glass'); lit = mat('lamp', (1.0, 0.72, 0.42))
        mb.box(wall, [W_, D_, H_], T(0, 0, H_ / 2))
        mb.box(trim, [W_ + 0.06, D_ + 0.06, 0.55], T(0, 0, 0.27)); mb.box(trim, [W_ + 0.3, D_ + 0.3, 0.32], T(0, 0, H_ - 0.12)); mb.box(trim, [W_ + 0.16, D_ + 0.16, 0.12], T(0, 0, H_ - 0.36))
        G, FH = 4.2, 3.1; n = max(2, int(W_ / 1.9)); step = W_ / n
        for f in range(max(0, int((H_ - G - 0.5) / FH))):
            z0 = G + f * FH; mb.box(trim, [W_ + 0.04, 0.1, 0.16], T(0, fy - 0.03, z0 + 0.05))
            for k in range(n):
                x = -W_ / 2 + step * (k + 0.5); ww, wh = min(1.15, step * 0.55), 1.65; zc = z0 + 0.95 + wh / 2
                mb.box(lit if rr.random() < 0.08 else glass, [ww, 0.04, wh], T(x, fy - 0.01, zc))
                for dx, dz, bx, bz in ((-ww / 2, 0, 0.08, wh + 0.08), (ww / 2, 0, 0.08, wh + 0.08), (0, wh / 2, ww + 0.16, 0.08), (0, 0, 0.05, wh), (0, wh * 0.18, ww, 0.04)):
                    mb.box(frame, [bx, 0.09, bz], T(x + dx, fy - 0.045, zc + dz))
                mb.box(trim, [ww + 0.28, 0.2, 0.07], T(x, fy - 0.1, zc - wh / 2 - 0.05))
        sw = W_ * 0.62; sx = -W_ * 0.12; awn = mat('velvet', rr.choice(((0.5, 0.06, 0.05), (0.08, 0.22, 0.14), (0.1, 0.12, 0.3), (0.55, 0.38, 0.08))))
        mb.box(glass, [sw, 0.05, 2.5], T(sx, fy - 0.02, 0.55 + 1.25))
        for i in range(4): mb.box(frame, [0.07, 0.1, 2.6], T(sx - sw / 2 + sw * i / 3, fy - 0.05, 0.55 + 1.3))
        mb.box(frame, [sw + 0.1, 0.1, 0.08], T(sx, fy - 0.05, 3.1))
        mb.box(mat('dark_wood'), [1.0, 0.08, 2.3], T(W_ / 2 - 0.9, fy - 0.03, 0.55 + 1.15)); mb.sphere(mat('brass'), 0.035, T(W_ / 2 - 1.25, fy - 0.1, 1.6), segs=12)
        mb.box(awn, [sw + 0.3, 1.3, 0.05], T(sx, fy - 0.6, 3.35) @ RX(-18))
        mb.box(mat('paint_white', rr.choice(((0.08, 0.08, 0.09), (0.85, 0.8, 0.65), (0.45, 0.08, 0.06)))), [sw * 0.75, 0.08, 0.45], T(sx, fy - 0.05, 3.85))
    elif p == 'stateprop':  # a character state prop in head-bone metres (y up the head from the neck top, -z = face side): see HEAD_PROPS
        HEAD_PROPS[o['kind']](mb)
    else: raise SystemExit(f"unknown part {p}")
    return mb.finish(o['id'])

FONT_PATHS = ['/System/Library/Fonts/Supplemental/Arial Black.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf']
CROWD_COLORS = [(0.85, 0.15, 0.12), (0.95, 0.75, 0.1), (0.15, 0.6, 0.3), (0.6, 0.2, 0.6), (0.95, 0.45, 0.1), (0.9, 0.9, 0.9)]
SKIN_TONES = [(0.92, 0.72, 0.58), (0.75, 0.52, 0.38), (0.45, 0.3, 0.2), (0.98, 0.82, 0.68)]
HEAD_FWD = 1  # head-bone axis the face looks along (z sign); checked on stills of the 'human' rig

def _spiral_eyes(mb):
    w_, bk = mat('paint_white', (1, 1, 1)), mat('paint_white', (0.02, 0.02, 0.03))
    for sx in (-1, 1):
        cx, cy, cz = sx * 0.04, 0.135, HEAD_FWD * 0.096
        mb.cyl(w_, 0.032, 0.01, T(cx, cy, cz) @ RX(0), segs=24)
        mb.sweep(bk, [(cx + 0.028 * t * math.cos(t * 12.6), cy + 0.028 * t * math.sin(t * 12.6), cz + HEAD_FWD * 0.007) for t in [i / 40 for i in range(41)]], 0.0032, rsegs=6)
def _headband(mb):
    mb.torus(mat('paint_white', (0.9, 0.1, 0.08)), 0.1, 0.014, T(0, 0.205, 0.005) @ RX(90), segs=48, rsegs=10)
    mb.box(mat('paint_white', (0.9, 0.1, 0.08)), [0.02, 0.09, 0.012], T(0.03, 0.17, -HEAD_FWD * 0.11) @ RZ(25))   # knot tails at the back
def _wet(mb):
    rr = random.Random(9); dm = mat('paint_white', (0.45, 0.75, 1.0))
    for _ in range(16):
        a = rr.uniform(0, 2 * math.pi); y = rr.uniform(-0.25, 0.22); R = 0.14 if y > 0 else 0.22
        mb.sphere(dm, 1.0, T(math.cos(a) * R, y, math.sin(a) * R) @ Matrix.Diagonal((0.011, 0.02, 0.011, 1)), segs=10)
HEAD_PROPS = {'spiral_eyes': _spiral_eyes, 'headband': _headband, 'wet': _wet}

# ---------------------------------------------------------------- world
wspec = spec.get('world', {})
world = bpy.data.worlds.new('world'); world.use_nodes = True; scene.world = world
wn = world.node_tree; bg = wn.nodes['Background']
SUN_EL, SUN_ROT = wspec.get('sun_elevation', 35), wspec.get('sun_rotation', 140)
if wspec.get('hdri'):
    env = wn.nodes.new('ShaderNodeTexEnvironment'); h_ = wspec['hdri']  # a path or a catalog name (scripts/blender/cache/<name>/env.hdr)
    env.image = bpy.data.images.load(h_ if os.path.exists(h_) else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cache', h_, 'env.hdr'))
    wn.links.new(env.outputs['Color'], bg.inputs['Color'])
elif wspec.get('color'):  # a plain studio backdrop colour (dark desk scenes: deep purple)
    bg.inputs['Color'].default_value = (*wspec['color'], 1)
elif wspec.get('gradient'):  # art-directed sky: [zenith, horizon] colours (ref C: deep blue overhead, pale at the horizon)
    zc, hc = wspec['gradient']; tc_ = wn.nodes.new('ShaderNodeTexCoord'); sp_ = wn.nodes.new('ShaderNodeSeparateXYZ'); wn.links.new(tc_.outputs['Generated'], sp_.inputs['Vector'])
    pw = wn.nodes.new('ShaderNodeMath'); pw.operation = 'POWER'; pw.inputs[1].default_value = 0.3; pw.use_clamp = True; wn.links.new(sp_.outputs['Z'], pw.inputs[0])
    mx_ = wn.nodes.new('ShaderNodeMix'); mx_.data_type = 'RGBA'; ms(mx_.inputs, 'A').default_value = (*hc, 1); ms(mx_.inputs, 'B').default_value = (*zc, 1)
    wn.links.new(pw.outputs[0], mx_.inputs['Factor']); wn.links.new(ms(mx_.outputs, 'Result'), bg.inputs['Color'])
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
if wspec.get('reflect'):  # an HDRI lights and reflects in metal (rich, real-world reflections) while the camera still sees the art-directed sky
    wo = wn.nodes['World Output']; seen = wo.inputs['Surface'].links[0].from_socket
    env = wn.nodes.new('ShaderNodeTexEnvironment'); h_ = wspec['reflect']
    env.image = bpy.data.images.load(h_ if os.path.exists(h_) else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cache', h_, 'env.hdr'))
    rot = wn.nodes.new('ShaderNodeMapping'); rot.inputs['Rotation'].default_value = (0, 0, math.radians(wspec.get('reflect_rotation', 0)))
    tc2 = wn.nodes.new('ShaderNodeTexCoord'); wn.links.new(tc2.outputs['Generated'], rot.inputs['Vector']); wn.links.new(rot.outputs['Vector'], env.inputs['Vector'])
    rb = wn.nodes.new('ShaderNodeBackground'); rb.inputs['Strength'].default_value = wspec.get('reflect_strength', 1.0); wn.links.new(env.outputs['Color'], rb.inputs['Color'])
    lp = wn.nodes.new('ShaderNodeLightPath'); mxr = wn.nodes.new('ShaderNodeMixShader')
    wn.links.new(lp.outputs['Is Camera Ray'], mxr.inputs['Fac']); wn.links.new(rb.outputs['Background'], mxr.inputs[1]); wn.links.new(seen, mxr.inputs[2])
    wn.links.new(mxr.outputs['Shader'], wo.inputs['Surface'])
sun =bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy = wspec.get('sun_strength', 4.0); sun.data.angle = math.radians(wspec.get('sun_angle', 1.5))  # bigger = softer shadows, smaller hotspot
sun.data.color = wspec.get('sun_color', (1.0, 0.96, 0.9))
sun.rotation_euler = Euler((math.radians(90 - SUN_EL), 0, math.radians(SUN_ROT + 90)))
scene.collection.objects.link(sun)
if any(b.get('light') for b in spec['beats']):  # per-beat key light (time of day / mood change), switched on the beat's first frame
    base_lt = {'sun_elevation': SUN_EL, 'sun_rotation': SUN_ROT, 'sun_strength': sun.data.energy, 'sun_color': tuple(sun.data.color)}
    def key_sun(lt, f):
        sun.rotation_euler = Euler((math.radians(90 - lt['sun_elevation']), 0, math.radians(lt['sun_rotation'] + 90))); sun.keyframe_insert('rotation_euler', frame=f)
        sun.data.energy, sun.data.color = lt['sun_strength'], lt['sun_color']; sun.data.keyframe_insert('energy', frame=f); sun.data.keyframe_insert('color', frame=f)
    prev = None
    for b in spec['beats']:
        lt = {**base_lt, **b.get('light', {})}; f = sec(b['start'])
        if prev: key_sun(prev, f - 1)  # hold the previous beat's light up to here: a switch, not a slow drift (Blender 5 has no simple fcurve access)
        key_sun(lt, f); prev = lt
if g != 'none':
    gs = wspec.get('ground_size', 4000); gz = wspec.get('ground_z', 0.0)
    me = bpy.data.meshes.new('ground'); bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=gs / 2); bm.to_mesh(me); bm.free()
    me.materials.append(mat({'grass': 'grass', 'clouds': 'cloud_sea', 'rock': 'rock', 'dirt': 'dirt', 'concrete': 'concrete', 'water': 'water'}.get(g, 'grass')))
    go = bpy.data.objects.new('ground', me); go.location.z = gz; scene.collection.objects.link(go)
if wspec.get('fog'):  # aerial haze / dusty room: a thin world volume (light shafts from the sun and lamps)
    fv = wn.nodes.new('ShaderNodeVolumeScatter'); fv.inputs['Density'].default_value = wspec['fog']
    wn.links.new(fv.outputs['Volume'], wn.nodes['World Output'].inputs['Volume'])
if wspec.get('bloom', True):  # glow around lamps, screens and sparks (Blender 5 compositor node group)
    try:
        ng = bpy.data.node_groups.new('comp', 'CompositorNodeTree'); scene.compositing_node_group = ng
        ng.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
        rl = ng.nodes.new('CompositorNodeRLayers'); gl = ng.nodes.new('CompositorNodeGlare'); go_ = ng.nodes.new('NodeGroupOutput')
        for k, v in (('Type', 'Bloom'), ('Threshold', 1.0), ('Strength', 0.4), ('Size', 0.5)):
            if k in gl.inputs:
                try: gl.inputs[k].default_value = v
                except Exception: pass
        try: gl.glare_type = 'BLOOM'
        except Exception: pass
        ng.links.new(rl.outputs['Image'], gl.inputs['Image']); ng.links.new(gl.outputs['Image'], go_.inputs[0])
    except Exception as e: print('bloom skipped:', e)

# ---------------------------------------------------------------- assets (CC0 glTF from scripts/blender/assets.json)
HERE = os.path.dirname(os.path.abspath(__file__))
CATALOG = {a['name']: a for a in json.load(open(os.path.join(HERE, 'assets.json')))['assets']}
ARMS = {}  # spec id -> armature inside its asset, for "play" actions

def asset_file(name):
    if os.path.exists(name): return name
    for f in ('model.glb', 'model.gltf', 'env.hdr'):
        p = os.path.join(HERE, 'cache', name, f)
        if os.path.exists(p): return p
    raise SystemExit(f'asset {name} not downloaded: npx tsx src/blender/assets.ts {name}')

def nla_play(arm, name, frame):
    """Play the asset's clip whose name ends with `name` (Walk, Idle, Punch, PickUp...) from `frame`, looping; later clips stack above."""
    act = next((a for a in bpy.data.actions if a.name.lower().endswith(name.lower()) and a.name in ARM_ACTIONS.get(arm.name, [])), None) \
        or next((a for a in bpy.data.actions if name.lower() in a.name.lower() and a.name in ARM_ACTIONS.get(arm.name, [])), None)
    if not act: print('no clip', name, 'on', arm.name, ARM_ACTIONS.get(arm.name)); return
    ad = arm.animation_data or arm.animation_data_create(); ad.action = None
    for t_ in ad.nla_tracks:  # earlier clips stop where this one has blended in: a clip that keys only some bones (Man_Idle) let the looping Death clip below show through
        for s_ in t_.strips:
            n_ = max(1.0, s_.action_frame_end - s_.action_frame_start)
            if s_.frame_end > frame + 4: s_.repeat = max(0.05, (frame + 4 - s_.frame_start) / n_)
    tr = ad.nla_tracks.new(); st = tr.strips.new(act.name, int(frame), act)
    st.repeat = max(1.0, (sec(spec['beats'][-1]['end']) + 24 - frame) / max(1.0, act.frame_range[1] - act.frame_range[0]))
    st.blend_in = 4 if frame > 1 else 0
ARM_ACTIONS = {}
# real-world tool sizes (metres) for a character's "hold"
TOOL_SIZE = {'hammer': {'radius': 0.014, 'length': 0.33}, 'torch': {'radius': 0.012, 'length': 0.1}, 'rivet_gun': {'radius': 0.035, 'length': 0.28},
             'wrench': {'radius': 0.02, 'length': 0.22}}

def load_asset(o):
    """Import a glTF into its own collection, fit it to the catalog height (base centred on the origin) and return an empty instancing it.
    Characters stay real objects (their armature plays NLA clips)."""
    a = CATALOG.get(o['asset'], {}); path = asset_file(o['asset'])
    before_o, before_a = set(bpy.data.objects), set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [x for x in bpy.data.objects if x not in before_o]
    if a.get('keep'):  # catalog "keep": a regex of object names to use (Poly Haven ships variants side by side: two hydrants)
        for x in [x for x in new if not re.search(a['keep'], x.name)]: bpy.data.objects.remove(x)
        new = [x for x in bpy.data.objects if x not in before_o]
    hit_ = set(); a = {**a, 'recolor': o.get('recolor', a.get('recolor'))}  # a crowd member's own colours win over the catalog's
    for x in new if a.get('recolor') else []:  # catalog "recolor": {material name: rgb} (the comedy hero's blue t-shirt)
        for sl in getattr(x, 'material_slots', []):
            col_ = a['recolor'].get(sl.material.name.split('.')[0]) if sl.material else None
            b_ = next((n for n in sl.material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None) if col_ else None
            if b_: b_.inputs['Base Color'].default_value = (*col_, 1); hit_.add(sl.material.name.split('.')[0])
    if a.get('recolor') and not hit_:  # a recolour that matched nothing = the plain white figure on screen (cg-flight): stop
        raise SystemExit(f"asset {o['asset']}: recolor {list(a['recolor'])} matched no material")
    # see-through materials of fetched models (black base, transmission / alpha blend) render black in Eevee: our own glass instead
    # (the Objaverse perfume bottle was a black box with its insides showing, c9/ppf-grid.png); a tinted liquid keeps a pale amber
    for x in new:
        for sl in getattr(x, 'material_slots', []):
            b_ = next((n for n in sl.material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None) if sl.material and sl.material.use_nodes else None
            if b_ and (b_.inputs['Transmission Weight'].default_value > 0.05 or (b_.inputs['Alpha'].default_value < 0.95 and not b_.inputs['Alpha'].is_linked)):
                liquid = b_.inputs['Transmission Weight'].default_value < 0.5
                sl.material = mat('glass', (1.0, 0.72, 0.35) if liquid else None)
    coll = bpy.data.collections.new(o['id'] + '_asset')
    for x in new:
        for c in list(x.users_collection): c.objects.unlink(x)
        coll.objects.link(x)
    fit = bpy.data.objects.new(o['id'] + '_fit', None); coll.objects.link(fit)
    for x in new:
        if x.parent is None: x.parent = fit
    bpy.context.view_layer.update()
    dg_ = bpy.context.evaluated_depsgraph_get()
    pts = [x.matrix_world @ Vector(c) for x in new if x.type == 'MESH' for c in x.bound_box] or [Vector((0, 0, 0)), Vector((1, 1, 1))]
    if a.get('rot'):  # catalog "rot": rest pose (the hand drill lies on its side, not on its bit), height = after it; coll is not in the scene yet, so rotate the points by hand
        fit.rotation_euler = Euler([math.radians(v) for v in a['rot']]); R_ = fit.rotation_euler.to_matrix(); pts = [R_ @ p for p in pts]
    lo = Vector([min(p[i] for p in pts) for i in range(3)]); hi = Vector([max(p[i] for p in pts) for i in range(3)])
    k = o.get('height', a.get('height', 1.0)) / max(1e-6, hi.z - lo.z)
    fit.scale = (k, k, k); fit.location = (-(lo.x + hi.x) / 2 * k, -(lo.y + hi.y) / 2 * k, -lo.z * k)
    arm = next((x for x in new if x.type == 'ARMATURE'), None)
    if arm:  # bone display shapes (a big icosphere in the Quaternius rigs) are not part of the character
        for sh in {pb.custom_shape for pb in arm.pose.bones if pb.custom_shape}: sh.hide_render = sh.hide_viewport = True
        ARMS[o['id']] = arm; ARM_ACTIONS[arm.name] = [x.name for x in bpy.data.actions if x not in before_a]
        if arm.animation_data: arm.animation_data.action = None
        nla_play(arm, o.get('anim', 'Idle'), 1)
        bn = next((b for b in ('Palm.R', 'Fist.R', 'RightHand') if b in arm.data.bones), None)
        if o.get('hold') and bn:  # a real-size tool (metres) in the right hand, riding the hand bone through every clip
            tl = {'id': o['id'] + '_tool', 'part': o['hold'], **TOOL_SIZE.get(o['hold'], {})}
            tob = bpy.data.objects.new(tl['id'], part_mesh(tl)); coll.objects.link(tob)
            tob.parent = arm; tob.parent_type = 'BONE'; tob.parent_bone = bn
            S = k * arm.matrix_world.to_scale().x / o.get('hold_scale', 1.5)  # armature units -> metres; tools a bit oversize read on a phone
            g_, _ = grip(tl); hr = [math.radians(x) for x in o.get('hold_rot', [90, 0, 0])]
            tob.matrix_basis = Euler(hr).to_matrix().to_4x4() @ Matrix.Diagonal((1 / S, 1 / S, 1 / S, 1)) @ g_.inverted()
            tob.matrix_parent_inverse = Matrix.Translation((0, -arm.data.bones[bn].length * 0.5, 0))
        hb = next((b for b in ('Head', 'mixamorig:Head') if b in arm.data.bones), None)
        for sp in o.get('props', []) if hb else []:  # state props riding the head bone (spiral eyes, headband, wet drops): shown by actions
            pid = f"{o['id']}_{sp}"; sob = bpy.data.objects.new(pid, part_mesh({'id': pid, 'part': 'stateprop', 'kind': sp})); coll.objects.link(sob)
            sob.parent = arm; sob.parent_type = 'BONE'; sob.parent_bone = hb
            S = k * arm.matrix_world.to_scale().x  # armature units -> metres
            sob.matrix_parent_inverse = Matrix.Translation((0, -arm.data.bones[hb].length, 0))  # bone tail -> neck top
            sob.matrix_basis = Matrix.Diagonal((1 / S, 1 / S, 1 / S, 1))
            OBJ[pid] = sob; STATE[pid] = {'loc': Vector(sob.location), 'rot': Vector(sob.rotation_euler), 'scale': Vector(sob.scale), 'hidden': True}
    root =bpy.data.objects.new(o['id'], None); root.instance_type = 'COLLECTION'; root.instance_collection = coll
    if o.get('material') == 'foil':  # wrap the whole asset in foil (the cabin in ref A)
        fm = mat('foil')
        for x in new:
            if x.type == 'MESH': x.data.materials.clear(); x.data.materials.append(fm)
    return root

CROWD_ANIMS = ['Man_Clapping', 'Man_Clapping', 'Man_Clapping', 'Man_Jump', 'Man_Idle']
PANTS = [(0.08, 0.1, 0.2), (0.15, 0.13, 0.12), (0.35, 0.3, 0.22), (0.05, 0.05, 0.06), (0.25, 0.28, 0.35)]
HAIR = [(0.03, 0.02, 0.015), (0.2, 0.1, 0.04), (0.5, 0.35, 0.15), (0.12, 0.12, 0.12), (0.6, 0.6, 0.58)]

def crowd(o):
    """Cheering crowd in area `size` [w, d] around the origin: `count` CC0 Quaternius people (assets man / woman) on a jittered grid, each
    with its own height, shirt / trousers / skin / hair, facing forward (-Y) +-30 deg, clapping / jumping / idle at its own phase and speed."""
    rr = random.Random(o.get('seed', 11)); w, d = o.get('size', [6, 2.4])[:2]; n = o.get('count', 12)
    rows = 2 if d < 2.5 else 3; cols = math.ceil(n / rows); root = bpy.data.objects.new(o['id'], None)
    for i in range(n):
        r_, c = divmod(i, cols); woman = rr.random() < 0.25
        m = {'id': f"{o['id']}_{i}", 'asset': 'woman' if woman else 'man', 'height': rr.uniform(1.58, 1.9),
             'anim': rr.choice(['Jump', 'Idle', 'Idle']) if woman else rr.choice(CROWD_ANIMS),
             **({} if woman else {'recolor': {'Shirt': rr.choice(CROWD_COLORS), 'Pants': rr.choice(PANTS), 'Skin': rr.choice(SKIN_TONES), 'Hair': rr.choice(HAIR)}})}
        ch = load_asset(m); scene.collection.objects.link(ch); ch.parent = root
        ch.location = ((c + 0.5 + (0.5 if r_ % 2 else 0)) / (cols + 0.5) * w - w / 2 + rr.uniform(-0.15, 0.15), (r_ + 0.5) / rows * d - d / 2 + rr.uniform(-0.15, 0.15), 0)
        ch.rotation_euler.z = math.radians(rr.uniform(-30, 30))
        for t_ in ARMS[m['id']].animation_data.nla_tracks:  # own phase and tempo: a crowd in lockstep reads as copies
            for s_ in t_.strips: s_.scale = rr.uniform(0.85, 1.15); s_.frame_start_ui = 1 - rr.randint(0, 20)
    return root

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

SHADER_CUT = {'box', 'plane', 'mountain', 'tube', 'building', 'rails', 'floor', 'stage'}
# a hand with "holds": "<tool id>" grips that tool: sized to its handle, parented at its grip point, shown/hidden with it
HOLDERS = {}
for o in spec['objects']:
    if o.get('holds'):
        t = next(x for x in spec['objects'] if x['id'] == o['holds']); HOLDERS.setdefault(t['id'], []).append(o['id'])
        o.setdefault('radius', grip(t)[1])  # tool-local units: the hand inherits the tool's scale
        if t.get('hidden'): o['hidden'] = True
for b in spec['beats']:
    if b.get('actions'): b['actions'] = [x for a in b['actions'] for x in [a] + ([{**a, 'id': h} for h in HOLDERS.get(a['id'], [])] if a['do'] in ('show', 'hide') else [])]
needs_unique = {a['id'] for b in spec['beats'] for a in b.get('actions', []) if a['do'] in ('glow', 'color', 'cool')}
for o in spec['objects']:
    if o['part'] == 'light':
        ld = bpy.data.lights.new(o['id'], o.get('kind', 'POINT').upper()); ld.energy = o.get('energy', 500); ld.color = o.get('color', (1, 0.95, 0.85))
        if ld.type == 'AREA': ld.size = o.get('radius', 2)
        ob = bpy.data.objects.new(o['id'], ld)
    elif o['part'] == 'asset':
        ob = load_asset(o)
    elif o['part'] == 'crowd':
        ob = crowd(o)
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
    if o.get('holds'): ob.parent = OBJ[o['holds']]; ob.matrix_basis = grip(next(x for x in spec['objects'] if x['id'] == o['holds']))[0]
    if o['part'] == 'stage':
        stage_lights(ob, o)
        if o['id'] in STAGE_FLOOR:  # floor slab with holes [x, y, r, square] (manhole shafts): its own object, cut once and baked below
            fm_, fs_, fx_ = STAGE_FLOOR[o['id']]; m_ = MB(); m_.box(fm_, fs_, fx_); fl = bpy.data.objects.new(o['id'] + '_floor', m_.finish(o['id'] + '_floor'))
            scene.collection.objects.link(fl); fl.parent = ob
            for k_, h in enumerate(o['holes']):
                cm_ = MB(); hr_ = h[2] if len(h) > 2 else o.get('hole_radius', 0.4)
                if len(h) > 3 and h[3]: cm_.box(mat('section'), [hr_ * 2, hr_ * 2, fs_[2] * 4 + 1], T(h[0], h[1], 0))
                else: cm_.cyl(mat('section'), hr_, fs_[2] * 4 + 1, T(h[0], h[1], 0), segs=48)
                co_ = bpy.data.objects.new(f"{o['id']}_hole{k_}", cm_.finish(f"{o['id']}_hole{k_}")); scene.collection.objects.link(co_); co_.parent = fl; co_.hide_render = co_.hide_viewport = True
                bo = fl.modifiers.new(f'hole{k_}', 'BOOLEAN'); bo.object = co_; bo.operation = 'DIFFERENCE'; bo.solver = 'EXACT'
            OBJ[o['id'] + '_floor'] = fl
        for ex in STAGE_EXTRA.get(o['id'], []):  # set dressing that needs its own object (facades: window grid per building)
            eo = bpy.data.objects.new(ex['id'], part_mesh(ex)); scene.collection.objects.link(eo); eo.parent = ob; eo.location = ex['loc']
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
        if o.get('holes') and o['part'] != 'stage':  # [[x, y], ...] through the local Z thickness; countersunk for flush rivets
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
            try: bo.material_mode = 'TRANSFER'  # cut faces take the cutter's beige "section" material (ref C cross-sections)
            except Exception: pass
            try: bo.solver = os.environ.get('BLEND_SOLVER', 'MANIFOLD')  # Blender 4.5+: ~10x faster than EXACT; re-evaluated every frame (and blur step)
            except Exception: bo.use_self = True; bo.use_hole_tolerant = True
    sc_ = o.get('scatter')  # {"count", "area": [x0, y0, x1, y1], "avoid": [[x, y, r]], "scale": [a, b]}: linked copies (forests, rocks)
    if sc_:
        x0, y0, x1, y1 = sc_['area']; n = 0; tries = 0
        while n < sc_['count'] and tries < sc_['count'] * 20:
            tries += 1; x, y = rnd.uniform(x0, x1), rnd.uniform(y0, y1)
            if any((x - ax) ** 2 + (y - ay) ** 2 < ar ** 2 for ax, ay, ar in sc_.get('avoid', [])): continue
            c = bpy.data.objects.new(f"{o['id']}_{n}", ob.data); scene.collection.objects.link(c); n += 1
            if ob.instance_type == 'COLLECTION': c.instance_type, c.instance_collection = 'COLLECTION', ob.instance_collection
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
    if o.get('holes') and o['part'] != 'stage': bpy.data.objects.remove(bpy.data.objects[o['id'] + '_holes'])
    if o.get('carve'): bpy.data.objects.remove(OBJ.pop(o['id'])); STATE.pop(o['id'])

# toon ink outline: an inverted hull per mesh (solidify outwards, flipped normals, black back-face-culled material). Free in Eevee;
# Freestyle took minutes per frame on the airliner's rivet detail. Stage floors/backdrops stay clean (their hull would be metres thick).
if spec.get('toon'):
    ink = bpy.data.materials.new('ink'); ink.use_nodes = True; nt_ = ink.node_tree; nt_.nodes.clear()
    em_ = nt_.nodes.new('ShaderNodeEmission'); em_.inputs['Color'].default_value = (0.02, 0.015, 0.03, 1)
    nt_.links.new(em_.outputs[0], nt_.nodes.new('ShaderNodeOutputMaterial').inputs['Surface']); ink.use_backface_culling = True
    bare = {o['id'] for o in spec['objects'] if o['part'] in ('stage', 'smoke', 'light')} | {k for k in OBJ if k.endswith('_floor')}
    for ob in list(bpy.data.objects):
        if ob.type != 'MESH' or ob.name.split('.')[0] in bare or ob.name == 'section' or (ob.hide_render and not ob.animation_data): continue
        if any(m.type == 'ARMATURE' for m in ob.modifiers) or ob.parent_type == 'BONE': continue  # skinned / bone-riding meshes burst into black shards
        me = ob.data
        if 'ink' not in [m.name for m in me.materials if m]: me.materials.append(ink)
        sm = ob.modifiers.new('ink', 'SOLIDIFY'); sm.thickness = (max(ob.dimensions) / max(1e-6, max(ob.scale))) * 0.012 or 0.01  # local units
        sm.offset = 1; sm.use_flip_normals = True; sm.use_rim = False; sm.material_offset = len(me.materials)  # clamps to the last slot: ink

# wear pass on every opaque PBR material (anti toy look): ambient occlusion darkens creases and contact areas, and a fine noise
# varies the roughness (fingerprints, polish marks). Emissive/glass/sky materials stay clean. spec "wear": 0 turns it off.
WEAR = spec.get('wear', 1.0)
SCRATCH = os.path.join(HERE, 'cache', 'tex_metal', 'rough.jpg')
for m in list(bpy.data.materials) if WEAR else []:
    if not m.node_tree or m.name.split('.')[0] in ('hot', 'lamp', 'glass', 'cloud_sea', 'crack', 'dark_glass', 'water', 'earth', 'moon') or 'smoke' in m.name: continue  # a planet has no grime
    nt = m.node_tree; b = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not b or b.inputs['Emission Strength'].default_value > 0 or b.inputs['Transmission Weight'].default_value > 0: continue
    ao = nt.nodes.new('ShaderNodeAmbientOcclusion'); ao.inputs['Distance'].default_value = spec.get('wear_dist', 1.0)
    mr = nt.nodes.new('ShaderNodeMapRange'); mr.inputs['To Min'].default_value = 1 - 0.45 * WEAR; nt.links.new(ao.outputs['AO'], mr.inputs['Value'])
    mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs['Factor'].default_value = 1.0
    bc = b.inputs['Base Color']
    if bc.is_linked: nt.links.new(bc.links[0].from_socket, ms(mx.inputs, 'A'))
    else: ms(mx.inputs, 'A').default_value = tuple(bc.default_value)
    nt.links.new(mr.outputs['Result'], ms(mx.inputs, 'B'))
    # grime: low-frequency smudges multiply the colour (no surface is evenly clean)
    gn = nt.nodes.new('ShaderNodeTexNoise'); gn.inputs['Scale'].default_value = spec.get('wear_scale', 3.0) * 0.35; gn.inputs['Detail'].default_value = 6
    gr = nt.nodes.new('ShaderNodeMapRange'); gr.inputs['From Min'].default_value, gr.inputs['From Max'].default_value = 0.35, 0.75
    gr.inputs['To Min'].default_value = 1 - 0.22 * WEAR; nt.links.new(gn.outputs['Fac'], gr.inputs['Value'])
    mg = nt.nodes.new('ShaderNodeMix'); mg.data_type = 'RGBA'; mg.blend_type = 'MULTIPLY'; mg.inputs['Factor'].default_value = 1.0
    nt.links.new(ms(mx.outputs, 'Result'), ms(mg.inputs, 'A')); nt.links.new(gr.outputs['Result'], ms(mg.inputs, 'B'))
    # per-object variation: Object Info random shifts hue / saturation / value a little, so two barrels (or facades) of one material differ
    oi = nt.nodes.new('ShaderNodeObjectInfo'); hs = nt.nodes.new('ShaderNodeHueSaturation')
    for sock, lo_, hi_ in (('Hue', 0.485, 0.515), ('Saturation', 0.85, 1.12), ('Value', 0.86, 1.06)):
        mp = nt.nodes.new('ShaderNodeMapRange'); mp.inputs['To Min'].default_value, mp.inputs['To Max'].default_value = lo_, hi_
        nt.links.new(oi.outputs['Random'], mp.inputs['Value']); nt.links.new(mp.outputs['Result'], hs.inputs[sock])
    nt.links.new(ms(mg.outputs, 'Result'), hs.inputs['Color']); nt.links.new(hs.outputs['Color'], bc)
    rg = b.inputs['Roughness']
    if not rg.is_linked:
        r0 = rg.default_value; rr = nt.nodes.new('ShaderNodeMapRange')
        if (b.inputs['Metallic'].default_value > 0.5 or m.name.split('.')[0] in ('paint_white', 'paint_blue', 'primer')) and os.path.exists(SCRATCH):  # metal + paint: real scratches + smudges from a scanned plate's roughness
            n_ = nt.nodes.new('ShaderNodeTexImage'); n_.image = bpy.data.images.load(SCRATCH, check_existing=True); n_.image.colorspace_settings.name = 'Non-Color'
            n_.projection = 'BOX'; n_.projection_blend = 0.3; nt.links.new(tex_coord(nt, spec.get('wear_scale', 3.0) * 0.5), n_.inputs['Vector'])
            rr.inputs['To Min'].default_value, rr.inputs['To Max'].default_value = max(0.02, r0 - 0.08 * WEAR), min(1.0, r0 + 0.22 * WEAR)
            nt.links.new(n_.outputs['Color'], rr.inputs['Value'])
        else:
            n_ = nt.nodes.new('ShaderNodeTexNoise'); n_.inputs['Scale'].default_value = spec.get('wear_scale', 3.0); n_.inputs['Detail'].default_value = 8
            rr.inputs['To Min'].default_value, rr.inputs['To Max'].default_value = max(0.02, r0 - 0.12 * WEAR), min(1.0, r0 + 0.12 * WEAR)
            nt.links.new(n_.outputs['Fac'], rr.inputs['Value'])
        nt.links.new(rr.outputs['Result'], rg)

# ---------------------------------------------------------------- object animation
def key_state(oid, frame, paths=('location', 'rotation_euler', 'scale')):
    ob, st = OBJ[oid], STATE[oid]
    ob.location, ob.rotation_euler, ob.scale = st['loc'], Euler(st['rot']), st['scale']
    for path in paths: ob.keyframe_insert(path, frame=frame)

# the channels a plain action keys: a roll (rotate + move in one window) or a fall (move + tilt) must not re-key the other's
# channel at its start frame (that key held the already-moved state: the barrel jumped to its end spot on the first frame)
ACTION_PATHS = {'move': ('location',), 'rotate': ('rotation_euler',), 'open': ('rotation_euler',), 'spin': ('rotation_euler', 'location'),
                'scale': ('scale',), 'squash': ('scale',), 'grow': ('scale',), 'appear': ('scale',), 'vanish': ('scale',)}

def key_visible(oid, frame, visible):
    for ob in [OBJ[oid], *(OBJ[oid].children_recursive if OBJ[oid].type == 'EMPTY' else [])]:  # a crowd root: its people too
        ob.hide_render = not visible; ob.hide_viewport = not visible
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

AXIS = {'x': 0, 'y': 1, 'z': 2}; SNAPS = []
for b in spec['beats']:
    t0b, t1b = b['start'], b['end']; dur = t1b - t0b
    for a in b.get('actions', []):
        oid = a['id']; st = STATE[oid]; do = a['do']
        fa, fb = a.get('at', [0.15, 0.85])
        f0, f1 = sec(t0b + fa * dur), max(sec(t0b + fa * dur) + 1, sec(t0b + fb * dur))
        if do == 'show': key_visible(oid, f0, True); continue
        if do == 'hide': key_visible(oid, f1, False); continue
        if do in ('glow', 'cool', 'color'):
            if oid not in UNIQUE: print('no own material to glow on', oid); continue  # a model asset keeps its textures
            m = UNIQUE[oid]; bs = m.node_tree.nodes[m['bsdf']]
            sock, val = ('Base Color', (*a['to'], 1)) if do == 'color' else ('Emission Strength', min(4.0, a.get('to', 0.0 if do == 'cool' else 4.0)))
            if do == 'color' and 'Emission Color' in bs.inputs: key_mat(oid, f0, 'Emission Color', (*a['to'], 1)); key_mat(oid, f1, 'Emission Color', (*a['to'], 1))  # a glow takes the heat colour, not white
            if do == 'glow' and 'Emission Color' in bs.inputs and tuple(bs.inputs['Emission Color'].default_value)[:3] == (1.0, 1.0, 1.0): bs.inputs['Emission Color'].default_value = bs.inputs['Base Color'].default_value  # exposure guard: an untinted white emission blew the subject out
            key_mat(oid, f0, sock, tuple(bs.inputs[sock].default_value) if do == 'color' else bs.inputs[sock].default_value)
            key_mat(oid, f1, sock, val); continue
        if do == 'shake':  # baked jitter, ends where it started
            amp = a.get('amount', 0.02); base = Vector(st['loc']); ax = a.get('axis')
            for f in range(f0, f1 + 1):
                d = Vector((rnd.uniform(-amp, amp), rnd.uniform(-amp, amp), rnd.uniform(-amp, amp) * 0.5))
                if ax: d = Vector([d[i] if i == AXIS[ax] else 0 for i in range(3)]) * 2
                st['loc'] = base + (d if f < f1 else Vector()); key_state(oid, f)
            st['loc'] = base; continue
        if do == 'crank':  # slider-crank engine cycle baked per frame: this object (the crank web) turns `turns` times about Y round its loc;
            # `link`: piston (origin `off` below its pin) slides on the bore axis, rod spans pin -> piston pin, pin rides the crank radius,
            # intake / exhaust valves dip by `lift` in strokes 1 / 4 of every 2 turns, `fire` shows for the first half of the power stroke
            L_ = a['link']; rc, l = L_['radius'], L_['rod_len']; c = Vector(st['loc']); r0 = Vector(st['rot']); n = f1 - f0
            base = {k: Vector(STATE[L_[k]]['loc']) for k in ('intake', 'exhaust') if L_.get(k)}; fire_on = None
            for f in range(f0, f1 + 1):
                th = 2 * math.pi * (a.get('phase', 0) + a.get('turns', 2) * (f - f0) / max(1, n)); s, co_ = math.sin(th), math.cos(th)  # phase: start, in turns
                pin = c + Vector((rc * s, 0, rc * co_)); zp = c.z + rc * co_ + math.sqrt(max(1e-9, l * l - (rc * s) ** 2))
                st['rot'] = r0 + Vector((0, th, 0)); key_state(oid, f)
                ps = STATE[L_['piston']]; ps['loc'] = Vector((c.x, ps['loc'][1], zp + L_.get('off', 0))); key_state(L_['piston'], f)
                rs = STATE[L_['rod']]; rs['loc'] = Vector(((pin.x + c.x) / 2, rs['loc'][1], (pin.z + zp) / 2)); rs['rot'] = Vector((0, math.asin(-rc * s / l), 0)); key_state(L_['rod'], f)
                if L_.get('pin'): pn = STATE[L_['pin']]; pn['loc'] = Vector((pin.x, pn['loc'][1], pin.z)); key_state(L_['pin'], f)
                stroke, ph = int(th // math.pi) % 4, (th % math.pi) / math.pi
                for k, sk in (('intake', 0), ('exhaust', 3)):
                    if k in base: vs = STATE[L_[k]]; vs['loc'] = base[k] - Vector((0, 0, L_.get('lift', 0) * (math.sin(math.pi * ph) if stroke == sk else 0))); key_state(L_[k], f)
                on = stroke == 2 and ph < 0.5
                if L_.get('fire') and on != fire_on: key_visible(L_['fire'], f, on); fire_on = on
            if L_.get('fire') and fire_on: key_visible(L_['fire'], f1 + 1, False)
            continue
        if do == 'play':  # switch a character's clip (Walk, Idle, Punch, PickUp...) at the window start; keys no transform
            if oid in ARMS: nla_play(ARMS[oid], a.get('anim', 'Idle'), f0)
            continue
        if do == 'place':  # instant jump to `to` on the window's first frame (teleport between sets while the camera whips)
            key_state(oid, f0)
            if 'to' in a: st['loc'] = Vector(a['to'])
            if 'rot' in a: st['rot'] = Vector([math.radians(x) for x in a['rot']])
            key_state(oid, f0 + 1); SNAPS.append((oid, f0)); continue
        if do == 'loosen':  # fastener vibrating loose: stick-slip axial creep `by` + `turns` about `axis`, growing buzz + wobble
            i = AXIS[a.get('axis', 'z')]; base, r0 = Vector(st['loc']), Vector(st['rot']); by = Vector(a.get('by', (0, 0, 0)))
            tilt_ax = [j for j in range(3) if j != i]
            for k, (c, sp, tx, ty, jit) in enumerate(motion.loosen(f1 - f0 + 1, a.get('turns', 0), a.get('wobble', 4), a.get('amount', 0), rnd.randrange(1 << 30))):
                r = Vector(r0); r[i] += sp; r[tilt_ax[0]] += math.radians(tx); r[tilt_ax[1]] += math.radians(ty)
                st['loc'], st['rot'] = base + by * c + Vector(jit), r; key_state(oid, f0 + k)
            continue
        paths = ACTION_PATHS.get(do, ('location', 'rotation_euler', 'scale'))
        if do == 'spin' and 'by' not in a: paths = ('rotation_euler',)
        key_state(oid, f0, paths); s0 = [Vector(st['loc']), Vector(st['rot']), Vector(st['scale'])]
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
            if f0 > 1: key_state(oid, f0 - 1, paths)  # earlier beats keep it full size (the first key, scale 0, held back to frame 1: a gauge seen before its grow was a line)
            st['scale'] = s0; key_state(oid, f0, paths); st['scale'] = s; s0 = [Vector(st['loc']), Vector(st['rot']), Vector(s0)]
        elif do == 'appear':
            s = Vector(st['scale'])
            if f0 > 1: key_state(oid, f0 - 1, paths)
            st['scale'] = s * 0.001; key_state(oid, f0, paths); st['scale'] = s; s0[2] = s * 0.001
        elif do == 'vanish': st['scale'] = Vector(st['scale']) * 0.001
        elif do == 'open':  # door swing about its hinge (local Z)
            r = Vector(st['rot']); r[2] += math.radians(a.get('amount', -100)); st['rot'] = r
        else: raise SystemExit(f'unknown action {do}')
        if a.get('ease') == 'weight':  # anticipation -> action -> overshoot -> settle, baked per frame (motion.weighted)
            s1 = [Vector(st['loc']), Vector(st['rot']), Vector(st['scale'])]
            for k, w_ in enumerate(motion.weighted(f1 - f0 + 1, 0 if do in ('appear', 'grow') else a.get('antic', 0.12), a.get('over', 0.12))):
                st['loc'], st['rot'], st['scale'] = (x.lerp(y, w_) for x, y in zip(s0, s1)); key_state(oid, f0 + k, paths)
            continue
        key_state(oid, f1, paths)

def action_fcurves(act):  # Blender < 4.4: act.fcurves; 4.4+/5.x layered actions: per strip channelbags
    if hasattr(act, 'fcurves'): return list(act.fcurves)
    return [fc for l in act.layers for s in l.strips for cb in s.channelbags for fc in cb.fcurves]

# 'place' jumps: the key before the jump is CONSTANT and both keys get vector handles, otherwise auto handles swing the whole held
# stretch before the jump towards the new value (the hero drifted between the islands for a whole line)
for oid, f in SNAPS:
    for fc in action_fcurves(OBJ[oid].animation_data.action):
        for k_ in fc.keyframe_points:
            if abs(k_.co.x - f) < 0.5: k_.interpolation = 'CONSTANT'
            if abs(k_.co.x - f) < 0.5 or abs(k_.co.x - f - 1) < 0.5: k_.handle_left_type = k_.handle_right_type = 'VECTOR'
        fc.update()  # recompute the handle positions for the new types

# secondary motion: an object with `follow: <id>` rides on that object's location through a damped spring (motion.follow): it trails a
# start, swings past a stop and leans with the lag (top back while it is left behind), then settles. Its own move/rotate actions are replaced.
for o in spec['objects']:
    t_ob = OBJ.get(o.get('follow', ''))
    if not t_ob or not t_ob.animation_data or not t_ob.animation_data.action: continue
    fcs = {fc.array_index: fc for fc in action_fcurves(t_ob.animation_data.action) if fc.data_path == 'location'}
    if not fcs: continue
    fr = range(1, sec(spec['beats'][-1]['end']) + 1)
    sp = [motion.follow([fcs[i].evaluate(f) - fcs[i].evaluate(1) for f in fr]) if i in fcs else [(0.0, 0.0)] * len(fr) for i in range(3)]
    st = STATE[o['id']]; base, r0 = Vector(st['loc']), Vector(st['rot']); h_ = max(0.05, OBJ[o['id']].dimensions.z)
    for k, f in enumerate(fr):
        st['loc'] = base + Vector([sp[i][k][0] for i in range(3)])
        st['rot'] = r0 + Vector((-math.atan(0.5 * sp[1][k][1] / h_), math.atan(0.5 * sp[0][k][1] / h_), 0))  # full lag angle tipped it 45 deg
        key_state(o['id'], f, ('location', 'rotation_euler'))


# ---------------------------------------------------------------- camera: one continuous path, baked per frame
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); scene.collection.objects.link(cam); scene.camera = cam
cam.data.sensor_width = 36; cam.data.clip_start = 0.005; cam.data.clip_end = 20000
beats = spec['beats']; END = beats[-1]['end']

def pose(shot, u):
    """Camera pose for a beat's shot at progress u (0..1): a slow dolly-in and orbit keep the camera always moving."""
    tg = Vector(shot['target']); d = shot['dist'] * (1 - shot.get('drift', 0.08) * u)
    yaw = math.radians(shot.get('yaw', 0) + shot.get('orbit', 6) * u); pit = math.radians(shot.get('pitch', 10) + shot.get('rise', 0) * u)
    if shot.get('shake'): tg = tg + Vector([rnd.uniform(-1, 1) for _ in range(3)]) * shot['dist'] * shot['shake']  # vibration: the picture jitters
    return tg, d, yaw, pit, shot.get('lens', 35), shot.get('roll', 0), shot.get('fstop', spec.get('fstop') or 8)

def smooth(x): x = min(1, max(0, x)); return x * x * x * (x * (x * 6 - 15) + 10)

def blend(p, q, k):
    tg = p[0].lerp(q[0], k); d = math.exp(math.log(p[1]) * (1 - k) + math.log(q[1]) * k)
    dy = (q[2] - p[2] + math.pi) % (2 * math.pi) - math.pi
    return tg, d, p[2] + dy * k, p[3] + (q[3] - p[3]) * k, p[4] + (q[4] - p[4]) * k, p[5] + (q[5] - p[5]) * k, p[6] + (q[6] - p[6]) * k

def cam_at(t):
    for i, b in enumerate(beats):
        if t <= b['end'] or i == len(beats) - 1: break
    b = beats[i]; u = lambda bb, tt: (tt - bb['start']) / max(1e-3, bb['end'] - bb['start'])
    here = pose(b['shot'], u(b, t))
    if b.get('intro'):  # establishing move: from the wide intro shot into the beat's shot (log-distance zoom)
        here = blend(pose(b['intro'], u(b, t)), here, smooth(u(b, t) / b.get('until', 0.4)))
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

fstop = spec.get('fstop') or any(b['shot'].get('fstop') for b in beats)
if fstop: cam.data.dof.use_dof = True
# motion blur on fast moves: the shutter opens to 1.0 during a whip (sells the speed), 0.5 otherwise
WHIPS = [b['start'] for b in beats[1:] if b.get('move') == 'whip']
scene.frame_start, scene.frame_end = 1, sec(END)
for f in range(scene.frame_start, scene.frame_end + 1):
    tg, d, yaw, pit, lens, roll, fs_ = cam_at((f - 1) / FPS)
    if scene.render.use_motion_blur and WHIPS:
        scene.render.motion_blur_shutter = 1.0 if any(abs((f - 1) / FPS - w) <= 0.2 for w in WHIPS) else spec.get('shutter', 0.5)
        scene.keyframe_insert('render.motion_blur_shutter', frame=f)
    if fstop: cam.data.dof.aperture_fstop = fs_; cam.data.dof.keyframe_insert('aperture_fstop', frame=f)
    t_ = (f - 1) / FPS; hh = spec.get('handheld', 0.003)  # subtle handheld drift (fraction of dist): a locked-off CG camera reads as CG
    if hh: tg = tg + Vector((math.sin(1.3 * t_) + 0.5 * math.sin(3.1 * t_ + 1), math.sin(1.1 * t_ + 2) + 0.5 * math.sin(2.7 * t_), 0.6 * math.sin(0.9 * t_ + 4))) * d * hh
    loc = tg + d * Vector((math.sin(yaw) * math.cos(pit), -math.cos(yaw) * math.cos(pit), math.sin(pit)))
    cam.location = loc
    cam.rotation_euler = (tg - loc).to_track_quat('-Z', 'Y').to_euler()
    cam.rotation_euler.rotate_axis('Z', math.radians(roll))
    cam.data.lens = lens
    cam.data.clip_start, cam.data.clip_end = d * 0.01, d * 20000  # clip range follows the shot scale (5 cm close-ups and a 65 m plane shot)
    cam.keyframe_insert('location', frame=f); cam.keyframe_insert('rotation_euler', frame=f)
    for p in ('lens', 'clip_start', 'clip_end'): cam.data.keyframe_insert(p, frame=f)
    if fstop: cam.data.dof.focus_distance = d; cam.data.dof.keyframe_insert('focus_distance', frame=f)
for fc in action_fcurves(cam.animation_data.action):
    for kp in fc.keyframe_points: kp.interpolation = 'LINEAR'

# ---------------------------------------------------------------- render
if os.environ.get('BLEND_SAVE'): bpy.ops.wm.save_as_mainfile(filepath=os.environ['BLEND_SAVE'])
scene.render.image_settings.file_format = 'JPEG'; scene.render.image_settings.quality = 92
if os.environ.get('BLEND_DEBUG'): exec(open(os.environ['BLEND_DEBUG']).read())  # inspect the built scene (positions, keys) before rendering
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
                    *(['-vf', 'vignette=angle=PI/5,noise=alls=4:allf=t'] if spec.get('film', True) else []),  # film look: soft vignette + fine moving grain
                    '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', OUT], check=True)
    print('WROTE', OUT)
    # the JPEG frames are only a resume cache: once the mp4 exists they are dead weight (850 MB across episodes filled the disk 12-01)
    if os.environ.get('BLENDER_KEEP_FRAMES') != '1': import shutil; shutil.rmtree(frames_dir, ignore_errors=True)
elif not done: print('PARTIAL: run again to continue')
