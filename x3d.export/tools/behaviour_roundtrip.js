// X3D -> glTF + KHR_interactivity -> X3D behaviour, for every scene A:
//   1. the three.js bridge builds A; three's own GLTFExporter writes the geometry (the atlas's L0 lane), with every node named
//      by its DEF (or x3d_<id>), transforms decomposed to TRS so they can be animated, the bound Viewpoint as a glTF camera;
//   2. src/behaviour-gltf.js maps the reader's ROUTE graph (exact tier) into glTF animations + one behaviour graph, and lists
//      every ROUTE it could not map (ledger);
//   3. convergence: the behaviour read back out of the glTF (fromGltf) must equal the one mapped from A (canon + sameCanon);
//   4. OUT/gltf/NAME.gltf, OUT/behaviour.json (mapped clocks, ledger, convergence) for tools/behaviour_judge.js.
// usage: CHROME=... node tools/behaviour_roundtrip.js OUTDIR SCENE.x3d...
const fs = require('fs'), path = require('path'), http = require('http');
const HERE = path.resolve(__dirname, '..'), BRIDGE = path.join(HERE, '..', 'x3d.threejs', 'bridge');
const { chromium } = require(path.join(BRIDGE, 'node_modules', 'playwright')), bundle = require(path.join(BRIDGE, 'tools', 'bundle.js'));
const THREE = path.join(BRIDGE, 'node_modules', 'three'), [out, ...scenes] = process.argv.slice(2), W = 256, H = 256;
const files = {
  '/bundle-body.js': bundle('body'), '/bg.js': fs.readFileSync(path.join(HERE, 'src', 'behaviour-gltf.js'), 'utf8'),
  '/p.html': `<!doctype html><meta charset=utf-8><body style="margin:0"><canvas id=c width=${W} height=${H}></canvas>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type="module">import * as THREE from 'three'; import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'; window.THREE = THREE; window.GLTFExporter = GLTFExporter;
const add = (s) => new Promise((ok, no) => { const e = document.createElement('script'); e.src = s; e.onload = ok; e.onerror = no; document.body.appendChild(e); });
window.pageReady = add('/bundle-body.js').then(() => add('/bg.js')).then(async () => { const b = new Body(document.getElementById('c'), { tone: 'none', fontBase: '/x/' }); await b.init(); X3DSAI.setBody(b); window.__body = b;
  // the clocks stand still here: a running loop would be exported part-way through its cycle, and its field would move on again before toGltf compares the two (the ROUTE is then kept or dropped by chance)
  window.__R.tickTimeSensor = () => {}; });
window.load = async (xml) => { await window.pageReady; const sc = await X3DSAI.B.createX3DFromString(xml); await X3DSAI.B.replaceWorld(sc); for (let i = 0; i < 3; i++) await X3DSAI.B.nextFrame(); };
window.build = async () => {
  const running = __body.world.nodes.filter((n) => n.type === 'TimeSensor' && n.state && n.state.active); if (running.length) throw new Error('captured while a clock runs: ' + running.map((n) => n.def || n.id).join(', '));
  const b = __body, w = b.world, B = X3DBehaviourGltf, names = new Map(), used = new Set();
  for (const n of w.nodes) { const r = b.rec.get(n.id); if (!r || !r.tn || !r.tn.isObject3D || names.has(n) || !(r.kids || n.type === 'Shape')) continue;   /* only nodes with an object of their own: a Viewpoint's or a light's record points at another */ let nm = n.def || ('x3d_' + n.id); while (used.has(nm)) nm += '_'; used.add(nm); names.set(n, nm); r.tn.name = nm; }
  const nameOf = (n) => names.get(n) || n.def || ('x3d_' + n.id);
  const kept = []; b.root.traverse((o) => { kept.push([o, o.userData, o.matrixAutoUpdate]); o.userData = o.visible === false ? { x3dHidden: true } : {}; if (!o.matrixAutoUpdate) { o.matrix.decompose(o.position, o.quaternion, o.scale); o.matrixAutoUpdate = true; } });
  const texLoss = []; b.root.traverse((o) => { for (const m of [].concat(o.material || [])) for (const k of ['map', 'emissiveMap', 'normalMap']) { const t = m && m[k]; if (t && (t.isVideoTexture || !t.image || !((t.image.width || t.image.videoWidth) > 0))) { kept.push([{ set userData(_) {} }, null, null]); texLoss.push(k + ' of ' + (o.name || o.type) + ': no image data (video or not loaded), not written'); m[k] = null; } } });   /* GLTFExporter refuses a texture without pixels */
  let gltf; try { gltf = await new GLTFExporter().parseAsync(b.root, { binary: false, onlyVisible: false, embedImages: true }); } finally { for (const [o, u, m] of kept) { o.userData = u; } }
  for (const n of gltf.nodes || []) if (n.extras && n.extras.x3dHidden) { delete n.extras.x3dHidden; if (!Object.keys(n.extras).length) delete n.extras; (n.extensions ||= {}).KHR_node_visibility = { visible: false }; }   // a hidden object (Switch choice, visible FALSE) is written hidden, not dropped
  if ((gltf.nodes || []).some((n) => n.extensions && n.extensions.KHR_node_visibility)) gltf.extensionsUsed = [...new Set([...(gltf.extensionsUsed || []), 'KHR_node_visibility'])];
  // the bound Viewpoint as a glTF camera (aspect 1, X3D fieldOfView = yfov when the view is square)
  const c = b.cam; c.updateMatrixWorld(); const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); c.matrixWorld.decompose(p, q, s);
  (gltf.cameras ||= []).push({ type: 'perspective', perspective: { yfov: THREE.MathUtils.degToRad(c.fov), aspectRatio: 1, znear: 0.1, zfar: 1000 } });
  const ci = gltf.nodes.push({ name: 'x3d-camera', camera: gltf.cameras.length - 1, translation: [p.x, p.y, p.z], rotation: [q.x, q.y, q.z, q.w] }) - 1; gltf.scenes[gltf.scene || 0].nodes.push(ci);
  const mapped = B.fromWorld(w), res = B.toGltf(gltf, mapped, nameOf);
  const readAcc = B.accessorReader(gltf);
  for (const d of res.demoted) { const l = mapped.ledger.find((x) => x.route === d.route && x.mapped); if (l) { l.mapped = false; l.why = d.why; } }   // pointer tracks the glTF could not hold go back to the ledger
  const held = res.held, canA = B.canon(held, nameOf), canG = B.canon(B.fromGltf(gltf, readAcc), nameOf);
  const touch = held.clocks.filter((k) => k.trigger.kind === 'select').map((k) => nameOf(k.trigger.node));
  return { gltf: JSON.stringify(gltf), ledger: mapped.ledger, lost: res.lost.concat(texLoss), canon: canA, convergence: B.sameCanon(canA, canG),
    clocks: held.clocks.map((k) => ({ ts: k.ts.def, trigger: k.trigger.kind === 'load' ? 'load' : 'select:' + nameOf(k.trigger.node), loop: k.loop, cycleInterval: k.cycleInterval, chans: k.chans.map((ch) => ({ target: nameOf(ch.target), def: ch.target.def, field: ch.field, kind: ch.kind, key: ch.key, keyValue: ch.keyValue })).concat(k.ptr.map((t) => t.kind === 'vis'
        ? { kind: 'vis', target: nameOf(t.node), def: t.src.node.def, field: t.src.field, eq: t.src.eq, childVisible: t.src.childVisible, key: t.F, keyValue: t.V }
        : { kind: 'mat', target: nameOf(t.mat), def: t.mat.def, matType: t.mat.type, field: t.prop, fields: t.fields, vertexColours: t.vertexColours || undefined, shape: nameOf(t.shapes[0]), key: t.F, keyValue: t.V, resampleErr: t.err })) })), select: [...new Set(touch)] };
};</script>`,
};
const srv = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]);
  if (files[u]) { r.writeHead(200, { 'content-type': u.endsWith('.js') ? 'text/javascript' : 'text/html' }); return r.end(files[u]); }
  if (u.startsWith('/three/')) { const f = path.join(THREE, u.slice(7)); if (fs.existsSync(f)) { r.writeHead(200, { 'content-type': 'text/javascript' }); return r.end(fs.readFileSync(f)); } }
  for (const s of scenes) { const f = path.join(path.dirname(path.resolve(s)), path.basename(u)); if (fs.existsSync(f) && fs.statSync(f).isFile()) { r.writeHead(200); return r.end(fs.readFileSync(f)); } }
  r.writeHead(404); r.end(); }).listen(0, '127.0.0.1');
