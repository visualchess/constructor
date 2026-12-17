// view3d.js — 3D-ГЛАЗОК (three.js): сцена, сэмплирование профиля, rebuild3D

let vp = null, bigWrap = null;
let scene = null, camera = null, renderer = null, controls = null, mesh = null;
let matPart = null, grids = [], projGroup = null, axisLabels = [];

function init3D() {
  vp = document.getElementById('viewport');
  bigWrap = document.getElementById('bigWrap');
  if (!vp || !bigWrap) return;

  scene = new THREE.Scene();
  scene.background = new THREE.Color(cfg3dBg);
  camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
  camera.position.set(2.2, 1.4, 3.0);
  renderer = new THREE.WebGLRenderer({ antialias: true });
  controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0, 0);

  scene.add(new THREE.AmbientLight(0xffffff, 0.6));
  const dl = new THREE.DirectionalLight(0xffffff, 0.8);
  dl.position.set(4, 8, 5);
  scene.add(dl);
  buildGrid();

  matPart = new THREE.MeshStandardMaterial({ color: new THREE.Color(cfg3dSurface),
    metalness: 0.35, roughness: 0.45 });

  vp.addEventListener('dblclick', () => {
    bigWrap.style.display = 'block';
    vp.style.background = '#fff';   // маленькое окно больше не чёрное
    placeRenderer(bigWrap);
  });
  bigWrap.addEventListener('dblclick', () => {
    bigWrap.style.display = 'none';
    vp.style.background = '';
    placeRenderer(vp);
  });

  window.addEventListener('resize', () => { renderSVG(); resizeRenderer(); });

  placeRenderer(vp);
  trace3D('init3D');
  animate();
}

function trace3D(reason) {
  const bg = scene && scene.background ? '#' + scene.background.getHexString() : 'нет сцены';
  const g = projGroup;
  const lines = g ? g.children.map(o => o.name + '=' + o.visible).join(' ') : 'нет группы';
  const surf = matPart && matPart.color ? '#' + matPart.color.getHexString() : 'нет';
  const text = '[CFG3D ' + reason + ']\n' +
    'bg=' + cfg3dBg + ' scene=' + bg + '\n' +
    'grid=' + cfg3dGrid + ' w=' + cfg3dGridWidth + ' grids=' + grids.length + '\n' +
    'surface=' + cfg3dSurface + ' mat=' + surf + '\n' +
    'projColor=' + cfg3dProjColor + ' w=' + cfg3dProjWidth + '\n' +
    'gap=' + cfg3dGap + ' labels=' + axisLabels.length + '\n' +
    'proj=' + cfgProjXY + '/' + cfgProjXZ + '/' + cfgProjYZ + '\n' +
    'lines: ' + lines;
  const el = document.getElementById('cfg3dTrace');
  if (el) el.textContent = text;
  //console.log(text);
}

function placeRenderer(host) {
  host.appendChild(renderer.domElement);
  const w = host.clientWidth, h = host.clientHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}
function resizeRenderer() {
  const host = renderer.domElement.parentNode;
  if (host) placeRenderer(host);
}

function boxR() { return Math.max(rev.R || 0.1, 0.1); }
function boxL() { return Math.max(rev.L || 2, 2); }
function boxSize() { return Math.max(boxL(), 2 * boxR(), 2); }

function niceGridStep(maxDim) {
  for (const s of [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2]) if (maxDim / s <= 12) return s;
  return 2;
}

function makeRectGrid(w, h, step, color) {
  const pts = [];
  const hw = w / 2, hh = h / 2;
  for (let x = -hw; x <= hw + 1e-9; x += step) pts.push(x, 0, -hh, x, 0, hh);
  for (let z = -hh; z <= hh + 1e-9; z += step) pts.push(-hw, 0, z, hw, 0, z);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const m = new THREE.LineBasicMaterial({ color: new THREE.Color(color) });
  return new THREE.LineSegments(g, m);
}

