/**
 * EasyEDA Pro V4 Live PCB Full-Rule Audit Script (Bridge-ready)
 * -------------------------------------------------------------
 * Execute inside EasyEDA Pro V4 Bridge (`async function(eda) { ... }`) after the
 * final edit (or in `audit` mode) to objectively verify ALL skill rules from live
 * PCB geometry — preventing partial execution or skipped checks.
 *
 * Checks performed:
 *  1. MIPI constant trace width across ALL signal copper layers (L1, L2, Inner L15..L46) & arcs
 *  2. MIPI constant intra-pair spacing, P/N co-layer verification & same-side obstacle bypass (no split P/N around vias/pads)
 *  3. MIPI strictly paired vias, max <= 4 vias/net, & signal-via-to-GND-via distance (<= 30 mil RK3566 target)
 *  4. MIPI exact copper length including arcs (< 6000 mil / 6 inch), intra-pair & inter-pair skew (<= 36 mil RK3566 budget)
 *  5. Board-wide right-angle (90°) & acute-angle (< 90°) corner scan across ALL copper tracks
 *  6. MIPI clearance to inductor (L1), diode (D1), SW & power/backlight traces +
 *     3W inter-pair/signal clearance, 6W CLK advisory clearance, cross-layer crossings & dense via-slot reference blocking
 *  7. Complete Silkscreen audit (PrimitiveString + component PrimitiveAttribute designators):
 *     - Unified orientation per side (forbids mixed 90°/270°)
 *     - No silkscreen overlapping exposed pads or vias
 *     - Connector Pin-1 & last-pin labels on all multi-pin headers/FPCs
 *     - 6-field display specification silkscreen block verification
 *  8. Ratlines, DRC status, and current mechanical snapshot (outline + connectors)
 */

const isSignalCopperLayer = ly => ly === 1 || ly === 2 || (ly >= 15 && ly <= 46);

const allLines = await eda.pcb_PrimitiveLine.getAll();
const allVias = await eda.pcb_PrimitiveVia.getAll();
const allComps = await eda.pcb_PrimitiveComponent.getAll();
const allPolys = await eda.pcb_PrimitivePolyline.getAll();
let allArcs = [];
try { allArcs = await eda.pcb_PrimitiveArc.getAll(); } catch {}
let allStrings = [];
try { allStrings = await eda.pcb_PrimitiveString.getAll(); } catch {}
let allAttrs = [];
try { allAttrs = await eda.pcb_PrimitiveAttribute.getAll(); } catch {}
let allPads = [];
try { allPads = await eda.pcb_PrimitivePad.getAll(); } catch {}

const copperLines = (allLines || [])
  .filter(l => isSignalCopperLayer(l.getState_Layer()))
  .map(l => ({
    id: l.getState_PrimitiveId(),
    net: l.getState_Net() || '',
    ly: l.getState_Layer(),
    sx: l.getState_StartX(),
    sy: l.getState_StartY(),
    ex: l.getState_EndX(),
    ey: l.getState_EndY(),
    len: Math.hypot(l.getState_EndX() - l.getState_StartX(), l.getState_EndY() - l.getState_StartY()),
    w: +(l.getState_LineWidth()).toFixed(2),
    isArc: false,
  }));

const copperArcs = (allArcs || [])
  .filter(a => isSignalCopperLayer(a.getState_Layer?.()))
  .map(a => {
    const sx = a.getState_StartX(), sy = a.getState_StartY();
    const ex = a.getState_EndX(), ey = a.getState_EndY();
    const deg = Math.abs(a.getState_ArcAngle?.() || 0);
    const chord = Math.hypot(ex - sx, ey - sy);
    const alpha = (deg * Math.PI) / 180.0;
    const arcLen = (alpha < 1e-4 || chord < 1e-6)
      ? chord
      : (chord / (2.0 * Math.sin(Math.min(alpha / 2.0, Math.PI - 1e-4)))) * alpha;
    return {
      id: a.getState_PrimitiveId?.(),
      net: a.getState_Net?.() || '',
      ly: a.getState_Layer?.(),
      sx, sy, ex, ey,
      arcAngle_deg: +deg.toFixed(2),
      len: arcLen,
      w: +(a.getState_LineWidth?.() || 0).toFixed(2),
      isArc: true,
    };
  });

const allCopperPrimitives = [...copperLines, ...copperArcs];

const vias = (allVias || []).map(v => ({
  id: v.getState_PrimitiveId(),
  net: v.getState_Net() || '',
  x: v.getState_X(),
  y: v.getState_Y(),
  hd: +(v.getState_HoleDiameter()).toFixed(2),
  d: +(v.getState_Diameter()).toFixed(2),
}));

