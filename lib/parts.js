// ====== РЕЕСТР ДЕТАЛЕЙ ======
const PARTS = [];
const reg = p => PARTS.push(p);

// --- Колесо ---
reg({ id:'wheel', title:'Колесо',
  params:[
    { id:'r', label:'Радиус, м', min:0.2, max:0.6, step:0.005, def:0.46 },
    { id:'w', label:'Толщина, м', min:0.05, max:0.30, step:0.005, def:0.14 }
  ],
  build(p){
    const g = new THREE.Group();
    const disk = new THREE.Mesh(new THREE.CylinderGeometry(p.r, p.r, p.w, 48), MATS.metal);
    disk.rotation.z = Math.PI/2;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(p.r*0.93, p.r*0.93, p.w*1.7, 48), MATS.dark);
    band.rotation.z = Math.PI/2;
    g.add(disk, band);
    return g;
  }
});

// --- Колёсная пара ---
reg({ id:'axle', title:'Колёсная пара',
  params:[
    { id:'r', label:'Радиус колеса, м', min:0.2, max:0.6, step:0.005, def:0.46 },
    { id:'gauge', label:'Колея, м', min:1.2, max:1.7, step:0.005, def:1.52 }
  ],
  build(p){
    const g = new THREE.Group();
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, p.gauge, 24), MATS.metal);
    axle.rotation.z = Math.PI/2;
    g.add(axle);
    const wW = 0.14;
    for (const s of [-1, 1]) {
      const w = PARTS.find(q => q.id === 'wheel').build({ r: p.r, w: wW });
      w.position.x = s * (p.gauge/2 - wW/2);
      g.add(w);
    }
    return g;
  }
});

// --- Тележка ---
reg({ id:'bogie', title:'Тележка',
  params:[
    { id:'r', label:'Радиус колеса, м', min:0.2, max:0.6, step:0.005, def:0.46 },
    { id:'base', label:'База, м', min:1.5, max:3.5, step:0.05, def:2.5 }
  ],
  build(p){
    const g = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.35, p.base + 0.8), MATS.dark);
    frame.position.y = p.r + 0.35;
    g.add(frame);
    for (const s of [-1, 1]) {
      const ax = PARTS.find(q => q.id === 'axle').build({ r: p.r, gauge: 1.52 });
      ax.position.z = s * p.base/2;
      g.add(ax);
    }
    return g;
  }
});

// --- Тело вагона ---
reg({ id:'body', title:'Тело вагона',
  params:[
    { id:'w', label:'Ширина, м', min:2.5, max:3.6, step:0.005, def:3.265 },
    { id:'h', label:'Высота, м', min:2.0, max:4.5, step:0.05, def:3.3 },
    { id:'l', label:'Длина, м', min:10, max:30, step:0.1, def:24 }
  ],
  build(p){
    const g = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(p.w, p.h, p.l), MATS.body);
    box.position.y = p.h/2;
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(p.w + 0.02, 0.16, p.l), MATS.stripe);
    stripe.position.y = 1.1;
    g.add(box, stripe);
    return g;
  }
});

// --- Юбка ---
reg({ id:'skirt', title:'Юбка',
  params:[
    { id:'w', label:'Ширина, м', min:2.0, max:3.4, step:0.005, def:3.165 },
    { id:'h', label:'Высота, м', min:0.3, max:1.2, step:0.01, def:0.55 },
    { id:'l', label:'Длина, м', min:5, max:30, step:0.1, def:24 }
  ],
  build(p){
    const g = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(p.w, p.h, p.l), MATS.skirt);
    box.position.y = p.h/2;
    g.add(box);
    return g;
  }
});

// --- Полу-тамбур ---
reg({ id:'halfVestibule', title:'Полу-тамбур',
  params:[
    { id:'w', label:'Ширина, м', min:2.0, max:3.4, step:0.005, def:2.9 },
    { id:'h', label:'Высота, м', min:1.5, max:3.5, step:0.05, def:2.8 },
    { id:'d', label:'Глубина, м', min:0.3, max:1.5, step:0.01, def:0.8 }
  ],
  build(p){
    const g = new THREE.Group();
    const shell = new THREE.Mesh(new THREE.BoxGeometry(p.w, p.h, p.d), MATS.body);
    shell.position.y = p.h/2;
    const floor = new THREE.Mesh(new THREE.BoxGeometry(p.w, 0.1, p.d), MATS.dark);
    floor.position.y = 0.05;
    g.add(shell, floor);
    return g;
  }
});

// --- Токоприёмник ---
reg({ id:'pantograph', title:'Токоприёмник',
  params:[
    { id:'open', label:'Раскрыв (0…1)', min:0, max:1, step:0.01, def:0.7 },
    { id:'L1', label:'Нижнее плечо, м', min:0.8, max:2.0, step:0.05, def:1.5 },
    { id:'L2', label:'Верхнее плечо, м', min:0.8, max:2.0, step:0.05, def:1.4 }
  ],
  build(p){
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 1.8), MATS.dark);
    base.position.y = 0.06;
    g.add(base);

    const lower = new THREE.Group();
    lower.position.set(-0.5, 0.12, 0.6);
    const a1 = new THREE.Mesh(new THREE.BoxGeometry(0.07, p.L1, 0.07), MATS.metal);
    a1.position.y = p.L1/2;
    lower.add(a1);
    lower.rotation.x = -(0.15 + p.open * 0.55);

    const upper = new THREE.Group();
    upper.position.y = p.L1;
    const a2 = new THREE.Mesh(new THREE.BoxGeometry(0.07, p.L2, 0.07), MATS.metal);
    a2.position.y = p.L2/2;
    upper.add(a2);
    upper.rotation.x = 0.3 + p.open * 1.0;
    const head = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.06, 0.25), MATS.dark);
    head.position.y = p.L2;
    upper.add(head);

    lower.add(upper);
    g.add(lower);
    return g;
  }
});