function buildGrid() {
  if (!scene) return;
  grids.forEach(g => {
    scene.remove(g);
    if (g.geometry) g.geometry.dispose();
    if (g.material) g.material.dispose();
  });
  const R = boxR(), L = boxL(), gap = cfg3dGap;
  const maxDim = Math.max(L, 2 * R);
  const step = niceGridStep(maxDim);
  // Размер плоскости округляем вверх до кратного шагу — клетки целые, края замкнуты
  const floorW = Math.ceil(2 * R / step) * step;
  const floorH = Math.ceil(L / step) * step;
  const floor = makeRectGrid(floorW, floorH, step, cfg3dGrid);
  floor.position.set(0, -R - gap, 0);
  
  const backW = Math.ceil(2 * R / step) * step;
  const backH = Math.ceil(2 * R / step) * step;
  const back = makeRectGrid(backW, backH, step, cfg3dGrid);
  back.rotation.set(Math.PI / 2, 0, 0);
  back.position.set(0, 0, -L / 2 - gap);
  
  const leftW = Math.ceil(2 * R / step) * step;
  const leftH = Math.ceil(L / step) * step;
  const left = makeRectGrid(leftW, leftH, step, cfg3dGrid);
  left.rotation.set(0, 0, Math.PI / 2);
  left.position.set(-R - gap, 0, 0);
  
  grids = [floor, back, left];
  grids.forEach(g => scene.add(g));
  buildAxisLabels();
}

function buildAxisLabels() {
  axisLabels.forEach(s => {
    scene.remove(s);
    if (s.material) {
      if (s.material.map) s.material.map.dispose();
      s.material.dispose();
    }
  });
  axisLabels = [];
  if (!scene) return;
  const R = boxR(), L = boxL(), gap = cfg3dGap;
  // Углы короба (после патча 4 плоскости смыкаются, метки в узлах):
  //   X = правый-низ-зад,  Y = левый-верх-зад,  Z = левый-низ-зад
  // X и Y — на дальнем конце своей оси, оттолкнуты от угла пересечения
  // трёх плоскостей (-R-gap, -R-gap, -L/2-gap) на +gap наружу.
  // Z — на левом нижнем конце оси Z (передний угол).
  const places = [
    ['X',  R + gap,  -R - gap, -L / 2 - gap],
    ['Y', -R - gap,   R + gap, -L / 2 - gap],
    ['Z', -R - gap,  -R - gap,  L / 2 + gap]
  ];
  places.forEach(([letter, x, y, z]) => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    ctx.font = 'bold 100px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#000';
    ctx.fillStyle = cfg3dGrid;
    ctx.strokeText(letter, 64, 68);
    ctx.fillText(letter, 64, 68);
    const tex = new THREE.CanvasTexture(c);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, depthTest: false, transparent: true
    }));
    spr.position.set(x, y, z);
    spr.scale.set(0.18, 0.18, 1);
    spr.renderOrder = 20;
    scene.add(spr);
    axisLabels.push(spr);
  });
}

