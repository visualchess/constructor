// trace.js — АВТО-ОБВОДКА КОНТУРА: автопилот, развилки, бан-лист

let trace = null;
let traceBans = [];
let btnTrace = null, traceSvg = null;

const TDIRS = {
  U: { dx:0, dy:-1, label:'вверх'  },
  D: { dx:0, dy:1,  label:'вниз'   },
  R: { dx:1, dy:0,  label:'вправо' },
  L: { dx:-1,dy:0,  label:'влево'  }
};
const TORDER = ['U','R','D','L'];
const TSTEP_MS = 260;

const tCv = document.createElement('canvas');
const tCtx = tCv.getContext('2d', { willReadFrequently:true });

function isBanned(key) {
  const w = trace.win;
  return traceBans.some(b => b.key === key &&
    Math.abs(b.ix - trace.pos.ix) <= w*0.6 &&
    Math.abs(b.iy - trace.pos.iy) <= w*0.6);
}
function addBan(key) {
  traceBans.push({ ix: trace.pos.ix, iy: trace.pos.iy, key });
}

function traceZone() {
  const c = img.cal;
  return { x1:c.ix1, yMid:c.iy1, x2: rev.sym ? (c.ix1 + c.ix2)/2 : c.ix2 };
}

function startTrace() {
  if (type !== 'rev') { calStatus.textContent = 'Авто-обводка — пока только для тел вращения.'; return; }
  if (!img.obj) { calStatus.textContent = 'Сначала загрузите чертёж (кнопка «Импорт чертежа»).'; return; }
  if (!(img.cal && img.cal.ok)) { calStatus.textContent = 'Сначала примените калибровку — старт от её левой точки.'; return; }
  if (img.calibMode) { calStatus.textContent = 'Сначала завершите калибровку (Esc).'; return; }
  const rg = traceZone();
  trace = { win:14, pos:{ix:rg.x1, iy:rg.yMid}, dir:TDIRS.U,
            path:[{ix:rg.x1, iy:rg.yMid}], fork:null, zone:rg,
            lpX:null, lpY:null, auto:true };
  btnTrace.textContent = 'Остановить обводку';
  calStatus.textContent = 'ОБВОДКА: трасса идёт сама от левой точки. Space — пауза/продолжить; ' +
    'на развилке — цифра 1..N (Shift+цифра — забанить ветвь) или клик по стрелке (правый клик — бан); ' +
    'Backspace — назад; Enter — готово; Esc — отмена.';
  renderSVG();
  const cands = traceCands();
  if (cands.length === 1) { trace.dir = TDIRS[cands[0]]; runAuto(); }
  else if (cands.length > 1) makeFork(cands);
  else { trace.auto = false;
    calStatus.textContent = 'Обводка: у стартовой точки линий не видно. Стрелка — направление, Space — продолжить.';
    drawTrace(); }
}

function cancelTrace(msg) {
  trace = null;
  traceSvg.style.display = 'none';
  loupe.classList.remove('trace');
  loupe.style.display = 'none';
  btnTrace.textContent = 'Авто-обводка контура';
  calStatus.textContent = msg || 'Обводка остановлена, точки контура не тронуты.';
  renderSVG();
}

function makeFork(cands) {
  trace.fork = { cands };
  trace.auto = false;
  calStatus.textContent = 'РАЗВИЛКА: выберите направление — ' +
    cands.map((k,i) => (i+1) + ' — ' + TDIRS[k].label).join(', ') +
    ' (цифра или клик по стрелке; Shift+цифра — забанить).';
  drawTrace();
}

function runAuto() {
  if (!trace || trace.fork || !trace.auto) return;
  autoTick();
}

function autoTick() {
  if (!trace || trace.fork || !trace.auto) return;
  const cands = traceCands();
  if (cands.length === 1) {
    trace.dir = TDIRS[cands[0]];
    stepIn();
    if (trace) setTimeout(autoTick, TSTEP_MS);
    return;
  }
  if (cands.length === 0) {
    trace.auto = false;
    calStatus.textContent = 'Линия оборвалась: Backspace — назад, стрелка — направление, Space — продолжить, Enter — готово.';
    drawTrace();
    return;
  }
  makeFork(cands);
}

function chooseFork(key) {
  if (!trace || !trace.fork) return;
  trace.fork = null;
  trace.dir = TDIRS[key];
  trace.auto = true;
  calStatus.textContent = 'Идём ' + TDIRS[key].label + '. Space — пауза.';
  runAuto();
}