const tmo = (p, ms, w) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout: ' + w)), ms))]);
(async () => {
  await new Promise((r) => srv.once('listening', r));
  const br = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
  const pg = await br.newPage({ viewport: { width: W, height: H } }); const errs = []; pg.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  await pg.goto('http://127.0.0.1:' + srv.address().port + '/p.html'); await pg.evaluate(() => window.pageReady);
  fs.mkdirSync(path.join(out, 'gltf'), { recursive: true }); fs.mkdirSync(path.join(out, 'A'), { recursive: true });
  const res = { chromium: br.version(), three: JSON.parse(fs.readFileSync(path.join(THREE, 'package.json'))).version, scenes: {} };
  for (const s of scenes) {
    const name = path.basename(s, '.x3d'), A = fs.readFileSync(s, 'utf8'); fs.writeFileSync(path.join(out, 'A', name + '.x3d'), A);
    for (const f of fs.readdirSync(path.dirname(path.resolve(s)))) if (/\.(png|jpg|jpeg)$/i.test(f) && !fs.existsSync(path.join(out, 'A', f))) fs.copyFileSync(path.join(path.dirname(path.resolve(s)), f), path.join(out, 'A', f));
    try { await tmo(pg.evaluate((x) => window.load(x), A), 20000, 'load'); const r = await tmo(pg.evaluate(() => window.build()), 30000, 'build');
      fs.writeFileSync(path.join(out, 'gltf', name + '.gltf'), r.gltf); delete r.gltf; res.scenes[name] = r;
      process.stdout.write(`${name}: clocks ${r.clocks.length}, channels ${r.clocks.reduce((a, k) => a + k.chans.length, 0)}, routes mapped ${r.ledger.filter((l) => l.mapped).length} of ${r.ledger.length}, convergence ${r.convergence.length ? r.convergence.slice(0, 2).join('; ') : 'exact'}\n`);
    } catch (e) { res.scenes[name] = { error: String(e).slice(0, 300) }; process.stdout.write(name + ' ERROR ' + String(e).slice(0, 120) + '\n'); }
    fs.writeFileSync(path.join(out, 'behaviour.json'), JSON.stringify(res, null, 1));
  }
  res.pageErrors = errs.slice(0, 10); fs.writeFileSync(path.join(out, 'behaviour.json'), JSON.stringify(res, null, 1)); await br.close(); srv.close();
})().catch((e) => { console.error(e); process.exit(1); });