// Collect all pads (standalone + component pins) deduplicated by id or coordinates
const padRecords = [];
const seenPadKeys = new Set();
function recordPad(p, ownerDes = '') {
  if (!p) return;
  const pid = p.getState_PrimitiveId?.() || '';
  const x = p.getState_X?.();
  const y = p.getState_Y?.();
  if (typeof x !== 'number' || typeof y !== 'number') return;
  const ly = p.getState_Layer?.() ?? 1;
  const key = pid || `${ly}|${x.toFixed(2)}|${y.toFixed(2)}`;
  if (seenPadKeys.has(key)) return;
  seenPadKeys.add(key);

  const padArr = p.getState_Pad?.();
  let wPad = 24.0, hPad = 24.0;
  if (Array.isArray(padArr) && typeof padArr[1] === 'number') {
    const shapeTag = String(padArr[0] ?? '').toUpperCase();
    wPad = Number(padArr[1]) || 24.0;
    hPad = shapeTag.includes('POLYGON') ? wPad : (Number(padArr[2]) || wPad);
  }
  const rot = Math.abs(Math.round(p.getState_Rotation?.() || 0)) % 180;
  if (rot >= 45 && rot <= 135) {
    const tmp = wPad; wPad = hPad; hPad = tmp;
  }
  padRecords.push({
    id: pid,
    comp: ownerDes,
    padNum: String(p.getState_PadNumber?.() ?? ''),
    net: p.getState_Net?.() || '',
    ly,
    x,
    y,
    w: wPad,
    h: hPad,
  });
}
for (const p of (allPads || [])) recordPad(p, '');

const inductorNets = new Set();
const inductorPads = [];
const lockedConnectors = [];
const connectorPinSets = [];

for (const c of (allComps || [])) {
  const des = c.getState_Designator?.() || '';
  const cid = c.getState_PrimitiveId?.();
  let pins = [];
  try {
    pins = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(cid)) || [];
  } catch {}
  for (const p of pins) recordPad(p, des);

  if (/^(U1|U2|J\d+|CN\d+|CON\d+|FPC\d+)$/i.test(des)) {
    lockedConnectors.push({
      d: des, id: cid,
      x: +(c.getState_X()).toFixed(2), y: +(c.getState_Y()).toFixed(2),
      rot: +(c.getState_Rotation()).toFixed(2), ly: c.getState_Layer(),
    });
    const numbered = [];
    for (const p of pins) {
      const rawNum = String(p.getState_PadNumber?.() ?? '').trim();
      if (/^\d+$/.test(rawNum)) {
        const nVal = parseInt(rawNum, 10);
        if (nVal >= 1 && nVal <= 200) {
          numbered.push({ num: nVal, x: p.getState_X(), y: p.getState_Y() });
        }
      }
    }
    if (numbered.length >= 4) {
      numbered.sort((a, b) => a.num - b.num);
      const minNum = numbered[0].num;
      const maxNum = numbered[numbered.length - 1].num;
      connectorPinSets.push({
        designator: des,
        compLayer: c.getState_Layer(),
        pinCount: numbered.length,
        firstPinNum: minNum,
        lastPinNum: maxNum,
        firstPins: numbered.filter(x => x.num === minNum),
        lastPins: numbered.filter(x => x.num === maxNum),
      });
    }
  }
  if (/^(L\d+|D\d+)$/i.test(des)) {
    for (const p of pins) {
      const n = p.getState_Net?.() || '';
      if (n && n !== 'GND') inductorNets.add(n);
      inductorPads.push({ comp: des, pad: p.getState_PadNumber?.(), net: n, x: p.getState_X(), y: p.getState_Y() });
    }
  }
}

// Robustly pair MIPI differential nets (requires BOTH P & N or + & - counterparts so single-ended
// nets like MIPI_RSTN / MIPI_EN / MIPI_PEN are never misclassified as differential!)
const allCopperNets = [...new Set(allCopperPrimitives.map(l => l.net).filter(Boolean))].sort();
const netSet = new Set(allCopperNets);
const mipiKeywordRe = /(MIPI|DSI|^(CLK|D[0-3])([PN+-]|_[PN])$)/i;
const pairMap = {};

for (const net of allCopperNets) {
  if (!mipiKeywordRe.test(net)) continue;
  const mTail = net.match(/^(.*?)(_?)([PN+-])$/i);
  if (mTail) {
    const stem = mTail[1], sep = mTail[2], polRaw = mTail[3].toUpperCase();
    const isPos = polRaw === 'P' || polRaw === '+';
    const mateChar = polRaw === 'P' ? 'N' : (polRaw === 'N' ? 'P' : (polRaw === '+' ? '-' : '+'));
    const actualMateChar = mTail[3] === mTail[3].toLowerCase() ? mateChar.toLowerCase() : mateChar;
    const mate = `${stem}${sep}${actualMateChar}`;
    if (netSet.has(mate)) {
      const baseKey = stem || net.slice(0, -1);
      if (!pairMap[baseKey]) pairMap[baseKey] = { P: null, N: null };
      pairMap[baseKey][isPos ? 'P' : 'N'] = net;
      continue;
    }
  }
  const mMid = net.match(/^(.*?(?:CLK|D))([PN])(\d+)$/i);
  if (mMid) {
    const pre = mMid[1], polRaw = mMid[2].toUpperCase(), idx = mMid[3];
    const mateChar = polRaw === 'P' ? 'N' : 'P';
    const actualMateChar = mMid[2] === mMid[2].toLowerCase() ? mateChar.toLowerCase() : mateChar;
    const mate = `${pre}${actualMateChar}${idx}`;
    if (netSet.has(mate)) {
      const baseKey = `${pre}${idx}`;
      if (!pairMap[baseKey]) pairMap[baseKey] = { P: null, N: null };
      pairMap[baseKey][polRaw === 'P' ? 'P' : 'N'] = net;
    }
  }
}

const mipiNetSet = new Set();
for (const pn of Object.values(pairMap)) {
  if (pn.P && pn.N) {
    mipiNetSet.add(pn.P);
    mipiNetSet.add(pn.N);
  }
}
const mipiNets = [...mipiNetSet].sort();