function stepIn() {
  if (!trace) return;
  const rg = trace.zone, win = trace.win;
  const nx = clamp(trace.pos.ix + trace.dir.dx*win, rg.x1, rg.x2);
  const ny = clamp(trace.pos.iy + trace.dir.dy*win, 0, rg.yMid);
  trace.pos = { ix:nx, iy:ny };
  trace.path.push({ ix:nx, iy:ny });
  if (nx >= rg.x2 - 0.5) { commitTrace(); return; }
  drawTrace();
}

function traceUndo() {
  if (!trace || trace.path.length <= 1) return;
  trace.path.pop();
  const p = trace.path[trace.path.length-1];
  trace.pos = { ix:p.ix, iy:p.iy };
  trace.fork = null; trace.auto = false;
  calStatus.textContent = 'Шаг отменён (пауза), точек в трассе: ' + trace.path.length + '. Space — продолжить.';
  drawTrace();
}

function commitTrace() {
  if (!trace) return;
  if (trace.path.length < 3) {
    trace.auto = false;
    calStatus.textContent = 'Слишком мало точек (' + trace.path.length + ') для контура. Продолжите трассу.';
    drawTrace();
    return;
  }
  const c = img.cal;
  const pxDist = Math.hypot(c.ix2 - c.ix1, c.iy2 - c.iy1) || 1;
  const k = c.len / pxDist;
  const seen = [];
  trace.path.forEach(p => {
    const z = clamp((p.ix - c.ix1)*k, 0, rev.L);
    const r = clamp((c.iy1 - p.iy)*k, 0, rev.R);
    const last = seen[seen.length-1];
    if (last && Math.abs(last.z - z) < 1e-9 && Math.abs(last.r - r) < 1e-9) return;
    seen.push({ z, r });
  });
  rev.pts = seen.map(p => ({ z:p.z, r:p.r, id:++uid }));
  cancelTrace('КОНТУР СОБРАН: ' + rev.pts.length + ' точек (заменили прежний список). Точки правятся мышью и в списке, сегменты — флажками.');
  renderPts(); rebuild3D();
}

function scanWindow(cx, cy, win) {
  const W = img.obj.naturalWidth, H = img.obj.naturalHeight;
  const x0 = Math.round(clamp(cx - win/2, 0, Math.max(0, W-2)));
  const y0 = Math.round(clamp(cy - win/2, 0, Math.max(0, H-2)));
  const w = Math.min(win, W - x0), h = Math.min(win, H - y0);
  if (w < 4 || h < 4) return null;
  tCv.width = w; tCv.height = h;
  tCtx.drawImage(img.obj, x0, y0, w, h, 0, 0, w, h);
  const d = tCtx.getImageData(0, 0, w, h).data;
  const g = new Float32Array(w*h);
  let sum = 0;
  for (let i = 0; i < w*h; i++) { g[i] = (d[i*4]+d[i*4+1]+d[i*4+2])/3; sum += g[i]; }
  return { x0, y0, w, h, g, bg: sum/(w*h) };
}

function candAllowed(D) {
  const rg = trace.zone, win = trace.win;
  const nx = trace.pos.ix + D.dx*win*0.5;
  const ny = trace.pos.iy + D.dy*win*0.5;
  if (nx < rg.x1 - 1 || nx > rg.x2 + 1) return false;
  if (ny < 0 || ny > rg.yMid) return false;
  return true;
}

function traceCands() {
  const win = trace.win;
  const sw = scanWindow(trace.pos.ix, trace.pos.iy, win);
  if (!sw) return [];
  const out = [];
  for (const key of TORDER) {
    const D = TDIRS[key];
    if (trace.dir && D.dx === -trace.dir.dx && D.dy === -trace.dir.dy) continue;
    if (!candAllowed(D)) continue;
    let dark = 0;
    for (let q = 1; q <= 6; q++) {
      const t = (q/7) * win;
      const bx = trace.pos.ix + D.dx*t;
      const by = trace.pos.iy + D.dy*t;
      let mn = 255;
      for (let o = -2; o <= 2; o++) {
        const sx = Math.round(bx - D.dy*o) - sw.x0;
        const sy = Math.round(by + D.dx*o) - sw.y0;
        if (sx < 0 || sy < 0 || sx >= sw.w || sy >= sw.h) continue;
        mn = Math.min(mn, sw.g[sy*sw.w + sx]);
      }
      if (mn < sw.bg - 30) dark++;
    }
    if (dark >= 3) out.push(key);
  }
  return out.filter(key => !isBanned(key));
}

