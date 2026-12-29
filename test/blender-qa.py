import bpy, json, sys, hashlib, array, zipfile
from pathlib import Path
root=Path(sys.argv[sys.argv.index('--')+1])
fixtures=('qa-normal','qa-normal-2k','qa-opacity','qa-baked-opacity')
for name in fixtures:
    dest=root/name
    dest.mkdir(exist_ok=True)
    with zipfile.ZipFile(root/(name+'.zip')) as z:
        assert z.testzip() is None
        for member in z.namelist():
            assert (dest/member).resolve().is_relative_to(dest.resolve())
        z.extractall(dest)
        assert z.read('README.txt').decode().startswith('Sketchfab Public Downloader v1.2')
out={}
for folder in (root/name for name in fixtures):
    pair={}
    for ext in ('glb','gltf'):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        path=folder/f'model.{ext}'
        assert 'FINISHED' in bpy.ops.import_scene.gltf(filepath=str(path))
        meshes=[obj for obj in bpy.context.scene.objects if obj.type=='MESH']
        mats={}
        image_signatures=[]
        for mat in bpy.data.materials:
            if not mat.use_nodes: continue
            p=next((n for n in mat.node_tree.nodes if n.bl_idname=='ShaderNodeBsdfPrincipled'),None)
            if p is None: continue
            mats[mat.name]=dict(alpha=p.inputs['Alpha'].default_value,alpha_linked=p.inputs['Alpha'].is_linked,transmission=p.inputs['Transmission Weight'].default_value,render_method=mat.surface_render_method)
        for im in bpy.data.images:
            if im.name in ('Render Result','Viewer Node'): continue
            assert im.size[0] and im.size[1], f'missing image {im.name}'
            pixels=array.array('f',[0])*len(im.pixels)
            im.pixels.foreach_get(pixels)
            image_signatures.append({'size':list(im.size),'colorspace':im.colorspace_settings.name,'sha256':hashlib.sha256(pixels.tobytes()).hexdigest()})
        pair[ext]={'meshes':len(meshes),'triangles':sum(sum(len(p.vertices)-2 for p in obj.data.polygons) for obj in meshes),'materials':mats,'images':sorted(image_signatures,key=lambda d:(d['size'],d['sha256'],d['colorspace']))}
        print('QA',folder.name,ext,'meshes',len(meshes),'materials',len(mats),'images',len(image_signatures),flush=True)
    a,b=pair['glb'],pair['gltf']
    assert a['meshes']==b['meshes'] and a['triangles']==b['triangles']
    assert a['materials']==b['materials'], (folder.name,a['materials'],b['materials'])
    assert a['images']==b['images'], (folder.name,a['images'],b['images'])
    if folder.name=='qa-opacity':
        for name,value in [('Alpha25',.25),('Alpha50',.5),('Opaque',1),('Disabled',1),('Refract',1)]:
            assert abs(a['materials'][name]['alpha']-value)<1e-6, (name,a['materials'][name])
        assert abs(a['materials']['Refract']['transmission']-1)<1e-6
    if folder.name=='qa-normal-2k':
        assert any(im['size']==[2048,2048] for im in a['images'])
    out[folder.name]=pair
(root/'blender-audit.json').write_text(json.dumps(out,indent=2),encoding='utf8')
print('All four synthetic GLB/glTF pairs imported; geometry, material properties and decoded texture bytes match.')