// 1. MIPI Constant Trace Width (Lines + Arcs across all signal layers) & Co-Layer Audit
const mipiWidthAudit = { pass: true, coLayerPass: true, perNet: {}, violations: [] };
for (const net of mipiNets) {
  const segs = allCopperPrimitives.filter(l => l.net === net);
  const uniqueWidths = [...new Set(segs.map(s => s.w))].sort((a, b) => a - b);
  const byLayer = {};
  for (const s of segs) {
    if (!byLayer[s.ly]) byLayer[s.ly] = new Set();
    byLayer[s.ly].add(s.w);
  }
  const byLayerObj = {};
  for (const [ly, ws] of Object.entries(byLayer)) byLayerObj[`L${ly}`] = [...ws].sort((a, b) => a - b);
  mipiWidthAudit.perNet[net] = {
    uniqueWidths,
    byLayer: byLayerObj,
    segCount: segs.filter(s => !s.isArc).length,
    arcCount: segs.filter(s => s.isArc).length,
  };
  if (uniqueWidths.length !== 1) {
    mipiWidthAudit.pass = false;
    mipiWidthAudit.violations.push(`${net}: width changes along route (${uniqueWidths.join(' / ')} mil)`);
  }
}
for (const [base, pn] of Object.entries(pairMap)) {
  if (pn.P && pn.N) {
    const wP = mipiWidthAudit.perNet[pn.P]?.uniqueWidths || [];
    const wN = mipiWidthAudit.perNet[pn.N]?.uniqueWidths || [];
    if (wP.length === 1 && wN.length === 1 && Math.abs(wP[0] - wN[0]) > 0.05) {
      mipiWidthAudit.pass = false;
      mipiWidthAudit.violations.push(`${base}: P/N width mismatch (${wP[0]} vs ${wN[0]} mil)`);
    }
    const lyP = Object.keys(mipiWidthAudit.perNet[pn.P]?.byLayer || {}).sort().join(',');
    const lyN = Object.keys(mipiWidthAudit.perNet[pn.N]?.byLayer || {}).sort().join(',');
    if (lyP !== lyN) {
      mipiWidthAudit.coLayerPass = false;
      mipiWidthAudit.violations.push(`${base}: P and N do not share identical signal layers (${lyP} vs ${lyN})`);
    }
  }
}

// 2. MIPI Constant Intra-Pair Spacing & Same-Side Obstacle Bypass Audit (Fig 3.56: no via/pad splitting P & N)
const mipiSpacingAudit = {
  pass: true,
  sameSideObstacleBypassPass: true,
  pairs: {},
  splitObstacleViolations: [],
  violations: [],
};
for (const [base, pn] of Object.entries(pairMap)) {
  if (!pn.P || !pn.N) continue;
  const segsP = copperLines.filter(l => l.net === pn.P);
  const segsN = copperLines.filter(l => l.net === pn.N);
  const parallelSpacings = [];
  for (const a of segsP) {
    const la = a.len;
    if (la < 25.0) continue;
    const ux = (a.ex - a.sx) / la, uy = (a.ey - a.sy) / la;
    for (const b of segsN) {
      if (a.ly !== b.ly) continue;
      const lb = b.len;
      if (lb < 25.0) continue;
      const vx = (b.ex - b.sx) / lb, vy = (b.ey - b.sy) / lb;
      if (Math.abs(ux * vx + uy * vy) < 0.995) continue;
      const t1 = (b.sx - a.sx) * ux + (b.sy - a.sy) * uy;
      const t2 = (b.ex - a.sx) * ux + (b.ey - a.sy) * uy;
      const ovStart = Math.max(0, Math.min(t1, t2));
      const ovEnd = Math.min(la, Math.max(t1, t2));
      const ov = ovEnd - ovStart;
      if (ov < 25.0) continue;
      const signedPerp = (b.sx - a.sx) * (-uy) + (b.sy - a.sy) * ux;
      const perpCenter = Math.abs(signedPerp);
      const edgeGap = +(perpCenter - (a.w + b.w) / 2).toFixed(2);
      if (edgeGap >= 0 && edgeGap <= 60.0) {
        if (edgeGap <= 50.0) parallelSpacings.push(edgeGap);
        // Check if any foreign via or same-layer pad sits strictly inside the channel between P and N
        const dirSign = signedPerp >= 0 ? 1 : -1;
        const nx = -uy * dirSign, ny = ux * dirSign;
        for (const v of vias) {
          if (v.net === pn.P || v.net === pn.N) continue;
          const tProj = (v.x - a.sx) * ux + (v.y - a.sy) * uy;
          const nProj = (v.x - a.sx) * nx + (v.y - a.sy) * ny;
          if (tProj >= ovStart + 2.0 && tProj <= ovEnd - 2.0 && nProj > 1.0 && nProj < perpCenter - 1.0) {
            mipiSpacingAudit.sameSideObstacleBypassPass = false;
            const msg = `${base} on L${a.ly}: via (${v.net || 'no-net'} @ ${v.x.toFixed(1)},${v.y.toFixed(1)}) splits P/N coupled channel`;
            if (!mipiSpacingAudit.splitObstacleViolations.includes(msg)) mipiSpacingAudit.splitObstacleViolations.push(msg);
          }
        }
        for (const pd of padRecords) {
          if (pd.net === pn.P || pd.net === pn.N) continue;
          if (pd.ly !== a.ly && pd.ly !== 12) continue;
          const tProj = (pd.x - a.sx) * ux + (pd.y - a.sy) * uy;
          const nProj = (pd.x - a.sx) * nx + (pd.y - a.sy) * ny;
          if (tProj >= ovStart + 2.0 && tProj <= ovEnd - 2.0 && nProj > 1.0 && nProj < perpCenter - 1.0) {
            mipiSpacingAudit.sameSideObstacleBypassPass = false;
            const msg = `${base} on L${a.ly}: pad (${pd.comp || ''}:${pd.padNum || pd.net} @ ${pd.x.toFixed(1)},${pd.y.toFixed(1)}) splits P/N coupled channel`;
            if (!mipiSpacingAudit.splitObstacleViolations.includes(msg)) mipiSpacingAudit.splitObstacleViolations.push(msg);
          }
        }
      }
    }
  }
  const uniqS = [...new Set(parallelSpacings)].sort((a, b) => a - b);
  const minS = uniqS.length ? uniqS[0] : null;
  const maxS = uniqS.length ? uniqS[uniqS.length - 1] : null;
  const deltaS = (minS !== null && maxS !== null) ? +(maxS - minS).toFixed(2) : null;
  mipiSpacingAudit.pairs[base] = { uniqueTrunkSpacings_mil: uniqS, minS_mil: minS, maxS_mil: maxS, deltaS_mil: deltaS };
  if (deltaS !== null && deltaS > 2.0) {
    mipiSpacingAudit.pass = false;
    mipiSpacingAudit.violations.push(`${base}: intra-pair trunk spacing varies by ${deltaS} mil (${minS}..${maxS} mil)`);
  }
}