function drawTrace() {
  if (!trace || !img.obj) { traceSvg.style.display = 'none'; return; }
  traceSvg.style.display = 'block';
  traceSvg.setAttribute('viewBox', '0 0 ' + M.vbW + ' ' + M.vbH);
  traceSvg.setAttribute('preserveAspectRatio', 'none');
  traceSvg.innerHTML = '';
  const map = imgMap();
  const sw = px => px / M.k;
  const P = (ix, iy) => imgPxToSvg(map, ix, iy);

  traceSvg.appendChild(el('rect', { x:-M.vbW, y:-M.vbH, width:3*M.vbW, height:3*M.vbH,
    fill:'rgba(0,0,0,0)', 'pointer-events':'all' }));

  const rg = trace.zone;
  const a = P(rg.x1, 0), b = P(rg.x2, rg.yMid);
  traceSvg.appendChild(el('rect', { x:a.x, y:a.y, width:b.x-a.x, height:b.y-a.y,
    fill:'rgba(156,39,176,0.05)', stroke:'#9c27b0', 'stroke-width':sw(1),
    'stroke-dasharray': sw(4)+' '+sw(3), 'pointer-events':'none' }));

  if (trace.path.length > 1) {
    const pts = trace.path.map(p => { const q = P(p.ix, p.iy);
      return q.x.toFixed(1) + ',' + q.y.toFixed(1); }).join(' ');
    traceSvg.appendChild(el('polyline', { points: pts, fill:'none', stroke:'#9c27b0',
      'stroke-width':sw(2.5), 'pointer-events':'none' }));
  }

  const c0 = P(trace.pos.ix - trace.win/2, trace.pos.iy - trace.win/2);
  const c1 = P(trace.pos.ix + trace.win/2, trace.pos.iy + trace.win/2);
  traceSvg.appendChild(el('rect', { x:c0.x, y:c0.y, width:c1.x-c0.x, height:c1.y-c0.y,
    fill:'none', stroke:'#9c27b0', 'stroke-width':sw(2), 'pointer-events':'none' }));
  const cp = P(trace.pos.ix, trace.pos.iy);
  traceSvg.appendChild(el('line', { x1:cp.x-sw(9), y1:cp.y, x2:cp.x+sw(9), y2:cp.y,
    stroke:'#9c27b0', 'stroke-width':sw(1.2), 'pointer-events':'none' }));
  traceSvg.appendChild(el('line', { x1:cp.x, y1:cp.y-sw(9), x2:cp.x, y2:cp.y+sw(9),
    stroke:'#9c27b0', 'stroke-width':sw(1.2), 'pointer-events':'none' }));

  if (trace.fork) {
    const posP = P(trace.pos.ix, trace.pos.iy);
    trace.fork.cands.forEach((key, i) => {
      const D = TDIRS[key];
      const eP = P(trace.pos.ix + D.dx*trace.win*2.4,
                   trace.pos.iy + D.dy*trace.win*2.4);
      traceSvg.appendChild(el('line', { x1:posP.x, y1:posP.y, x2:eP.x, y2:eP.y,
        stroke:'#9c27b0', 'stroke-width':sw(3), 'pointer-events':'none' }));
      const t = el('text', { x:eP.x, y:eP.y, fill:'#9c27b0',
        'font-size':sw(18), 'font-family':'Arial', 'font-weight':'bold',
        'text-anchor':'middle', 'pointer-events':'none' });
      t.textContent = String(i+1);
      traceSvg.appendChild(t);
    });
  }

  const gWorld = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  gWorld.setAttribute('transform', worldTransform());
  while (traceSvg.firstChild) gWorld.appendChild(traceSvg.firstChild);
  traceSvg.appendChild(gWorld);

  drawTraceLoupe();
}

