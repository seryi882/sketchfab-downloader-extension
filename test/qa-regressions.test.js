import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { convertOsgjsToGlb } from "../lib/osgjs2gltf.js";
import { decodePngRgba, encodePngRgba } from "../lib/descramble.js";
import { parseViewerMaterials } from "../lib/sf-api.js";
import { archiveReadme, undecodedTextureMaps } from "../lib/pipeline.js";
import { buildZip } from "../lib/zip.js";

const N = "11111111111111111111111111111111";
const N2 = "22222222222222222222222222222222";
const C = "33333333333333333333333333333333";
const A = "44444444444444444444444444444444";

/** An original 2x3 unit quad, matching the QA report's synthetic fixture. */
function scene(names) {
  const chunks = [
    new Float32Array([0,0,0, 2,0,0, 2,0,3, 0,0,3]),
    new Float32Array([0,-1,0, 0,-1,0, 0,-1,0, 0,-1,0]),
    new Float32Array([0,0, 1,0, 1,1, 0,1]),
    new Uint16Array([0,1,2,0,2,3]),
  ];
  let total = 0;
  const offsets = chunks.map(c => { const start = total; total = (total+c.byteLength+3)&~3; return start; });
  const bin = new Uint8Array(total);
  chunks.forEach((c,i) => bin.set(new Uint8Array(c.buffer),offsets[i]));
  const def = (i,type,size,item) => ({ Array:{[type]:{Offset:offsets[i],Size:size,File:"model_file.bin"}}, ItemSize:item,Type:"ARRAY_BUFFER" });
  return {
    bin,
    osgjs: { "osg.Node": { Name:"root", Children:names.map((name, i)=>({
      "osg.MatrixTransform": { Name:"Placement_"+i, Matrix:[1,0,0,0,0,1,0,0,0,0,1,0,i*3,0,0,1], Children:[
        { "osg.Geometry": { Name:name,
          PrimitiveSetList:[{DrawElementsUInt:{Indices:{...def(3,"Uint16Array",6,1),Type:"ELEMENT_ARRAY_BUFFER"},Mode:"TRIANGLES"}}],
          VertexAttributeList:{Vertex:def(0,"Float32Array",4,3),Normal:def(1,"Float32Array",4,3),TexCoord0:def(2,"Float32Array",4,2)} } },
      ] },
    })) } },
  };
}

function specs(channelsByName) {
  const materials = Object.fromEntries(Object.entries(channelsByName).map(([name, channels], i) => [
    "m"+i, { name, channels:{ AlbedoPBR:{enable:true,factor:1,color:[.7,.25,.15]}, MetalnessPBR:{enable:true,factor:0}, ...channels } },
  ]));
  return parseViewerMaterials({options:{materials}});
}

async function convert(channelsByName, textures = []) {
  const { osgjs,bin } = scene(Object.keys(channelsByName));
  return convertOsgjsToGlb(osgjs,bin,null,textures,specs(channelsByName));
}

function glbParts(glb) {
  const view = new DataView(glb.buffer,glb.byteOffset,glb.byteLength);
  const jsonLength = view.getUint32(12,true);
  return { json: JSON.parse(new TextDecoder().decode(glb.subarray(20,20+jsonLength)).trim()), bin:glb.subarray(28+jsonLength) };
}
function imageBytes(glb, image) {
  const { json,bin } = glbParts(glb);
  const bv = json.bufferViews[image.bufferView];
  return bin.subarray(bv.byteOffset || 0,(bv.byteOffset || 0)+bv.byteLength);
}
function externalJson(result) { return JSON.parse(new TextDecoder().decode(result.gltfExternal.jsonText)); }
function matNamed(json,name) { return json.materials.find(m=>m.name===name); }
function imageFor(json, textureInfo) { return json.images[json.textures[textureInfo.index].source]; }

function assertImagesIdentical(result) {
  const external = externalJson(result);
  const aliases = new Map(result.gltfExternal.textureAliases.map(a=>[a.to,a.data]));
  assert.equal(aliases.size, result.gltfExternal.textureAliases.length, "no duplicate archive paths");
  assert.equal(external.images?.length || 0, result.json.images?.length || 0);
  for (let i=0;i<(external.images?.length || 0);i++) {
    const embedded=result.json.images[i], loose=external.images[i];
    assert.equal(loose.name,embedded.name);
    assert.equal(loose.mimeType,embedded.mimeType);
    assert.ok(aliases.has(loose.uri), "each external URI exists in the archive: "+loose.uri);
    assert.deepEqual(aliases.get(loose.uri),imageBytes(result.glb,embedded), "exact image bytes: "+loose.uri);
  }
  return external;
}

