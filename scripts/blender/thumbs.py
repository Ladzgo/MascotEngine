"""256x256 preview PNG per downloaded catalog asset (Studio asset browser), all in ONE Blender process (Eevee, 16 samples).
Blender -b -P scripts/blender/thumbs.py -- [out_dir] [name ...]   (npm run blender:thumbs; default out = assets/lib/3d-thumbs/<name>.png)
Models / characters: fitted, 3/4 view on a neutral grey studio floor lit by the studio_small HDRI. HDRIs: a chrome + a matte ball in that
environment (seen behind them). Textures: a ball wearing the PBR set. Existing PNGs newer than the asset are skipped (delete to redo)."""
import bpy, json, math, os, re, sys
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(os.path.dirname(HERE)); CACHE = os.path.join(HERE, 'cache')
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else os.path.join(ROOT, 'assets', 'lib', '3d-thumbs'); ONLY = set(argv[1:])
GREY = (0.42, 0.42, 0.43)

def src(name):
    for f in ('model.glb', 'model.gltf', 'env.hdr', 'diff.jpg'):
        p = os.path.join(CACHE, name, f)
        if os.path.exists(p): return p

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene; sc.render.engine = 'BLENDER_EEVEE'; sc.eevee.taa_render_samples = 16
    sc.render.resolution_x = sc.render.resolution_y = 256; sc.render.image_settings.file_format = 'PNG'
    sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Base Contrast'
    return sc

def world(sc, hdri, see_it=False):
    """the HDRI lights + reflects; the camera sees flat studio grey unless see_it"""
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; nt = w.node_tree; N = nt.nodes.new
    out = nt.nodes['World Output']; bg = nt.nodes['Background']
    if hdri:
        env = N('ShaderNodeTexEnvironment'); env.image = bpy.data.images.load(hdri); nt.links.new(env.outputs['Color'], bg.inputs['Color'])
    if not see_it:
        flat = N('ShaderNodeBackground'); flat.inputs['Color'].default_value = (*GREY, 1)
        lp = N('ShaderNodeLightPath'); mx = N('ShaderNodeMixShader')
        nt.links.new(lp.outputs['Is Camera Ray'], mx.inputs['Fac']); nt.links.new(bg.outputs['Background'], mx.inputs[1])
        nt.links.new(flat.outputs['Background'], mx.inputs[2]); nt.links.new(mx.outputs['Shader'], out.inputs['Surface'])

def material(name, color=GREY, rough=0.6, metal=0.0, tex=None):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']; nt = m.node_tree
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    if tex:  # PBR set: diff / nor / rough jpgs
        def img(f, color=True):
            t = nt.nodes.new('ShaderNodeTexImage'); t.image = bpy.data.images.load(os.path.join(tex, f))
            if not color: t.image.colorspace_settings.name = 'Non-Color'
            return t
        nt.links.new(img('diff.jpg').outputs['Color'], b.inputs['Base Color'])
        nt.links.new(img('rough.jpg', False).outputs['Color'], b.inputs['Roughness'])
        nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(img('nor.jpg', False).outputs['Color'], nm.inputs['Color']); nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    return m

def add(obj_data, name, mat=None, loc=(0, 0, 0)):
    o = bpy.data.objects.new(name, obj_data); bpy.context.scene.collection.objects.link(o); o.location = loc
    if mat: obj_data.materials.append(mat)
    return o

def ball(name, r, loc, mat):
    import bmesh
    me = bpy.data.meshes.new(name); bm = bmesh.new(); bm.loops.layers.uv.new(); bmesh.ops.create_uvsphere(bm, u_segments=64, v_segments=32, radius=r, calc_uvs=True); bm.to_mesh(me); bm.free()
    for p in me.polygons: p.use_smooth = True
    return add(me, name, mat, loc)

def floor(size):
    me = bpy.data.meshes.new('floor'); s = size
    me.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)]); add(me, 'floor', material('floor', GREY, 0.8))