function drawTraceLoupe() {
  if (!trace || !img.obj) return;
  const cw = loupeCanvas.width, ch = loupeCanvas.height;
  const zoom = cw / trace.win;
  if (trace.lpX === null) {
    const rect = wrap.getBoundingClientRect();
    trace.lpX = Math.max(8, rect.width - cw - 8);
    trace.lpY = 8;
  }
  loupe.classList.add('trace');
  loupe.style.left = trace.lpX + 'px';
  loupe.style.top = trace.lpY + 'px';
  loupe.style.display = 'block';
  const ctx = loupeCtx;
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cw, ch);
  ctx.imageSmoothingEnabled = false;
  const W = img.obj.naturalWidth, H = img.obj.naturalHeight;
  const baseX = trace.pos.ix - trace.win/2, baseY = trace.pos.iy - trace.win/2;
  const sx0 = clamp(baseX, 0, Math.max(0, W - trace.win));
  const sy0 = clamp(baseY, 0, Math.max(0, H - trace.win));
  const swid = Math.min(trace.win, W - sx0), shei = Math.min(trace.win, H - sy0);
  if (swid > 0 && shei > 0)
    ctx.drawImage(img.obj, sx0, sy0, swid, shei,
      (sx0 - baseX)*zoom, (sy0 - baseY)*zoom, swid*zoom, shei*zoom);
  const rg = trace.zone;
  const ay = (rg.yMid - sy0)*zoom;
  if (ay >= 0 && ay <= ch) {
    ctx.strokeStyle = '#2e7d32'; ctx.setLineDash([6,4]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, ay); ctx.lineTo(cw, ay); ctx.stroke();
    ctx.setLineDash([]);
  }
  const bx = (rg.x2 - sx0)*zoom;
  if (bx >= 0 && bx <= cw) {
    ctx.strokeStyle = '#1565c0'; ctx.setLineDash([6,4]);
    ctx.beginPath(); ctx.moveTo(bx, 0); ctx.lineTo(bx, ch); ctx.stroke();
    ctx.setLineDash([]);
  }
  const cx = (trace.pos.ix - sx0)*zoom, cy = (trace.pos.iy - sy0)*zoom;
  ctx.strokeStyle = '#e91e63'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, ch);
  ctx.moveTo(0, cy); ctx.lineTo(cw, cy); ctx.stroke();
  if (trace.fork) {
    trace.fork.cands.forEach((key, i) => {
      const D = TDIRS[key];
      const ax = cx + D.dx*trace.win*0.7*zoom, ay2 = cy + D.dy*trace.win*0.7*zoom;
      ctx.strokeStyle = '#9c27b0'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(ax, ay2); ctx.stroke();
      ctx.fillStyle = '#9c27b0'; ctx.font = 'bold 14px Arial';
      ctx.fillText(String(i+1), ax + 4, ay2 + 4);
    });
  }
  loupeInfo.textContent = 'ОБВОДКА: окно ' + trace.win + ' px, шагов ' + (trace.path.length-1) +
    (trace.fork ? '  |  РАЗВИЛКА: 1..' + trace.fork.cands.length + ' или клик по стрелке'
                : (trace.auto ? '  |  идёт сама, Space — пауза' : '  |  пауза, Space — продолжить'));
}

function tracePt(evt) {
  const pt = traceSvg.createSVGPoint();
  pt.x = evt.clientX; pt.y = evt.clientY;
  return pt.matrixTransform(traceSvg.getScreenCTM().inverse());
}

