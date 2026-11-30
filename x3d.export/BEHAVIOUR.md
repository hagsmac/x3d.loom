# x3d.export behaviour: X3D ROUTE graphs ⇄ glTF KHR_interactivity, judged frame by frame

The Bridge Atlas (28 Nov 2026) had no behaviour lane at all: no tool carried an X3D event graph to glTF, and nothing checked that the result *moves* the same way. This adds:
- a map of all 57 X3D 4.0 event nodes against KHR_interactivity;
- a writer and reader for the exact tier;
- a judge that plays both files in two engines and compares the motion against thresholds written before the first graded run.

## The result (29 Nov 2026, night; numbers from `receipts/behaviour/`, rig below)

| | |
|--:|--:|
| event nodes mapped (`cases/khr-interactivity-map.json`) | 57: **4 exact, 4 pointer**, 33 approximate, 16 none |
| corpus | 109 scenes, 908 ROUTEs (the 101 of the first run + 8 pointer-tier cases) |
| ROUTEs carried (exact + pointer tier; every other ROUTE has a ledger line) | **180 of 908**; on the first run's 101 scenes **158 of 886** (exact tier alone 145) |
| convergence: behaviour read back from the glTF = what was mapped | 109 of 109 |
| **Babylon 9.32.0 playing the glTF vs X_ITE 16.6.0 playing the X3D** (83 channels in 38 scenes) | **69 AGREE, 6 NEAR, 8 FAR**; the 8 FAR are all visibility (FM 626, a Babylon bug) |
| the same visibility channels with the pointer pushed down to the mesh nodes (`COMPAT=vis-meshes`, reported apart) | 11 of 11 AGREE |
| noise floor: X_ITE against a second X_ITE page | 83 of 83 AGREE |
| planted faults caught (22 scenes; channels the fault cannot change, or already FAR without it, not counted) | retarget 20/20, reverse 18/18, speed×2 28/28, never-start 28/28 |
| X3D → Blender (x3d-blender-io 2.9.1 behaviour board) → X3D → glTF, same behaviour (first run) | 15 of 15 scenes |

**Correction to kit v2.** It reported 157 of 886 ROUTEs (18 %); the exact tier then carried **145 (16.4 %)**. 12 ROUTEs of clocks that were dropped (started outside the tier) had been counted (FM 627, fixed with a test). No graded channel was affected.

**The NEAR channels.** Rotations within 3.4°, translations and colours within 2.2 % / 0.022. All are click clocks or long loops on a CPU shared with a nice-19 build; the floor was recorded under the same load.

**Where the uncarried ROUTEs are** (ledger, `receipts/behaviour/behaviour.json`). Other sensors and media are the largest group (VolumePick, Load, Proximity, Visibility, AudioClip, MovieTexture), then Script, then followers and coordinate morphs. The corpus is the atlas's one-node-per-scene set, so it overweights rare nodes.

**The reverse direction and the compile tier.**
- glTF → X3D: `src/behaviour-gltf.js` toX3D and `tools/behaviour_reverse.js` give exact-tier playback, converging in the unit test.
- It maps 0 of the 23 `animation/start` nodes in the 123 public KHR_interactivity samples, because their graphs are programs (FM 630).
- Those are run by the KHR_interactivity runtime described in [`INTERACTIVITY.md`](INTERACTIVITY.md): **472 of 492** self-checking subtests in Node and inside an X3D Script in X_ITE, with 0 runtime failures.

## The exact tier
| X3D | glTF |
|---|---|
| TimeSensor | `animation/start` on one animation per clock (`startTime` 0, `endTime` = cycleInterval × last key, `speed` 1) |
| TimeSensor `loop TRUE`, enabled, no ROUTE into startTime | `event/onStart` → `animation/start`, `endTime` = `math/Inf` |
| TouchSensor.touchTime → TimeSensor.startTime | `event/onSelect` (KHR_node_selectability, `nodeIndex` = the TouchSensor's group) → `animation/start` |
| PositionInterpolator → Transform.translation / .scale | animation channel, LINEAR sampler |
| OrientationInterpolator → Transform.rotation | animation channel, LINEAR (slerp) sampler, hemisphere kept along the keys |

**Pointer tier** (KHR_animation_pointer, KHR_node_visibility; same clocks and triggers):
| X3D | glTF |
|---|---|
| ColorInterpolator → Material.diffuseColor / PhysicalMaterial.baseColor / UnlitMaterial.emissiveColor | `/materials/i/pbrMetallicRoughness/baseColorFactor` rgb, LINEAR. X3D's HSV path (X_ITE's Color3.lerp, ported) is resampled until every chord is within 0.002 (FM 628) |
| ColorInterpolator → emissiveColor | `/materials/i/emissiveFactor`, LINEAR |
| ScalarInterpolator → transparency | baseColorFactor alpha = 1 − transparency (alphaMode BLEND), merged with the colour track of the same material and clock |
| IntegerSequencer → Switch.whichChoice | `/nodes/c/extensions/KHR_node_visibility/visible` for every child, STEP, unsigned byte |
| BooleanSequencer → visible (X3D 4.0) | the same pointer on that node |

A material is animated only when the exported glTF material holds a value on the X3D track (FM 625): any point of a segment, to 0.002 plus the track's resampling error, so a running loop is mapped whatever instant it was captured at. `tools/behaviour_roundtrip.js` also holds every TimeSensor still while it captures, so the glTF's static values are the authored ones and the same scene gives the same glTF each time; it fails by name if a clock is running during a capture. A track that is not written is marked in the ledger and left out of the convergence comparison. Engine-hidden objects are written `KHR_node_visibility { visible: false }` (FM 624).

