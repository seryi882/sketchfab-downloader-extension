import { test } from "node:test";
import assert from "node:assert/strict";
import { animatedTransform, convertOsgjsToGlb } from "../lib/osgjs2gltf.js";
import { stripNonIncreasingKeys, stackedTRS } from "../lib/skin.js";

const update = (name, stacked = []) => ({
  UpdateCallbacks: [
    { "osgAnimation.UpdateMatrixTransform": { Name: name, StackedTransforms: stacked } },
  ],
});

test("a transform with an update callback is animatable", () => {
  assert.equal(animatedTransform(update("Crate_7")).Name, "Crate_7");
});

test("a bone is not treated as an object animation target", () => {
  // Bones carry UpdateBone and belong to the skeleton path. Claiming them here
  // would emit a second node for a joint that already has one.
  const bone = {
    UpdateCallbacks: [{ "osgAnimation.UpdateBone": { Name: "spine", StackedTransforms: [] } }],
  };
  assert.equal(animatedTransform(bone), null);
});

test("a plain placement transform is not animatable", () => {
  assert.equal(animatedTransform({ Matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] }), null);
});

test("an unnamed callback is ignored, since no channel could address it", () => {
  assert.equal(animatedTransform({ UpdateCallbacks: [{ "osgAnimation.UpdateMatrixTransform": {} }] }), null);
});

test("non-objects are handled", () => {
  assert.equal(animatedTransform(null), null);
  assert.equal(animatedTransform("nope"), null);
});

test("stackedTRS reads an object transform's stack, not just a bone's", () => {
  const trs = stackedTRS(
    update("Crate_7", [
      { "osgAnimation.StackedTranslate": { Translate: [-6, 1, 0] } },
      { "osgAnimation.StackedQuaternion": { Quaternion: [0, 0, 0, 1] } },
      { "osgAnimation.StackedScale": { Scale: [1.7, 1.2, 0.6] } },
    ])
  );
  assert.deepEqual(trs.translation, [-6, 1, 0]);
  assert.deepEqual(trs.scale, [1.7, 1.2, 0.6]);
});

// --- key times ---

test("strictly increasing keys are returned untouched", () => {
  const times = Float32Array.from([0, 1, 2]);
  const values = Float32Array.from([0, 0, 0, 1, 1, 1, 2, 2, 2]);
  const out = stripNonIncreasingKeys(times, values, 3);
  assert.equal(out.dropped, 0);
  assert.equal(out.times, times, "expected the same array back");
});

test("a repeated instant collapses to one key", () => {
  // A clip keyed on both a 24fps and a 30fps grid lands two keys on 1/6s.
  // glTF rejects the file outright if both survive.
  const out = stripNonIncreasingKeys(
    Float32Array.from([0, 0.5, 0.5, 1]),
    Float32Array.from([0, 0, 0, 5, 5, 5, 7, 7, 7, 9, 9, 9]),
    3
  );
  assert.deepEqual([...out.times], [0, 0.5, 1]);
  assert.equal(out.dropped, 1);
});

test("the later key wins at a repeated instant", () => {
  const out = stripNonIncreasingKeys(
    Float32Array.from([0, 0.5, 0.5]),
    Float32Array.from([1, 2, 3]),
    1
  );
  assert.deepEqual([...out.values], [1, 3]);
});

test("a backwards key is dropped, not left to break the file", () => {
  const out = stripNonIncreasingKeys(
    Float32Array.from([0, 2, 1, 3]),
    Float32Array.from([0, 2, 1, 3]),
    1
  );
  assert.deepEqual([...out.times], [0, 2, 3]);
});

test("times still increase after stripping", () => {
  const out = stripNonIncreasingKeys(
    Float32Array.from([0, 0, 0, 1, 1, 2]),
    Float32Array.from([0, 1, 2, 3, 4, 5]),
    1
  );
  for (let i = 1; i < out.times.length; i++) {
    assert.ok(out.times[i] > out.times[i - 1], "times must strictly increase");
  }
});

