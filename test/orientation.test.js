import { test } from "node:test";
import assert from "node:assert/strict";
import { viewerOrientation } from "../lib/sf-api.js";
import { convertOsgjsToGlb } from "../lib/osgjs2gltf.js";

const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

test("an author-set orientation is read from the viewer options", () => {
  // Sketchfab keeps this out of file.osgjs entirely: the geometry stays as
  // uploaded and the viewer applies this on top, so a model stood upright in
  // the editor looks upright on the site and lies on its side everywhere else.
  const m = [1, 0, 0, 0, 0, 0.0049, 0.99998, 0, 0, -0.99998, 0.0049, 0, 0, 15.26, -10.09, 1];
  const info = { options: { orientation: { matrix: m } } };
  assert.deepEqual(viewerOrientation(info), m);
});

test("an identity orientation is nothing to apply", () => {
  assert.equal(viewerOrientation({ options: { orientation: { matrix: IDENT } } }), null);
});

test("a missing or malformed orientation is ignored", () => {
  assert.equal(viewerOrientation(null), null);
  assert.equal(viewerOrientation({}), null);
  assert.equal(viewerOrientation({ options: {} }), null);
  assert.equal(viewerOrientation({ options: { orientation: {} } }), null);
  assert.equal(viewerOrientation({ options: { orientation: { matrix: [1, 0, 0] } } }), null);
  assert.equal(
    viewerOrientation({ options: { orientation: { matrix: IDENT.map((v, i) => (i ? v : NaN)) } } }),
    null
  );
});

test("the returned matrix is a copy, not the caller's array", () => {
  const m = IDENT.slice();
  m[13] = 5;
  const info = { options: { orientation: { matrix: m } } };
  const got = viewerOrientation(info);
  got[13] = 99;
  assert.equal(m[13], 5);
});

// --- applying it ---

// Sketchfab's wrapper for an uploaded glTF: Y-up content → the viewer's Z-up.
const YUP_TO_ZUP_MAT4 = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];

/** One triangle, optionally under the wrapper a glTF upload arrives in. */
function triangleScene({ gltfUpload }) {
  const verts = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const idx = new Uint8Array([0, 1, 2]);
  const bin = new Uint8Array(verts.byteLength + idx.byteLength);
  bin.set(new Uint8Array(verts.buffer), 0);
  bin.set(idx, verts.byteLength);
  const geometry = {
    "osg.Geometry": {
      Name: "Tri",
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
  const content = gltfUpload
    ? { "osg.MatrixTransform": { Name: "GLTF_SceneRootNode", Matrix: YUP_TO_ZUP_MAT4, Children: [geometry] } }
    : geometry;
  return { bin, osgjs: { "osg.Node": { Name: "root", Children: [content] } } };
}

async function rootMatrixFor(scene, orientation) {
  const res = await convertOsgjsToGlb(scene.osgjs, scene.bin, null, [], null, null, orientation);
  return res.json.nodes.find((n) => n.name === "Sketchfab_model").matrix;
}

function assertMatrixClose(actual, expected) {
  assert.ok(actual, "expected a root matrix");
  for (let i = 0; i < 16; i++) {
    assert.ok(Math.abs(actual[i] - expected[i]) < 1e-9, `element ${i}: ${actual[i]} vs ${expected[i]}`);
  }
}

// A half turn about the viewer's vertical (Z), moved 2 along X and 1 along Y:
// the author turning a model round to face the camera.
const HALF_TURN_ABOUT_Z = [-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 2, 1, 0, 1];
// The same thing in glTF's Y-up frame: a half turn about Y, and the move
// carried across, so up stays up.
const HALF_TURN_ABOUT_Y = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 2, 0, -1, 1];

test("a glTF upload turned about the vertical stays upright", async () => {
  // The viewer applies the orientation in its Z-up world, on top of the
  // upload's own Y-up -> Z-up wrapper. Conjugating by the per-model axis fix
  // (the identity here) left O in Z-up terms and stood the model on its head.
  const m = await rootMatrixFor(triangleScene({ gltfUpload: true }), HALF_TURN_ABOUT_Z);
  assertMatrixClose(m, HALF_TURN_ABOUT_Y);
});

test("a Z-up upload with the same orientation lands the same way", async () => {
  // Without a wrapper the axis fix is the plain Z-up -> Y-up turn, so this
  // case was already right and must not move.
  const m = await rootMatrixFor(triangleScene({ gltfUpload: false }), HALF_TURN_ABOUT_Z);
  assertMatrixClose(m, HALF_TURN_ABOUT_Y);
});

test("no orientation leaves the root without a matrix", async () => {
  const { osgjs, bin } = triangleScene({ gltfUpload: true });
  const res = await convertOsgjsToGlb(osgjs, bin, null, []);
  assert.equal(res.json.nodes.find((n) => n.name === "Sketchfab_model").matrix, undefined);
});