async function writeFixture(label,result,sourceTextures=[]) {
  const root = process.env.SF_QA_FIXTURE_DIR;
  if (!root) return;
  await mkdir(root,{recursive:true});
  const files = [
    {name:"model.glb",data:result.glb},
    {name:"model.gltf",data:result.gltfExternal.jsonText},
    {name:"model.bin",data:result.gltfExternal.bin},
    ...result.gltfExternal.textureAliases.map(a=>({name:a.to,data:a.data})),
    {name:"README.txt",data:new TextEncoder().encode(archiveReadme())},
  ];
  const seen = new Set(files.map(f=>f.name));
  for (const t of sourceTextures) if (!seen.has(t.name)) files.push({name:t.name,data:t.data});
  await writeFile(join(root,label+".zip"),await buildZip(files));
}

test("BUG-01: normal map uses identical flipped bytes in GLB and glTF; raw variant remains distinct", async () => {
  const pixels = new Uint8ClampedArray([120,27,230,255, 130,92,240,255, 110,196,220,255, 141,251,210,255]);
  const data = await encodePngRgba(pixels,2,2);
  const other = await encodePngRgba(new Uint8ClampedArray([90,121,240,255]),1,1);
  // PNG content with a .jpg name mimics a CDN map re-encoded by descrambling.
  const textures = [
    {name:"textures/MagicCubeNormal2.jpg",uid:N,data,width:2,height:2},
    {name:"textures/MagicCubeNormal2_flipY.png",uid:N2,data:other,width:1,height:1},
  ];
  const result = await convert({
    Flipped:{NormalMap:{enable:true,texture:{uid:N},flipY:true}},
    Raw:{NormalMap:{enable:true,texture:{uid:N},flipY:false}},
    Other:{NormalMap:{enable:true,texture:{uid:N2},flipY:false}},
    Coat:{NormalMap:{enable:true,texture:{uid:N},flipY:false},ClearCoat:{enable:true,factor:1},ClearCoatNormalMap:{enable:true,texture:{uid:N},flipY:true}},
  },textures);
  const external = assertImagesIdentical(result);
  const flipped = imageFor(result.json,matNamed(result.json,"Flipped").normalTexture);
  const raw = imageFor(result.json,matNamed(result.json,"Raw").normalTexture);
  const distinct = imageFor(result.json,matNamed(result.json,"Other").normalTexture);
  const coat = imageFor(result.json,matNamed(result.json,"Coat").extensions.KHR_materials_clearcoat.clearcoatNormalTexture);
  assert.deepEqual(coat,flipped);
  assert.notDeepEqual(raw,flipped);
  assert.deepEqual(imageBytes(result.glb,raw),data);
  assert.deepEqual(imageBytes(result.glb,distinct),other);
  const transformed = (await decodePngRgba(imageBytes(result.glb,flipped))).rgba;
  assert.deepEqual([...transformed],[...pixels].map((value,i)=>i%4===1 ? 255-value : value));
  const flippedUri=imageFor(external,matNamed(external,"Flipped").normalTexture).uri;
  const rawUri=imageFor(external,matNamed(external,"Raw").normalTexture).uri;
  assert.match(flippedUri,/^textures\/gltf\/.*_flipY\.png$/);
  assert.notEqual(rawUri,flippedUri);
  assert.ok(!textures.some(t=>t.name===flippedUri),"the generated variant does not overwrite a source file");
  await writeFixture("qa-normal",result,textures);
});

test("BUG-01: 2K normal texture matches per-pixel in both export formats", async () => {
  const size = 2048;
  const pixels = new Uint8ClampedArray(size*size*4);
  for(let i=0;i<pixels.length;i+=4) {
    pixels[i]=128; pixels[i+1]=Math.floor(i/4)%256; pixels[i+2]=240; pixels[i+3]=255;
  }
  const data = await encodePngRgba(pixels,size,size);
  const textures=[{name:"textures/Normal2K.png",uid:N,data,width:size,height:size}];
  const result=await convert({Mat:{NormalMap:{enable:true,texture:{uid:N},flipY:true}}},textures);
  assertImagesIdentical(result);
  const decoded=await decodePngRgba(imageBytes(result.glb,result.json.images[0]));
  assert.equal(decoded.width,size); assert.equal(decoded.height,size);
  let differences=0;
  for(let i=0;i<pixels.length;i++) {
    const expected=i%4===1?255-pixels[i]:pixels[i];
    if(decoded.rgba[i]!==expected) differences++;
  }
  assert.equal(differences,0);
  await writeFixture("qa-normal-2k",result,textures);
});

test("BUG-02: scalar opacity without texture is exported, distinct material values do not collide", async () => {
  const result=await convert({
    Alpha25:{Opacity:{enable:true,type:"alphaBlend",factor:.25}},
    Alpha50:{Opacity:{enable:true,type:"alphaBlend",factor:.5}},
    Opaque:{Opacity:{enable:true,type:"alphaBlend",factor:1}},
    Disabled:{Opacity:{enable:false,type:"alphaBlend",factor:.3},AlbedoPBR:{enable:true,color:[.1,.2,.3],factor:1}},
    Refract:{Opacity:{enable:true,type:"refraction",factor:0}},
  });
  for (const json of [result.json,externalJson(result)]) {
    for (const [name,factor,mode] of [["Alpha25",.25,"BLEND"],["Alpha50",.5,"BLEND"],["Opaque",1,"OPAQUE"],["Disabled",1,"OPAQUE"],["Refract",1,"OPAQUE"]]) {
      const m=matNamed(json,name);
      assert.ok(m,name);
      assert.equal(m.pbrMetallicRoughness.baseColorFactor[3],factor,name);
      assert.equal(m.alphaMode,mode,name);
    }
    assert.equal(matNamed(json,"Refract").extensions.KHR_materials_transmission.transmissionFactor,1);
    assert.equal(json.meshes.length,5);
  }
  await writeFixture("qa-opacity",result);
});