// 3. MIPI Paired Vias, Max <= 4 Vias/Net, GND Stitching Via Distance (<= 30 mil RK3566), & 4. Exact Length (Lines + Arcs) / Skew
const gndVias = vias.filter(v => v.net === 'GND');
const gndPoints = [
  ...gndVias.map(v => ({ x: v.x, y: v.y, kind: 'via' })),
  ...padRecords.filter(p => p.net === 'GND').map(p => ({ x: p.x, y: p.y, kind: 'pad' })),
];

const mipiPairedViaAudit = {
  pass: true,
  maxViasPerNetLe4Pass: true,
  gndStitchLe30milAdvisory: true,
  pairs: {},
  signalViaToNearestGndVia: [],
  violations: [],
};
const mipiLengthAudit = {
  pairs: {},
  interPairMaxSkew_mil: 0,
  interPairLe36milPass: true,
  maxTotalLen_mil: 0,
  totalLenLt6000milPass: true,
};

const pairMeanLens = [];
for (const [base, pn] of Object.entries(pairMap)) {
  if (!pn.P || !pn.N) continue;
  const vP = vias.filter(v => v.net === pn.P);
  const vN = vias.filter(v => v.net === pn.N);
  const sigP = [...new Set(vP.map(v => `${v.hd}/${v.d}`))].sort();
  const sigN = [...new Set(vN.map(v => `${v.hd}/${v.d}`))].sort();
  mipiPairedViaAudit.pairs[base] = {
    netP: pn.P, countP: vP.length, sizesP: sigP,
    netN: pn.N, countN: vN.length, sizesN: sigN,
  };
  if (vP.length !== vN.length) {
    mipiPairedViaAudit.pass = false;
    mipiPairedViaAudit.violations.push(`${base}: unequal via counts (P=${vP.length}, N=${vN.length})`);
  } else if (JSON.stringify(sigP) !== JSON.stringify(sigN)) {
    mipiPairedViaAudit.pass = false;
    mipiPairedViaAudit.violations.push(`${base}: P/N via drill/pad sizes differ (${sigP.join(',')} vs ${sigN.join(',')})`);
  }
  if (vP.length > 4 || vN.length > 4) {
    mipiPairedViaAudit.maxViasPerNetLe4Pass = false;
    mipiPairedViaAudit.violations.push(`${base}: exceeds RK3566 max 4 vias per trace (P=${vP.length}, N=${vN.length})`);
  }

  for (const sv of [...vP, ...vN]) {
    let minGndViaDist = Infinity;
    for (const gv of gndVias) {
      const d = Math.hypot(sv.x - gv.x, sv.y - gv.y);
      if (d < minGndViaDist) minGndViaDist = d;
    }
    let minAnyGndDist = minGndViaDist;
    for (const gp of gndPoints) {
      const d = Math.hypot(sv.x - gp.x, sv.y - gp.y);
      if (d < minAnyGndDist) minAnyGndDist = d;
    }
    const viaDistRounded = Number.isFinite(minGndViaDist) ? +minGndViaDist.toFixed(1) : null;
    if (viaDistRounded === null || viaDistRounded > 30.0) {
      mipiPairedViaAudit.gndStitchLe30milAdvisory = false;
    }
    mipiPairedViaAudit.signalViaToNearestGndVia.push({
      net: sv.net, x: +sv.x.toFixed(1), y: +sv.y.toFixed(1),
      nearestGndViaCenter_mil: viaDistRounded,
      nearestGndViaOrPad_mil: Number.isFinite(minAnyGndDist) ? +minAnyGndDist.toFixed(1) : null,
    });
  }

  const lenOf = net => +allCopperPrimitives.filter(l => l.net === net).reduce((acc, s) => acc + s.len, 0).toFixed(2);
  const arcLenOf = net => +copperArcs.filter(a => a.net === net).reduce((acc, a) => acc + a.len, 0).toFixed(2);
  const lP = lenOf(pn.P), lN = lenOf(pn.N);
  const meanLen = +((lP + lN) / 2).toFixed(2);
  pairMeanLens.push(meanLen);
  if (Math.max(lP, lN) > mipiLengthAudit.maxTotalLen_mil) {
    mipiLengthAudit.maxTotalLen_mil = Math.max(lP, lN);
  }
  mipiLengthAudit.pairs[base] = {
    lenP_mil: lP, lenN_mil: lN,
    arcLenP_mil: arcLenOf(pn.P), arcLenN_mil: arcLenOf(pn.N),
    meanLen_mil: meanLen,
    intraPairSkew_mil: +Math.abs(lP - lN).toFixed(2),
    rk3566IntraLe12milPass: Math.abs(lP - lN) <= 12.0,
  };
}
if (pairMeanLens.length >= 2) {
  mipiLengthAudit.interPairMaxSkew_mil = +(Math.max(...pairMeanLens) - Math.min(...pairMeanLens)).toFixed(2);
  mipiLengthAudit.interPairLe36milPass = mipiLengthAudit.interPairMaxSkew_mil <= 36.0;
}
mipiLengthAudit.totalLenLt6000milPass = mipiLengthAudit.maxTotalLen_mil < 6000.0;