def camera(lo, hi, yaw=-35, pitch=18, lens=50):
    c = (lo + hi) / 2; r = max(1e-4, (hi - lo).length / 2)
    d = r / math.sin(math.atan(18 / lens)) * 1.08  # bounding sphere fits the square frame (36 mm sensor)
    y, p = math.radians(yaw), math.radians(pitch); f = Vector((-math.sin(y) * math.cos(p), math.cos(y) * math.cos(p), -math.sin(p)))
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); bpy.context.scene.collection.objects.link(cam); bpy.context.scene.camera = cam
    cam.data.lens = lens; cam.data.clip_start = d * 0.01; cam.data.clip_end = d * 100
    cam.location = c - f * d; cam.rotation_euler = f.to_track_quat('-Z', 'Y').to_euler()

def model(path, keep=None):
    bpy.ops.import_scene.gltf(filepath=path)
    for o in [o for o in bpy.data.objects if keep and not re.search(keep, o.name)]: bpy.data.objects.remove(o)  # catalog "keep": one of the variants
    for a in [o for o in bpy.data.objects if o.type == 'ARMATURE']:  # bone display shapes (Quaternius icosphere) are not the character
        for sh in {pb.custom_shape for pb in a.pose.bones if pb.custom_shape}: sh.hide_render = True
    bpy.context.view_layer.update()
    pts = [o.matrix_world @ Vector(c) for o in bpy.data.objects if o.type == 'MESH' and not o.hide_render for c in o.bound_box]
    lo = Vector([min(p[i] for p in pts) for i in range(3)]); hi = Vector([max(p[i] for p in pts) for i in range(3)])
    k = 1.0 / max(1e-6, max(hi - lo))  # normalise to 1 m so the floor / camera numbers fit any asset (a 24 m ship, a 4 cm plate)
    fit = bpy.data.objects.new('fit', None); bpy.context.scene.collection.objects.link(fit)
    for o in [o for o in bpy.data.objects if o.parent is None and o is not fit]: o.parent = fit
    fit.scale = (k, k, k); fit.location = (-(lo.x + hi.x) / 2 * k, -(lo.y + hi.y) / 2 * k, -lo.z * k)
    e = (hi - lo) * k / 2
    return Vector((-e.x, -e.y, 0)), Vector((e.x, e.y, e.z * 2))

def render(name, a):
    p = src(name); out = os.path.join(OUT, name + '.png')
    if not p: return 'not downloaded'
    if os.path.exists(out) and os.path.getmtime(out) >= os.path.getmtime(p): return 'up to date'
    sc = reset(); studio = src('studio_small')
    if a['kind'] in ('model', 'character'):
        world(sc, studio); lo, hi = model(p, a.get('keep')); floor(50); camera(lo, hi)
    elif a['kind'] == 'hdri':
        world(sc, p, see_it=True); ball('chrome', 0.3, (-0.33, 0, 0.3), material('chrome', (0.95, 0.95, 0.95), 0.05, 1.0))
        ball('matte', 0.3, (0.33, 0, 0.3), material('matte', (0.8, 0.8, 0.8), 0.5)); camera(Vector((-0.7, -0.3, 0)), Vector((0.7, 0.3, 0.6)), yaw=0, pitch=5)
    else:
        world(sc, studio); ball('tex', 0.5, (0, 0, 0.5), material('tex', tex=os.path.dirname(p))); floor(50); camera(Vector((-0.5, -0.5, 0)), Vector((0.5, 0.5, 1)))
    sc.render.filepath = out; bpy.ops.render.render(write_still=True)
    return 'ok'

os.makedirs(OUT, exist_ok=True)
assets = json.load(open(os.path.join(HERE, 'assets.json')))['assets']
done = 0
for a in assets:
    if ONLY and a['name'] not in ONLY: continue
    try: res = render(a['name'], a)
    except Exception as e: res = f'failed: {e}'
    done += res == 'ok'; print(f"thumb {a['name']}: {res}", flush=True)
print(f'thumbs: {done} rendered -> {OUT}')