test("BUG-02: a white opacity map must not erase partial scalar opacity; the fully opaque case stays opaque", async () => {
  const color = await encodePngRgba(new Uint8ClampedArray([120,80,150,255]),1,1);
  const alpha = await encodePngRgba(new Uint8ClampedArray([255,255,255,255]),1,1);
  const textures=[{name:"textures/Body_D.png",uid:C,data:color},{name:"textures/Body_Opacity.png",uid:A,data:alpha}];
  const channels = factor => ({AlbedoPBR:{enable:true,texture:{uid:C}},Opacity:{enable:true,type:"alphaBlend",factor,texture:{uid:A}}});
  const r=await convert({Half:channels(.5),Solid:channels(1)},textures);
  const external=assertImagesIdentical(r);
  for (const json of [r.json,external]) {
    assert.equal(matNamed(json,"Half").alphaMode,"BLEND");
    assert.equal(matNamed(json,"Half").pbrMetallicRoughness.baseColorFactor[3],.5);
    assert.equal(matNamed(json,"Solid").alphaMode,"OPAQUE");
    assert.equal(matNamed(json,"Solid").pbrMetallicRoughness.baseColorFactor[3],1);
  }
});

test("BUG-02: a baked opacity texture and its scalar multiplier agree in GLB and external glTF", async () => {
  const color = await encodePngRgba(new Uint8ClampedArray([120,80,150,255, 120,80,150,255]),2,1);
  const alpha = await encodePngRgba(new Uint8ClampedArray([0,0,0,255, 255,255,255,255]),2,1);
  const textures=[{name:"textures/Body_D.png",uid:C,data:color},{name:"textures/Body_Opacity.png",uid:A,data:alpha}];
  const channels={AlbedoPBR:{enable:true,texture:{uid:C}},Opacity:{enable:true,type:"alphaBlend",factor:.5,texture:{uid:A}}};
  const r=await convert({Mat:channels},textures);
  const external=assertImagesIdentical(r);
  const image=imageFor(r.json,r.json.materials[0].pbrMetallicRoughness.baseColorTexture);
  const pixels=(await decodePngRgba(imageBytes(r.glb,image))).rgba;
  assert.equal(pixels[3],0); assert.equal(pixels[7],255);
  for(const json of [r.json,external]) {
    assert.equal(json.materials[0].alphaMode,"BLEND");
    assert.equal(json.materials[0].pbrMetallicRoughness.baseColorFactor[3],.5);
  }
  await writeFixture("qa-baked-opacity",r,textures);
});

test("BUG-02: disabled Opacity factor cannot leak into an enabled AlphaMask", () => {
  const spec=specs({Mat:{Opacity:{enable:false,factor:0,type:"refraction"},AlphaMask:{enable:true,texture:{uid:A}}}}).get("Mat");
  assert.equal(spec.opacityFactor,1);
  assert.equal(spec.opacityType,"mask");
  assert.equal(spec.transmission,false);
  assert.equal(spec.skipMesh,false);
});

test("BUG-03: generated ORM, descrambled and captured images are excluded from MISSING_BLIT, but unresolved CDN maps remain", () => {
  const raw={name:"unprocessed.png",uid:"source"};
  const entries=[raw,{name:"Normal.png",fromDescramble:true},{name:"Captured.png",fromCapture:true},{name:"MagicCubeRough_ORM.png",fromOrmPack:true}];
  assert.deepEqual(undecodedTextureMaps(entries),[raw]);
  assert.deepEqual(undecodedTextureMaps(entries.slice(1)),[]);
  assert.deepEqual(undecodedTextureMaps(entries,false),[]);
});

test("BUG-04: archive README uses manifest version, including a Node fallback matching the current release", async t => {
  const manifest = JSON.parse(await readFile(new URL("../manifest.json",import.meta.url),"utf8"));
  assert.equal(manifest.version,"1.2");
  const saved=globalThis.chrome;
  t.after(()=>{if(saved===undefined)delete globalThis.chrome;else globalThis.chrome=saved;});
  delete globalThis.chrome;
  assert.match(archiveReadme(),/^Sketchfab Public Downloader v1\.2\n/);
  globalThis.chrome={runtime:{getManifest:()=>({version:"1.2.9"})}};
  assert.match(archiveReadme(),/^Sketchfab Public Downloader v1\.2\.9\n/);
});