// Лента из ломаной vectors (Vector3) шириной width, в плоскости с нормалью n.
function projectionLine(vectors, width, n) {
  const w = Math.max(0.001, width);
  const pos = [];
  const v = new THREE.Vector3(), perp = new THREE.Vector3();
  for (let i = 0; i < vectors.length - 1; i++) {
    v.subVectors(vectors[i + 1], vectors[i]);
    perp.crossVectors(n, v);
    if (perp.lengthSq() < 1e-12) continue;
    perp.normalize().multiplyScalar(w / 2);
    const a = vectors[i], b = vectors[i + 1];
    pos.push(a.x - perp.x, a.y - perp.y, a.z - perp.z,
             a.x + perp.x, a.y + perp.y, a.z + perp.z,
             b.x - perp.x, b.y - perp.y, b.z - perp.z);
    pos.push(a.x + perp.x, a.y + perp.y, a.z + perp.z,
             b.x + perp.x, b.y + perp.y, b.z + perp.z,
             b.x - perp.x, b.y - perp.y, b.z - perp.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const m = new THREE.MeshBasicMaterial({
    color: cfg3dProjColor, side: THREE.DoubleSide,
    depthTest: true, transparent: true, opacity: 0.95
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.renderOrder = 10;
  return mesh;
}

function rebuildProjections() {
  if (!scene) return;
  if (projGroup) {
    scene.remove(projGroup);
    projGroup.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }
  projGroup = new THREE.Group();
  projGroup.name = 'projections';
  const pts = sampleFor3D().map(p => ({ z: p.z - rev.L / 2, r: Math.abs(p.r) }));
  if (pts.length > 1) {
    const R = boxR(), L = boxL(), gap = cfg3dGap;
    const maxR = pts.reduce((m, p) => Math.max(m, p.r), 0) || R;
    const eps = 0.004;   // вынос проекции с плоскости стены внутрь короба
    const floorY = -R - gap + eps, wallX = -R - gap + eps, zBack = -L / 2 - gap + eps;
    const side = pts.concat(pts.slice().reverse().map(p => ({ z: p.z, r: -p.r })));

    // XY — окружность на задней стене
    const circle = [];
    for (let i = 0; i <= 64; i++) {
      const a = i / 64 * Math.PI * 2;
      circle.push(new THREE.Vector3(maxR * Math.cos(a), maxR * Math.sin(a), zBack));
    }
    const xy = projectionLine(circle, cfg3dProjWidth * 0.002, new THREE.Vector3(0, 0, 1));
    xy.name = 'projXY'; xy.visible = cfgProjXY;
    projGroup.add(xy);

    // XZ — силуэт на полу
    const xz = projectionLine(side.map(p => new THREE.Vector3(p.r, floorY, p.z)),
      cfg3dProjWidth * 0.002, new THREE.Vector3(0, 1, 0));
    xz.name = 'projXZ'; xz.visible = cfgProjXZ;
    projGroup.add(xz);

    // YZ — силуэт на левой стене
    const yz = projectionLine(side.map(p => new THREE.Vector3(wallX, p.r, p.z)),
      cfg3dProjWidth * 0.002, new THREE.Vector3(1, 0, 0));
    yz.name = 'projYZ'; yz.visible = cfgProjYZ;
    projGroup.add(yz);
  }
  scene.add(projGroup);
  trace3D('rebuildProjections');
}

function apply3DConfig() {
  if (!scene) return;
  scene.background = new THREE.Color(cfg3dBg);
  if (matPart && matPart.color) matPart.color.set(cfg3dSurface);
  buildGrid();
  if (projGroup) {
    const xy = projGroup.getObjectByName('projXY');
    const xz = projGroup.getObjectByName('projXZ');
    const yz = projGroup.getObjectByName('projYZ');
    if (xy) xy.visible = cfgProjXY;
    if (xz) xz.visible = cfgProjXZ;
    if (yz) yz.visible = cfgProjYZ;
  }
  rebuildProjections();
  trace3D('apply3DConfig');
}

function sampleFor3D() {
  const loop = buildLoop();
  const L = loop.length;
  if (L < 2) return [];
  let T = L;
  for (let i = 0; i < L; i++)
    if (loop[i].role === 'R') { T = i; break; }
  const out = [];
  const first = loop[0];
  if (Math.abs(first.r) > 1e-6) out.push({ z:first.z, r:0 });
  out.push({ z:first.z, r:Math.abs(first.r) });
  for (let i = 0; i < T-1; i++) {
    const a = loop[i], b = loop[i+1];
    const seg = segInfo(loop, L, i);
    if (!seg.flag) { out.push({ z:b.z, r:Math.abs(b.r) }); continue; }
    for (let q = 1; q <= 16; q++) {
      const t = q/16;
      out.push({ z: bez2(a.z, seg.c1.z, seg.c2.z, b.z, t),
                 r: Math.abs(bez2(a.r, seg.c1.r, seg.c2.r, b.r, t)) });
    }
  }
  const last = out[out.length-1];
  if (last.r > 1e-6) out.push({ z:last.z, r:0 });
  return out;
}

function rebuild3D() {
  if (!scene) { init3D(); }
  if (!scene) return;
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh = null; }
  buildGrid();
  if (type === 'loft') {
    const g = new THREE.CylinderGeometry(0.15, 0.15, 6, 24);
    g.rotateX(Math.PI/2);
    mesh = new THREE.Mesh(g, matPart);
    scene.add(mesh);
    rebuildProjections();
    return;
  }
  const pts = sampleFor3D();
  if (pts.length < 2) { rebuildProjections(); return; }
  const profile = pts.map(p => new THREE.Vector2(p.r, p.z));
  const geo = new THREE.LatheGeometry(profile, 64);
  geo.rotateX(Math.PI/2);
  geo.translate(0, 0, -rev.L/2);
  mesh = new THREE.Mesh(geo, matPart);
  scene.add(mesh);
  rebuildProjections();
}

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}