// 5. Board-wide right-angle (90°) AND acute-angle (< 90°) corner check across ALL signal copper layers
const cornerAngleAudit = { pass: true, rightOrAcuteCount: 0, samples: [] };
const ptKey = (ly, net, x, y) => `${ly}|${net}|${Math.round(x * 10)}|${Math.round(y * 10)}`;
const adj = new Map();
for (const s of copperLines) {
  if (s.len < 3.0) continue;
  const k1 = ptKey(s.ly, s.net, s.sx, s.sy);
  const k2 = ptKey(s.ly, s.net, s.ex, s.ey);
  if (!adj.has(k1)) adj.set(k1, []);
  if (!adj.has(k2)) adj.set(k2, []);
  adj.get(k1).push({ dx: (s.ex - s.sx) / s.len, dy: (s.ey - s.sy) / s.len, x: s.sx, y: s.sy, net: s.net, ly: s.ly });
  adj.get(k2).push({ dx: (s.sx - s.ex) / s.len, dy: (s.sy - s.ey) / s.len, x: s.ex, y: s.ey, net: s.net, ly: s.ly });
}
for (const segsAtNode of adj.values()) {
  if (segsAtNode.length !== 2) continue;
  const a = segsAtNode[0], b = segsAtNode[1];
  const dot = Math.max(-1, Math.min(1, a.dx * b.dx + a.dy * b.dy));
  if (dot > -0.12) {
    cornerAngleAudit.pass = false;
    cornerAngleAudit.rightOrAcuteCount++;
    if (cornerAngleAudit.samples.length < 20) {
      const deg = +(Math.acos(dot) * 180 / Math.PI).toFixed(1);
      cornerAngleAudit.samples.push({ net: a.net, ly: a.ly, x: +a.x.toFixed(1), y: +a.y.toFixed(1), interiorAngle_deg: deg });
    }
  }
}