// --- export without a skeleton ---

const CLIP_UID = "c".repeat(32);

/**
 * A triangle under one animated transform, and a clip that moves it, with no
 * bones anywhere: how a Blockbench-style model animates its parts.
 */
function animatedCrateScene() {
  const verts = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const idx = new Uint8Array([0, 1, 2]);
  const bin = new Uint8Array(verts.byteLength + idx.byteLength);
  bin.set(new Uint8Array(verts.buffer), 0);
  bin.set(idx, verts.byteLength);

  const keys = new Float32Array([0, 0, 0, 0, 2, 0]);
  const times = new Float32Array([0, 1]);
  const clip = new Uint8Array(keys.byteLength + times.byteLength);
  clip.set(new Uint8Array(keys.buffer), 0);
  clip.set(new Uint8Array(times.buffer), keys.byteLength);
  const file = `${CLIP_UID}.bin.gz`;

  const geometry = {
    "osg.Geometry": {
      Name: "Crate",
      PrimitiveSetList: [{
        DrawElementsUByte: {
          Indices: {
            Array: { Uint8Array: { Offset: verts.byteLength, Size: 3, File: "model_file.bin" } },
            ItemSize: 1, Type: "ELEMENT_ARRAY_BUFFER",
          },
          Mode: "TRIANGLES",
        },
      }],
      VertexAttributeList: {
        Vertex: {
          Array: { Float32Array: { Offset: 0, Size: 3, File: "model_file.bin" } },
          ItemSize: 3, Type: "ARRAY_BUFFER",
        },
      },
    },
  };
  const osgjs = {
    "osg.Node": {
      Name: "root",
      UpdateCallbacks: [{
        "osgAnimation.BasicAnimationManager": {
          Animations: [{
            "osgAnimation.Animation": {
              Name: "bob",
              Channels: [{
                "osgAnimation.Vec3LerpChannel": {
                  Name: "translate",
                  TargetName: "Crate_7",
                  KeyFrames: {
                    Key: { Array: { Float32Array: { File: file, Offset: 0, Size: 2 } }, ItemSize: 3 },
                    Time: { Array: { Float32Array: { File: file, Offset: keys.byteLength, Size: 2 } }, ItemSize: 1 },
                  },
                },
              }],
            },
          }],
        },
      }],
      Children: [{
        "osg.MatrixTransform": {
          Name: "Crate_7",
          Matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
          ...update("Crate_7", [
            { "osgAnimation.StackedTranslate": { Name: "translate", Translate: [0, 0, 0] } },
            { "osgAnimation.StackedQuaternion": { Name: "rotate", Quaternion: [0, 0, 0, 1] } },
            { "osgAnimation.StackedScale": { Name: "scale", Scale: [1, 1, 1] } },
          ]),
          Children: [geometry],
        },
      }],
    },
  };
  return { osgjs, bin, clips: { [`animations/${CLIP_UID}.bin`]: clip } };
}

test("a clip on object transforms is exported when there is no skeleton", async () => {
  // Curves used to be decoded only when the model had bones, so a model that
  // animates its parts directly came out still, with its clips downloaded
  // next to it and never written into the file.
  const { osgjs, bin, clips } = animatedCrateScene();
  const res = await convertOsgjsToGlb(osgjs, bin, null, [], null, clips);
  assert.equal(res.rig.skeletons, 0);
  assert.equal(res.json.animations.length, 1);
  assert.equal(res.rig.animations, 1);

  const anim = res.json.animations[0];
  assert.equal(anim.name, "bob");
  assert.equal(anim.channels.length, 1);
  const { target } = anim.channels[0];
  assert.equal(target.path, "translation");
  assert.equal(res.json.nodes[target.node].name, "Crate_7");
});

test("without clip data the same scene has no animation", async () => {
  const { osgjs, bin } = animatedCrateScene();
  const res = await convertOsgjsToGlb(osgjs, bin, null, []);
  assert.deepEqual(res.json.animations || [], []);
});