A geometry colour node replaces what the material would give (19775-1 11.4.2, 11.4.3). Under a `Color` node the base colour factor stays white and only transparency moves; under `ColorRGBA` neither moves. A Material worn by both kinds of Shape gets one track for each.

Every sampler covers exactly the [0, 1] cycle:
- **Keys that stop short** are padded. Without the padding, Babylon snaps back to the first value at the end of a clip whose first key time is above 0 (FM 617).
- **Keys outside [0, 1]** are cut, because a TimeSensor's fraction never reaches them. The value X3D has at fraction 0 or 1 (linear, slerp, HSV or the last sequencer key reached) becomes the end key. Left in, a key above 1 stretched the clip and so the loop period, and a key below 0 made a negative sampler time, which glTF does not allow. The cut keys are not kept in the glTF, so they do not come back in the reverse direction.
- **A step** (two equal keys) becomes two sampler times: glTF inputs must strictly increase. The new value stays on the key and the old one ends 1 ms before it (half way back when the key before is closer). Of three or more equal keys only the first and last values are kept; a step at fraction 0 keeps the last. Sequencers (STEP samplers) keep the last value of equal keys.

**One documented difference.** An X3D looping TimeSensor with startTime 0 runs on the epoch. A glTF `onStart` animation starts at load. The judge therefore fits the phase, and reports it.

## The judge
`tools/behaviour_judge.js` records every frame in both engines, in headless Chromium:
- **X_ITE 16.6.0** plays the X3D;
- **Babylon 9.32.0** (WebGL2 Engine, babylonjs-loaders 9.32.0, `animationStartMode` NONE so that only the graph starts things) plays the glTF.

It records the translation, rotation and scale of every target. For click clocks, it clicks a grid point that Babylon's own picker confirms is on the target. The click time is stamped by a `pointerdown` listener inside each page.

`tools/behaviour_judge.py` then grades each channel. Its header holds the pre-registered rules:
- **Error.** Translation and scale: error / R, where R is the extent of X_ITE's motion. Rotation: angle in degrees.
- **Statistic.** p95 over Babylon's samples.
- **Grades.** AGREE ≤ 2 % (2°); NEAR ≤ 8 % (8°).
- **Click clocks.** Timed from each engine's own click. Before the click, a HOLD check requires that nothing moves.
- **Loop clocks.** Compared on phase (t mod period).
- **Settle.** The first 0.5 s of a load clock is left out, because Babylon compiles shaders in those frames. The strict figure with them included is reported beside the grade.

**The correction.** The loop comparison was corrected after graded runs; thresholds and statistic are unchanged (FM 619, written up in the judge header). The noise floor could not have shown this bug: both X_ITE pages share the epoch.

## Run it
```
cd x3d.export
CHROME=… node tools/behaviour_roundtrip.js OUT $(cat corpus.txt)        # glTF + OUT/behaviour.json
CHROME=… BABYLON_JS=…/babylon.js LOADERS_JS=…/babylonjs.loaders.js node tools/behaviour_judge.js OUT [scene…]
FLOOR=1 … node tools/behaviour_judge.js OUT …                          # X_ITE vs X_ITE
CONTROL=retarget|reverse|speed2|nostart … node tools/behaviour_judge.js OUT …
python3 tools/behaviour_judge.py OUT recordings.json recordings-floor.json recordings-<control>.json …
node --test tools/behaviour.test.js
python3 tools/make_behaviour_cases.py                                   # regenerates cases/behaviour/*.x3d
node tools/behaviour_compare.js A/behaviour.json B/behaviour.json      # e.g. the Blender path against the direct one
```

**Rig.** Chrome 153.0.8010.12 headless, SwiftShader/llvmpipe, no GPU; three r187 bridge with three's GLTFExporter (geometry); 2 CPUs. Every run must be alone on the machine: a second heavy process adds frame jitter.

## Files
| file | what |
|---|---|
| `cases/khr-interactivity-map.json` | the 57 event nodes: tier, glTF construct, stated losses, what is built |
| `src/behaviour-gltf.js` | `fromWorld` (reader ROUTEs → clocks + ledger), `toGltf`, `fromGltf`, `canon`, `sameCanon` |
| `tools/behaviour_roundtrip.js` | X3D → three bridge → GLTFExporter + behaviour graph → `OUT/gltf/*.gltf`, `OUT/behaviour.json` |
| `tools/behaviour_judge.js`, `tools/behaviour_judge.py` | the recordings and the grades |
| `tools/make_behaviour_cases.py`, `cases/behaviour/` | scenes for cases the corpus lacked (asymmetric keys, keys inside and outside the cycle, nested targets, one clock to two targets, two buttons, the pointer tier …), all valid against x3d-4.0.xsd |
| `tools/behaviour_compare.js` | canon of two runs, for the Blender path |
| `tools/behaviour_reverse.js`, `src/interactivity.js`, `tools/interactivity_conformance.js`, `tools/interactivity_xite.js` | the reverse direction and the compile tier ([`INTERACTIVITY.md`](INTERACTIVITY.md)) |
| `receipts/behaviour/` | `behaviour.json` (mapping, ledgers, convergence), `behaviour-judge.json` / `.txt`, `recordings-summary.json`, `blender-compare.json`, `babylon-end-of-clip-snap-evidence.json` |

## Next
1. **Host the runtime against X3D fields.** Map pointer get/set onto Transform and Material fields, onSelect onto a TouchSensor, and onTick onto a TimeSensor. Then the 123 sample worlds play in X_ITE, judged against Babylon.
2. **Report the two Babylon bugs upstream:** the end-of-clip snap (FM 617) and hierarchical visibility (FM 626).
3. **x3d.wgpu as the third runtime under this judge**, on a virtual clock (separate kit `x3d.wgpu-behaviour`).
4. **Real-world worlds**, to measure the share that is carried.