// 6. MIPI Clearance (Power/Inductor, 3W Signal/Inter-Pair, 6W CLK), Cross-Layer Crossings & Dense Via-Slot Blocking
function ptSegDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  if (l2 < 1e-9) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function segsIntersect(a, b) {
  const ccw = (p1, p2, p3) => (p3.y - p1.y) * (p2.x - p1.x) - (p2.y - p1.y) * (p3.x - p1.x);
  const a1 = { x: a.sx, y: a.sy }, a2 = { x: a.ex, y: a.ey };
  const b1 = { x: b.sx, y: b.sy }, b2 = { x: b.ex, y: b.ey };
  const d1 = ccw(a1, a2, b1), d2 = ccw(a1, a2, b2);
  const d3 = ccw(b1, b2, a1), d4 = ccw(b1, b2, a2);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
function segSegDist(a, b) {
  if (segsIntersect(a, b)) return 0;
  return Math.min(
    ptSegDist(a.sx, a.sy, b.sx, b.sy, b.ex, b.ey),
    ptSegDist(a.ex, a.ey, b.sx, b.sy, b.ex, b.ey),
    ptSegDist(b.sx, b.sy, a.sx, a.sy, a.ex, a.ey),
    ptSegDist(b.ex, b.ey, a.sx, a.sy, a.ex, a.ey)
  );
}

const mipiSegs = allCopperPrimitives.filter(l => mipiNetSet.has(l.net));
const mipiW = mipiSegs.length ? mipiSegs[0].w : 8.0;
const netToPairBase = {};
for (const [base, pn] of Object.entries(pairMap)) {
  if (pn.P) netToPairBase[pn.P] = base;
  if (pn.N) netToPairBase[pn.N] = base;
}

const powerRe = /(VCC|VDD|VLED|LED_K|5V|3V3|SW|BST|LX)/i;
const powerSegs = allCopperPrimitives.filter(l => l.net && l.net !== 'GND' && !mipiNetSet.has(l.net) && (powerRe.test(l.net) || inductorNets.has(l.net)));
const otherSigSegs = allCopperPrimitives.filter(l => l.net && l.net !== 'GND' && !mipiNetSet.has(l.net) && !powerRe.test(l.net) && !inductorNets.has(l.net));

let minSameLayerPowerClr = Infinity;
let minSameLayerPair = null;
const crossLayerUnderMipi = [];
for (const ms of mipiSegs) {
  for (const ps of powerSegs) {
    if (ms.ly === ps.ly) {
      const clr = segSegDist(ms, ps) - (ms.w + ps.w) / 2;
      if (clr < minSameLayerPowerClr) {
        minSameLayerPowerClr = clr;
        minSameLayerPair = { mipi: ms.net, power: ps.net, ly: ms.ly, clearance_mil: +clr.toFixed(2) };
      }
    } else if (segsIntersect(ms, ps)) {
      const tag = `L${ms.ly}:${ms.net} crossed under by L${ps.ly}:${ps.net}`;
      if (!crossLayerUnderMipi.includes(tag)) crossLayerUnderMipi.push(tag);
    }
  }
}

let minInterPairOrSigClr = Infinity;
let minInterPairOrSigDetail = null;
let minClkOtherClr = Infinity;
let minClkOtherDetail = null;
const trunkMipiSegs = mipiSegs.filter(s => s.len >= 25.0);
for (const ms of trunkMipiSegs) {
  const baseA = netToPairBase[ms.net];
  const isClk = /CLK/i.test(baseA);
  for (const os of [...trunkMipiSegs, ...otherSigSegs]) {
    if (ms.ly !== os.ly) continue;
    if (ms.net === os.net || netToPairBase[os.net] === baseA) continue;
    const clr = segSegDist(ms, os) - (ms.w + os.w) / 2;
    if (clr < minInterPairOrSigClr) {
      minInterPairOrSigClr = clr;
      minInterPairOrSigDetail = { mipi: ms.net, other: os.net, ly: ms.ly, clearance_mil: +clr.toFixed(2), ratioW: +(clr / mipiW).toFixed(2) };
    }
    if (isClk && clr < minClkOtherClr) {
      minClkOtherClr = clr;
      minClkOtherDetail = { clk: ms.net, other: os.net, ly: ms.ly, clearance_mil: +clr.toFixed(2), ratioW: +(clr / mipiW).toFixed(2) };
    }
  }
}

let minInductorPadCenterDist = Infinity;
let nearestInductorPad = null;
for (const ms of mipiSegs) {
  for (const ip of inductorPads) {
    const d = ptSegDist(ip.x, ip.y, ms.sx, ms.sy, ms.ex, ms.ey);
    if (d < minInductorPadCenterDist) {
      minInductorPadCenterDist = d;
      nearestInductorPad = { comp: ip.comp, pad: ip.pad, net: ip.net, mipi: ms.net, centerDist_mil: +d.toFixed(2) };
    }
  }
}

// Reference-plane continuous dense via-slot check (>= 3 non-GND vias spaced < 40 mil cutting under MIPI trunk)
const nonGndVias = vias.filter(v => v.net !== 'GND');
const viaSlotViolations = [];
for (const [base, pn] of Object.entries(pairMap)) {
  if (!pn.P || !pn.N) continue;
  const pairTrunks = trunkMipiSegs.filter(s => s.net === pn.P || s.net === pn.N);
  const nearVias = [];
  for (const v of nonGndVias) {
    let isOwnEndpointVia = false;
    let withinFootprint = false;
    for (const seg of pairTrunks) {
      if ((v.net === pn.P || v.net === pn.N) &&
          (Math.hypot(v.x - seg.sx, v.y - seg.sy) < 18.0 || Math.hypot(v.x - seg.ex, v.y - seg.ey) < 18.0)) {
        isOwnEndpointVia = true;
      }
      if (ptSegDist(v.x, v.y, seg.sx, seg.sy, seg.ex, seg.ey) <= 35.0) {
        withinFootprint = true;
      }
    }
    if (withinFootprint && !isOwnEndpointVia) nearVias.push(v);
  }
  const visited = new Array(nearVias.length).fill(false);
  for (let i = 0; i < nearVias.length; i++) {
    if (visited[i]) continue;
    const cluster = [];
    const queue = [i];
    visited[i] = true;
    while (queue.length) {
      const cur = queue.shift();
      cluster.push(nearVias[cur]);
      for (let j = 0; j < nearVias.length; j++) {
        if (!visited[j] && Math.hypot(nearVias[cur].x - nearVias[j].x, nearVias[cur].y - nearVias[j].y) < 40.0) {
          visited[j] = true;
          queue.push(j);
        }
      }
    }
    if (cluster.length >= 3) {
      viaSlotViolations.push({
        pair: base,
        viaCount: cluster.length,
        vias: cluster.map(v => ({ net: v.net, x: +v.x.toFixed(1), y: +v.y.toFixed(1) })),
      });
    }
  }
}

const mipiNoiseAudit = {
  sameLayerPowerPass_ge20mil: minSameLayerPowerClr >= 20.0,
  minSameLayerPowerClearance: minSameLayerPair,
  interPairOrSignalPass_ge3W: minInterPairOrSigClr >= 3.0 * mipiW,
  minInterPairOrSignalClearance: minInterPairOrSigDetail,
  clkClearanceAdvisory_ge6W: minClkOtherClr >= 6.0 * mipiW,
  minClkClearance: minClkOtherDetail,
  nearestInductorOrDiodePad: nearestInductorPad,
  crossLayerReferencePlaneCrossings: crossLayerUnderMipi,
  noViaSlotBlockingRefPass: viaSlotViolations.length === 0,
  viaSlotViolations,
};

// 7. Complete Silkscreen Audit (PrimitiveString + visible PrimitiveAttribute designators)
const silkByLayer = { L3: new Set(), L4: new Set() };
const silkItems = [];
for (const s of (allStrings || [])) {
  const ly = s.getState_Layer?.();
  if (ly === 3 || ly === 4) {
    const text = (s.getState_Text?.() || '').trim();
    if (!text) continue;
    const rot = ((Math.round(s.getState_Rotation?.() || 0) % 360) + 360) % 360;
    silkByLayer[`L${ly}`].add(rot);
    silkItems.push({
      kind: 'string',
      ly,
      text,
      rot,
      x: s.getState_X?.() ?? 0,
      y: s.getState_Y?.() ?? 0,
    });
  }
}
for (const a of (allAttrs || [])) {
  const ly = a.getState_Layer?.();
  if (ly === 3 || ly === 4) {
    const valVis = a.getState_ValueVisible ? a.getState_ValueVisible() : true;
    const keyVis = a.getState_KeyVisible ? a.getState_KeyVisible() : false;
    if (!valVis && !keyVis) continue;
    const val = (a.getState_Value?.() || '').trim();
    const key = (a.getState_Key?.() || '').trim();
    const text = [keyVis ? key : '', valVis ? val : ''].filter(Boolean).join(':').trim();
    if (!text) continue;
    const rot = ((Math.round(a.getState_Rotation?.() || 0) % 360) + 360) % 360;
    silkByLayer[`L${ly}`].add(rot);
    silkItems.push({
      kind: 'attribute',
      ly,
      text,
      rot,
      x: a.getState_X?.() ?? 0,
      y: a.getState_Y?.() ?? 0,
    });
  }
}

// 7a. Silkscreen pad & via overlap check
const silkPadViaOverlaps = [];
for (const item of silkItems) {
  const targetCopperLy = item.ly === 3 ? 1 : 2;
  for (const pd of padRecords) {
    if (pd.ly !== targetCopperLy && pd.ly !== 12) continue;
    if (Math.abs(item.x - pd.x) <= pd.w / 2 + 1.5 && Math.abs(item.y - pd.y) <= pd.h / 2 + 1.5) {
      silkPadViaOverlaps.push({
        silkKind: item.kind, text: item.text, ly: item.ly,
        hit: 'pad', comp: pd.comp, padNum: pd.padNum, x: +item.x.toFixed(1), y: +item.y.toFixed(1),
      });
      break;
    }
  }
  for (const v of vias) {
    if (Math.hypot(item.x - v.x, item.y - v.y) <= v.d / 2 + 1.5) {
      silkPadViaOverlaps.push({
        silkKind: item.kind, text: item.text, ly: item.ly,
        hit: 'via', net: v.net, x: +item.x.toFixed(1), y: +item.y.toFixed(1),
      });
      break;
    }
  }
}

// 7b. Connector Pin-1 & Last-Pin silkscreen mark check
const connectorPinMarkAudit = { pass: true, connectors: [], missing: [] };
for (const cp of connectorPinSets) {
  const targetSilkLy = cp.compLayer === 2 ? 4 : 3;
  const sideSilk = silkItems.filter(s => s.ly === targetSilkLy);
  const firstRe = new RegExp(`(^|\\D)${cp.firstPinNum}(\\D|$)`);
  const lastRe = new RegExp(`(^|\\D)${cp.lastPinNum}(\\D|$)`);
  const hasFirst = sideSilk.some(s =>
    s.text.length <= 8 &&
    (firstRe.test(s.text) || /^(P1|PIN\s*1|#1|\*|▲|▼)$/i.test(s.text)) &&
    cp.firstPins.some(fp => Math.hypot(s.x - fp.x, s.y - fp.y) <= 180.0)
  );
  const hasLast = sideSilk.some(s =>
    s.text.length <= 8 &&
    lastRe.test(s.text) &&
    cp.lastPins.some(lp => Math.hypot(s.x - lp.x, s.y - lp.y) <= 180.0)
  );
  connectorPinMarkAudit.connectors.push({
    designator: cp.designator,
    pinRange: `${cp.firstPinNum}..${cp.lastPinNum}`,
    hasFirstPinMark: hasFirst,
    hasLastPinMark: hasLast,
  });
  if (!hasFirst) {
    connectorPinMarkAudit.pass = false;
    connectorPinMarkAudit.missing.push(`${cp.designator}: missing Pin-${cp.firstPinNum} silkscreen mark`);
  }
  if (!hasLast) {
    connectorPinMarkAudit.pass = false;
    connectorPinMarkAudit.missing.push(`${cp.designator}: missing Pin-${cp.lastPinNum} silkscreen mark`);
  }
}

// 7c. 6-Field Display Specification Silkscreen Block Check
const combinedSilkText = silkItems.map(s => s.text).join(' \n ');
const specChecks = {
  screenSize: /(\d+(\.\d+)?\s*(inch|in\b|"|寸|英寸)|屏幕尺寸|SIZE\s*[:=])/i.test(combinedSilkText),
  driverIc: /(驱动\s*IC|DRIVER\s*[:=]|IC\s*[:=]|(ST|ILI|NV|GC|JD|HX|NT|OTM|RM|SSD|ICN|EK|FL)\d{3,5})/i.test(combinedSilkText),
  resolution: /(\b\d{3,4}\s*[xX×*]\s*\d{3,4}\b|分辨率|RES\s*[:=])/i.test(combinedSilkText),
  pinToPin: /(\d+\s*P(IN)?\s*(->|→|TO|转|-|\/)\s*\d+\s*P(IN)?)/i.test(combinedSilkText),
  externalSignal: /(外接信号|EXT[_\s-]*SIG|SIGNAL\s*[:=]|NO\s+EXT\s+SIG|无需外接信号|需外接信号)/i.test(combinedSilkText),
  externalPower: /(外接供电|外接电源|EXT[_\s-]*(PWR|POWER|VCC)|PWR\s*[:=]|无需外接供电|\b\d+(\.\d+)?\s*V\b.*(PWR|供电|EXT|IN)|(PWR|供电|EXT)\s*[:=]?\s*\d+(\.\d+)?\s*V\b)/i.test(combinedSilkText),
};
const presentSpecFields = Object.entries(specChecks).filter(([, ok]) => ok).map(([k]) => k);
const missingSpecFields = Object.entries(specChecks).filter(([, ok]) => !ok).map(([k]) => k);
const displaySpecBlockAudit = {
  all6Present: missingSpecFields.length === 0,
  presentFields: presentSpecFields,
  missingFields: missingSpecFields,
};

const l3Rots = [...silkByLayer.L3].sort((a, b) => a - b);
const l4Rots = [...silkByLayer.L4].sort((a, b) => a - b);
const silkscreenAudit = {
  topOrientations_deg: l3Rots,
  bottomOrientations_deg: l4Rots,
  unifiedOrientationPass: l3Rots.length <= 1 && l4Rots.length <= 1,
  noPadOrViaOverlapPass: silkPadViaOverlaps.length === 0,
  padOrViaOverlaps: silkPadViaOverlaps.slice(0, 25),
  connectorPinMarksPass: connectorPinMarkAudit.pass,
  connectorPinMarkAudit,
  displaySpecBlockAudit,
  stringCount: silkItems.filter(i => i.kind === 'string').length,
  attributeCount: silkItems.filter(i => i.kind === 'attribute').length,
  sampleTexts: silkItems.slice(0, 30).map(t => `${t.kind === 'attribute' ? '@' : ''}${t.text}(${t.rot}°)`),
};

// 8. Connectivity, DRC & Board Outline Snapshot
const rats = await eda.pcb_Document.getRatlines();
const drcPass = await eda.pcb_Drc.check(false, false, false);
const outlines = (allPolys || [])
  .filter(p => p.getState_Layer() === 11)
  .map(p => ({ id: p.getState_PrimitiveId(), src: p.getState_Polygon?.()?.getSource?.() }));

return {
  summary: {
    mipiWidthUniform: mipiWidthAudit.pass,
    mipiCoLayerPass: mipiWidthAudit.coLayerPass,
    mipiSpacingUniform: mipiSpacingAudit.pass,
    mipiSameSideObstacleBypass: mipiSpacingAudit.sameSideObstacleBypassPass,
    mipiViasPaired: mipiPairedViaAudit.pass,
    mipiMaxViasLe4: mipiPairedViaAudit.maxViasPerNetLe4Pass,
    mipiGndViaLe30milAdvisory: mipiPairedViaAudit.gndStitchLe30milAdvisory,
    mipiInterPairLe36milAdvisory: mipiLengthAudit.interPairLe36milPass,
    mipiTotalLenLt6inch: mipiLengthAudit.totalLenLt6000milPass,
    noRightOrAcuteAnglesAllTracks: cornerAngleAudit.pass,
    mipiPowerSameLayerGe20mil: mipiNoiseAudit.sameLayerPowerPass_ge20mil,
    mipiSignalInterPairGe3W: mipiNoiseAudit.interPairOrSignalPass_ge3W,
    mipiClkGe6WAdvisory: mipiNoiseAudit.clkClearanceAdvisory_ge6W,
    mipiNoViaSlotBlockingRef: mipiNoiseAudit.noViaSlotBlockingRefPass,
    referencePlaneCrossingsCount: crossLayerUnderMipi.length,
    silkscreenUnifiedOrientation: silkscreenAudit.unifiedOrientationPass,
    silkscreenNoPadOrViaOverlap: silkscreenAudit.noPadOrViaOverlapPass,
    silkscreenConnectorPinMarks: silkscreenAudit.connectorPinMarksPass,
    silkscreenDisplaySpecComplete: displaySpecBlockAudit.all6Present,
    ratlinesZero: (rats?.total ?? -1) === 0,
    drcPass: drcPass === true,
  },
  mipiWidthAudit,
  mipiSpacingAudit,
  mipiPairedViaAudit,
  mipiLengthAudit,
  cornerAngleAudit,
  mipiNoiseAudit,
  silkscreenAudit,
  connectivityAndDrc: { ratTotal: rats?.total ?? null, drcPass },
  mechanicalSnapshot: { outlines, lockedConnectors },
};
