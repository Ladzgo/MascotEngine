# Normalise a downloaded model for the catalog (src/blender/fetch.ts): Blender -b -P normalize.py -- in.glb out.glb <height m>
# Drops cameras / lights / empties, applies transforms, joins the meshes into one object, base centred on the origin (z = 0 at the bottom),
# scaled to <height>; a mesh without a material gets a plain grey PBR one. Prints one line "NORMALIZED {w, d, h, tris}" (metres).
import bpy, sys, json
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
src, out, height = argv[0], argv[1], float(argv[2])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
for o in list(bpy.data.objects):
    if o.type != 'MESH': o.select_set(False)
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
if not meshes: raise SystemExit('no mesh in the model')
for o in meshes:  # bake parent chains (glTF Y-up root nodes) into the mesh
    m = o.matrix_world.copy(); o.parent = None; o.matrix_world = m
for o in [o for o in bpy.data.objects if o.type != 'MESH']: bpy.data.objects.remove(o)
bpy.ops.object.select_all(action='DESELECT')
for o in meshes: o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
if len(meshes) > 1: bpy.ops.object.join()
ob = bpy.context.view_layer.objects.active
grey = None
if not ob.data.materials:
    grey = bpy.data.materials.new('grey'); grey.use_nodes = True
    grey.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.6, 0.6, 0.6, 1); ob.data.materials.append(grey)
pts = [v.co for v in ob.data.vertices]
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts))); hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
k = height / max(1e-6, hi.z - lo.z); c = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
for v in ob.data.vertices: v.co = (v.co - c) * k
ob.location = (0, 0, 0)
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True)
tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
print('NORMALIZED ' + json.dumps({'w': round((hi.x - lo.x) * k, 4), 'd': round((hi.y - lo.y) * k, 4), 'h': round(height, 4), 'tris': tris}))
