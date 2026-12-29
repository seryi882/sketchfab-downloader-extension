# v1.2 Linux QA regressions

The 25 December 2026 QA report identified four bugs in the v1.2 converter:
inconsistent normal maps between GLB and external glTF, absent scalar opacity,
a false warning for locally generated ORM maps, and an outdated archive README.

Run all tests:

```sh
npm test
```

To generate the four original synthetic fixtures and inspect both formats in
Blender 4.3.2 on Linux:

```sh
SF_QA_FIXTURE_DIR="$PWD/qa-fixtures" node --test test/qa-regressions.test.js
blender -b -t 2 --factory-startup --python-exit-code 1 --python test/blender-qa.py -- "$PWD/qa-fixtures"
```

The Blender audit checks that each ZIP has a valid CRC, all images load, and the
GLB/external glTF pairs have matching mesh counts, material properties and
decoded image pixels. The Node tests additionally check exact per-channel
normal-map inversion at 2048×2048 and the manifest version in README.txt.

These are synthetic regressions, not a new live download of the six real
Sketchfab models from the report. Re-test those models and native browser
download dialogs in Helium before publishing.