// --- Носовой обтекатель (перенос со стенда, параметризован) ---
reg({ id:'nose', title:'Носовой обтекатель',
  params:[
    { id:'len', label:'Длина, м', min:2, max:8, step:0.1, def:6 },
    { id:'R', label:'Жёсткая зона, м', min:0, max:3, step:0.05, def:0.5 },
    { id:'tipH', label:'Высота носка (доля)', min:0.1, max:0.6, step:0.01, def:0.32 },
    { id:'tipW', label:'Ширина носка (доля)', min:0.2, max:1.0, step:0.01, def:0.74 },
    { id:'chin', label:'Подъём пола (доля)', min:0, max:0.4, step:0.01, def:0.14 },
    { id:'roofBulge', label:'Полнота крыши', min:0, max:0.5, step:0.01, def:0.10 }
  ],
  build(p){
    const BW = 3.265, BH = 3.3;
    const ring = [{x:-BW/2,y:0},{x:BW/2,y:0},{x:BW/2,y:BH},{x:-BW/2,y:BH}];
    const sections = [];
    const effR = Math.min(p.R, p.len*0.4);
    for (let i = 0; i <= 60; i++) {
      const z = i/60*p.len;
      let roofY, floorY, scaleW, u;
      if (z <= effR) { roofY = BH; floorY = 0; scaleW = 1; u = 0; }
      else {
        u = (z - effR)/(p.len - effR);
        const tipRoof = p.tipH*BH, tipFloor = p.chin*BH;
        roofY  = bez({v:BH}, {v:BH*(1-p.roofBulge)}, {v:tipRoof*(1+p.roofBulge*0.5)}, {v:tipRoof}, u);
        floorY = bez({v:0}, {v:0}, {v:tipFloor}, {v:tipFloor}, u);
        scaleW = bez({v:1}, {v:1}, {v:p.tipW}, {v:p.tipW}, u);
      }
      sections.push({ pts: ring.map(q => new THREE.Vector3(q.x*scaleW, floorY + (q.y/BH)*(roofY - floorY), z)),
                      z, scaleW, roofY, floorY });
    }
    // Купол носка
    const lastS = sections[sections.length-1];
    const midY = (lastS.roofY + lastS.floorY)/2;
    const capLen = (lastS.roofY - lastS.floorY)*0.9;
    for (let k = 1; k <= 12; k++) {
      const v = k/12, f = Math.max(0.02, Math.cos(v*Math.PI/2));
      const z = p.len + capLen*Math.sin(v*Math.PI/2);
      const roofY = midY + (lastS.roofY - midY)*f;
      const floorY = midY - (midY - lastS.floorY)*f;
      const scaleW = lastS.scaleW*f;
      sections.push({ pts: ring.map(q => new THREE.Vector3(q.x*scaleW, floorY + (q.y/BH)*(roofY - floorY), z)),
                      z, scaleW, roofY, floorY });
    }
    // Триангуляция
    const verts = [];
    for (let i = 0; i < sections.length-1; i++) {
      const c = sections[i].pts, nx = sections[i+1].pts;
      for (let j = 0; j < ring.length; j++) {
        const jN = (j+1) % ring.length;
        verts.push(c[j].x,c[j].y,c[j].z, c[jN].x,c[jN].y,c[jN].z, nx[j].x,nx[j].y,nx[j].z);
        verts.push(c[jN].x,c[jN].y,c[jN].z, nx[jN].x,nx[jN].y,nx[jN].z, nx[j].x,nx[j].y,nx[j].z);
      }
    }
    const g = new THREE.Group();
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geom.computeVertexNormals();
    g.add(new THREE.Mesh(geom, MATS.body));
    // Веер-носик
    const tip = sections[sections.length-1];
    const ctr = new THREE.Vector3();
    tip.pts.forEach(q => ctr.add(q));
    ctr.multiplyScalar(1/tip.pts.length);
    const fv = [];
    for (let j = 0; j < tip.pts.length; j++) {
      const jN = (j+1) % tip.pts.length;
      fv.push(tip.pts[j].x,tip.pts[j].y,tip.pts[j].z,
              tip.pts[jN].x,tip.pts[jN].y,tip.pts[jN].z,
              ctr.x,ctr.y,ctr.z);
    }
    const fgeom = new THREE.BufferGeometry();
    fgeom.setAttribute('position', new THREE.Float32BufferAttribute(fv, 3));
    fgeom.computeVertexNormals();
    g.add(new THREE.Mesh(fgeom, MATS.body));
    return g;
  }
});