function initTrace() {
  btnTrace = document.getElementById('btnTrace');
  traceSvg = document.getElementById('trace-svg');

  if (btnTrace) btnTrace.onclick = () => { if (trace) cancelTrace(); else startTrace(); };

  traceSvg.addEventListener('mousedown', evt => {
    if (!trace) return;
    evt.preventDefault();
    const m = tracePt(evt);
    const map = imgMap();
    if (trace.fork) {
      for (let i = 0; i < trace.fork.cands.length; i++) {
        const D = TDIRS[trace.fork.cands[i]];
        const eP = imgPxToSvg(map, trace.pos.ix + D.dx*trace.win*2.4,
                                    trace.pos.iy + D.dy*trace.win*2.4);
        if (Math.hypot(eP.x - m.x, eP.y - m.y) < trace.win*1.4*map.k) {
          chooseFork(trace.fork.cands[i]); return;
        }
      }
      calStatus.textContent = 'Кликните по стрелке или нажмите цифру 1..' + trace.fork.cands.length + '.';
      return;
    }
    if (trace.auto) {
      trace.auto = false;
      calStatus.textContent = 'Пауза. Space — продолжить, Enter — готово.';
      drawTrace();
    }
  });

  traceSvg.addEventListener('contextmenu', evt => {
    if (!trace || !trace.fork) return;
    evt.preventDefault();
    const m = tracePt(evt);
    const map = imgMap();
    for (let i = 0; i < trace.fork.cands.length; i++) {
      const D = TDIRS[trace.fork.cands[i]];
      const eP = imgPxToSvg(map, trace.pos.ix + D.dx*trace.win*2.4,
                                  trace.pos.iy + D.dy*trace.win*2.4);
      if (Math.hypot(eP.x - m.x, eP.y - m.y) < trace.win*1.4*map.k) {
        const key = trace.fork.cands[i];
        addBan(key);
        trace.fork.cands.splice(i, 1);
        calStatus.textContent = 'Ветвь «' + TDIRS[key].label + '» забанена (правый клик).';
        drawTrace();
        return;
      }
    }
  });

  traceSvg.addEventListener('wheel', e => {
    if (!trace) return;
    e.preventDefault();
    trace.win = clamp(trace.win + (e.deltaY > 0 ? 1 : -1), 10, 20);
    drawTrace();
  }, { passive:false });
}

// Клавиатура трассёра (регистрируется сразу — document существует всегда)
document.addEventListener('keydown', e => {
  if (!trace) return;
  const tag = document.activeElement ? document.activeElement.tagName : '';
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (e.key === 'Escape')    { e.preventDefault(); cancelTrace(); return; }
  if (e.key === ' ')         { e.preventDefault();
    if (trace.fork) return;
    trace.auto = !trace.auto;
    calStatus.textContent = trace.auto ? 'Трасса идёт сама.' : 'Пауза. Space — продолжить.';
    drawTrace(); if (trace.auto) runAuto();
    return; }
  if (e.key === 'Enter')     { e.preventDefault(); commitTrace(); return; }
  if (e.key === 'Backspace') { e.preventDefault(); traceUndo(); return; }
  if (e.key === '+' || e.key === '=') { e.preventDefault();
    trace.win = Math.min(20, trace.win + 1); drawTrace(); return; }
  if (e.key === '-') { e.preventDefault();
    trace.win = Math.max(10, trace.win - 1); drawTrace(); return; }
  if (trace.fork && /^[1-9]$/.test(e.key)) {
    e.preventDefault();
    const i = parseInt(e.key, 10) - 1;
    if (i >= trace.fork.cands.length) return;
    const key = trace.fork.cands[i];
    if (e.shiftKey) {
      addBan(key);
      trace.fork.cands.splice(i, 1);
      calStatus.textContent = 'Ветвь «' + TDIRS[key].label + '» забанена. ' +
        (trace.fork.cands.length
          ? 'Остались: ' + trace.fork.cands.map((k,j)=>(j+1)+' — '+TDIRS[k].label).join(', ')
          : 'Кандидатов не осталось: Backspace — назад.');
      drawTrace();
      return;
    }
    chooseFork(key);
    return;
  }
  if (e.shiftKey && { ArrowUp:1, ArrowDown:1, ArrowRight:1, ArrowLeft:1 }[e.key]) {
    e.preventDefault();
    const bk = { ArrowUp:'U', ArrowDown:'D', ArrowRight:'R', ArrowLeft:'L' }[e.key];
    addBan(bk);
    calStatus.textContent = 'Ветвь «' + TDIRS[bk].label + '» забанена в этой точке. Backspace — назад, Space — продолжить.';
    drawTrace();
    return;
  }
  const dKey = { ArrowUp:'U', ArrowDown:'D', ArrowRight:'R', ArrowLeft:'L' }[e.key];
  if (dKey) {
    e.preventDefault();
    const D = TDIRS[dKey];
    if (trace.fork) {
      const c = trace.fork.cands.find(k => TDIRS[k].dx === D.dx && TDIRS[k].dy === D.dy);
      if (c) chooseFork(c);
      else calStatus.textContent = 'Это направление не среди кандидатов: ' +
        trace.fork.cands.map((k,i)=>(i+1)+' — '+TDIRS[k].label).join(', ');
    } else {
      trace.dir = TDIRS[dKey];
      calStatus.textContent = 'Форс направления: ' + TDIRS[dKey].label + '. Space — продолжить.';
      drawTrace();
    }
  }
});
