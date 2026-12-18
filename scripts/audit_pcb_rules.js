/**
 * EasyEDA Pro V4 Live PCB Full-Rule Audit Script (Bridge-ready)
 * -------------------------------------------------------------
 * Execute inside EasyEDA Pro V4 Bridge (`async function(eda) { ... }`) after the
 * final edit (or in `audit` mode) to objectively verify ALL skill rules from live
 * PCB geometry — preventing partial execution or skipped checks.
 *
 * Checks performed:
 *  1. MIPI constant trace width (forbids width changes across segments/vias/layers)
 *  2. MIPI constant intra-pair spacing & P/N co-layer verification
 *  3. MIPI strictly paired vias, max <= 4 vias/net, & signal-via-to-GND-via distance (<= 30 mil RK3566 target)
 *  4. MIPI copper length (< 6000 mil / 6 inch), intra-pair skew & inter-pair skew (<= 36 mil RK3566 budget)
 *  5. Board-wide right-angle (90°) & acute-angle (< 90°) corner scan across ALL copper tracks
 *  6. MIPI clearance to inductor (L1), diode (D1), SW & power/backlight traces +
 *     3W inter-pair/signal clearance, 6W CLK advisory clearance & cross-layer crossings
 *  7. Silkscreen orientation consistency (flags mixed 90/270 or conflicting angles)
 *  8. Ratlines, DRC status, and current mechanical snapshot (outline + connectors)
 */

const allLines = await eda.pcb_PrimitiveLine.getAll();
const allVias = await eda.pcb_PrimitiveVia.getAll();
const allComps = await eda.pcb_PrimitiveComponent.getAll();
const allPolys = await eda.pcb_PrimitivePolyline.getAll();
let allStrings = [];
try { allStrings = await eda.pcb_PrimitiveString.getAll(); } catch {}
let allPads = [];
try { allPads = await eda.pcb_PrimitivePad.getAll(); } catch {}

const copperLines = allLines
  .filter(l => l.getState_Layer() === 1 || l.getState_Layer() === 2)
  .map(l => ({
    id: l.getState_PrimitiveId(),
    net: l.getState_Net() || '',
    ly: l.getState_Layer(),
    sx: l.getState_StartX(),
    sy: l.getState_StartY(),
    ex: l.getState_EndX(),
    ey: l.getState_EndY(),
    w: +(l.getState_LineWidth()).toFixed(2),
  }));

const vias = allVias.map(v => ({
  id: v.getState_PrimitiveId(),
  net: v.getState_Net() || '',
  x: v.getState_X(),
  y: v.getState_Y(),
  hd: +(v.getState_HoleDiameter()).toFixed(2),
  d: +(v.getState_Diameter()).toFixed(2),
}));

// Robustly pair MIPI differential nets (requires BOTH P & N or + & - counterparts so single-ended
// nets like MIPI_RSTN / MIPI_EN / MIPI_PEN are never misclassified as differential!)
const allCopperNets = [...new Set(copperLines.map(l => l.net).filter(Boolean))].sort();
const netSet = new Set(allCopperNets);
const mipiKeywordRe = /(MIPI|DSI|^(CLK|D[0-3])([PN+-]|_[PN])$)/i;
const pairMap = {};

for (const net of allCopperNets) {
  if (!mipiKeywordRe.test(net)) continue;
  // Pattern A: trailing P/N or +/- (with optional underscore), e.g. MIPI_CLKP / MIPI_CLKN, DSI_D0_P / DSI_D0_N, MIPI_D0+ / MIPI_D0-
  const mTail = net.match(/^(.*?)(_?)([PN+-])$/i);
  if (mTail) {
    const stem = mTail[1], sep = mTail[2], polRaw = mTail[3].toUpperCase();
    const isPos = polRaw === 'P' || polRaw === '+';
    const mateChar = polRaw === 'P' ? 'N' : (polRaw === 'N' ? 'P' : (polRaw === '+' ? '-' : '+'));
    // Match exact case of suffix char in mate if lowercase was used
    const actualMateChar = mTail[3] === mTail[3].toLowerCase() ? mateChar.toLowerCase() : mateChar;
    const mate = `${stem}${sep}${actualMateChar}`;
    if (netSet.has(mate)) {
      const baseKey = stem || net.slice(0, -1);
      if (!pairMap[baseKey]) pairMap[baseKey] = { P: null, N: null };
      pairMap[baseKey][isPos ? 'P' : 'N'] = net;
      continue;
    }
  }
  // Pattern B: DP0/DN0 or CLKP0/CLKN0 style, e.g. MIPI_DP0 / MIPI_DN0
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

// 1. MIPI Constant Trace Width & Co-Layer Audit
const mipiWidthAudit = { pass: true, coLayerPass: true, perNet: {}, violations: [] };
for (const net of mipiNets) {
  const segs = copperLines.filter(l => l.net === net);
  const uniqueWidths = [...new Set(segs.map(s => s.w))].sort((a, b) => a - b);
  const byLayer = {};
  for (const s of segs) {
    if (!byLayer[s.ly]) byLayer[s.ly] = new Set();
    byLayer[s.ly].add(s.w);
  }
  const byLayerObj = {};
  for (const [ly, ws] of Object.entries(byLayer)) byLayerObj[`L${ly}`] = [...ws].sort((a, b) => a - b);
  mipiWidthAudit.perNet[net] = { uniqueWidths, byLayer: byLayerObj, segCount: segs.length };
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

// 2. MIPI Constant Intra-Pair Spacing Audit (parallel coupled trunk segments >= 25 mil)
const mipiSpacingAudit = { pass: true, pairs: {}, violations: [] };
for (const [base, pn] of Object.entries(pairMap)) {
  if (!pn.P || !pn.N) continue;
  const segsP = copperLines.filter(l => l.net === pn.P);
  const segsN = copperLines.filter(l => l.net === pn.N);
  const parallelSpacings = [];
  for (const a of segsP) {
    const la = Math.hypot(a.ex - a.sx, a.ey - a.sy);
    if (la < 25.0) continue;
    const ux = (a.ex - a.sx) / la, uy = (a.ey - a.sy) / la;
    for (const b of segsN) {
      if (a.ly !== b.ly) continue;
      const lb = Math.hypot(b.ex - b.sx, b.ey - b.sy);
      if (lb < 25.0) continue;
      const vx = (b.ex - b.sx) / lb, vy = (b.ey - b.sy) / lb;
      if (Math.abs(ux * vx + uy * vy) < 0.995) continue;
      const t1 = (b.sx - a.sx) * ux + (b.sy - a.sy) * uy;
      const t2 = (b.ex - a.sx) * ux + (b.ey - a.sy) * uy;
      const ov = Math.min(la, Math.max(t1, t2)) - Math.max(0, Math.min(t1, t2));
      if (ov < 25.0) continue;
      const perpCenter = Math.abs((b.sx - a.sx) * (-uy) + (b.sy - a.sy) * ux);
      const edgeGap = +(perpCenter - (a.w + b.w) / 2).toFixed(2);
      if (edgeGap >= 0 && edgeGap <= 50.0) parallelSpacings.push(edgeGap);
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

// 3. MIPI Paired Vias, Max <= 4 Vias/Net, GND Stitching Via Distance (<= 30 mil RK3566), & 4. Length / Skew
const gndVias = vias.filter(v => v.net === 'GND');
const gndPoints = [
  ...gndVias.map(v => ({ x: v.x, y: v.y, kind: 'via' })),
  ...allPads.filter(p => (p.getState_Net?.() || '') === 'GND').map(p => ({ x: p.getState_X(), y: p.getState_Y(), kind: 'pad' })),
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

  const lenOf = net => +copperLines.filter(l => l.net === net).reduce((acc, s) => acc + Math.hypot(s.ex - s.sx, s.ey - s.sy), 0).toFixed(2);
  const lP = lenOf(pn.P), lN = lenOf(pn.N);
  const meanLen = +((lP + lN) / 2).toFixed(2);
  pairMeanLens.push(meanLen);
  if (Math.max(lP, lN) > mipiLengthAudit.maxTotalLen_mil) {
    mipiLengthAudit.maxTotalLen_mil = Math.max(lP, lN);
  }
  mipiLengthAudit.pairs[base] = {
    lenP_mil: lP, lenN_mil: lN, meanLen_mil: meanLen,
    intraPairSkew_mil: +Math.abs(lP - lN).toFixed(2),
    rk3566IntraLe12milPass: Math.abs(lP - lN) <= 12.0,
  };
}
if (pairMeanLens.length >= 2) {
  mipiLengthAudit.interPairMaxSkew_mil = +(Math.max(...pairMeanLens) - Math.min(...pairMeanLens)).toFixed(2);
  mipiLengthAudit.interPairLe36milPass = mipiLengthAudit.interPairMaxSkew_mil <= 36.0;
}
mipiLengthAudit.totalLenLt6000milPass = mipiLengthAudit.maxTotalLen_mil < 6000.0;

// 5. Board-wide right-angle (90°) AND acute-angle (< 90°) corner check across ALL copper tracks
// Both unit vectors point AWAY from the shared node: interior angle theta has cos(theta) = dot.
// theta = 180° (straight) => dot = -1.0; theta = 135° (45° chamfer) => dot = -0.707;
// theta <= ~97° (right angle 90° => dot = 0, acute angle < 90° => dot > 0) => dot > -0.12!
const cornerAngleAudit = { pass: true, rightOrAcuteCount: 0, samples: [] };
const ptKey = (ly, net, x, y) => `${ly}|${net}|${Math.round(x * 10)}|${Math.round(y * 10)}`;
const adj = new Map();
for (const s of copperLines) {
  const len = Math.hypot(s.ex - s.sx, s.ey - s.sy);
  if (len < 3.0) continue;
  const k1 = ptKey(s.ly, s.net, s.sx, s.sy);
  const k2 = ptKey(s.ly, s.net, s.ex, s.ey);
  if (!adj.has(k1)) adj.set(k1, []);
  if (!adj.has(k2)) adj.set(k2, []);
  adj.get(k1).push({ dx: (s.ex - s.sx) / len, dy: (s.ey - s.sy) / len, x: s.sx, y: s.sy, net: s.net, ly: s.ly });
  adj.get(k2).push({ dx: (s.sx - s.ex) / len, dy: (s.sy - s.ey) / len, x: s.ex, y: s.ey, net: s.net, ly: s.ly });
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

// 6. MIPI Clearance (Power/Inductor, 3W Signal/Inter-Pair, 6W CLK) & Cross-Layer Reference Crossings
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

const mipiSegs = copperLines.filter(l => mipiNetSet.has(l.net));
const mipiW = mipiSegs.length ? mipiSegs[0].w : 8.0;
const netToPairBase = {};
for (const [base, pn] of Object.entries(pairMap)) {
  if (pn.P) netToPairBase[pn.P] = base;
  if (pn.N) netToPairBase[pn.N] = base;
}

const powerRe = /(VCC|VDD|VLED|LED_K|5V|3V3|SW|BST|LX)/i;
const inductorNets = new Set();
const inductorPads = [];
const lockedConnectors = [];
for (const c of allComps) {
  const des = c.getState_Designator() || '';
  if (/^(U1|U2|J\d+)$/i.test(des)) {
    lockedConnectors.push({
      d: des, id: c.getState_PrimitiveId(),
      x: +(c.getState_X()).toFixed(2), y: +(c.getState_Y()).toFixed(2),
      rot: +(c.getState_Rotation()).toFixed(2), ly: c.getState_Layer()
    });
  }
  if (/^(L\d+|D\d+)$/i.test(des)) {
    try {
      const ps = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId());
      for (const p of (ps || [])) {
        const n = p.getState_Net?.() || '';
        if (n && n !== 'GND') inductorNets.add(n);
        inductorPads.push({ comp: des, pad: p.getState_PadNumber?.(), net: n, x: p.getState_X(), y: p.getState_Y() });
      }
    } catch {}
  }
}
const powerSegs = copperLines.filter(l => l.net && l.net !== 'GND' && !mipiNetSet.has(l.net) && (powerRe.test(l.net) || inductorNets.has(l.net)));
const otherSigSegs = copperLines.filter(l => l.net && l.net !== 'GND' && !mipiNetSet.has(l.net) && !powerRe.test(l.net) && !inductorNets.has(l.net));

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
const trunkMipiSegs = mipiSegs.filter(s => Math.hypot(s.ex - s.sx, s.ey - s.sy) >= 25.0);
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
const mipiNoiseAudit = {
  sameLayerPowerPass_ge20mil: minSameLayerPowerClr >= 20.0,
  minSameLayerPowerClearance: minSameLayerPair,
  interPairOrSignalPass_ge3W: minInterPairOrSigClr >= 3.0 * mipiW,
  minInterPairOrSignalClearance: minInterPairOrSigDetail,
  clkClearanceAdvisory_ge6W: minClkOtherClr >= 6.0 * mipiW,
  minClkClearance: minClkOtherDetail,
  nearestInductorOrDiodePad: nearestInductorPad,
  crossLayerReferencePlaneCrossings: crossLayerUnderMipi,
};

// 7. Silkscreen Orientation Consistency Audit
const silkByLayer = { L3: new Set(), L4: new Set() };
const silkTexts = [];
for (const s of allStrings) {
  const ly = s.getState_Layer?.();
  if (ly === 3 || ly === 4) {
    const rot = ((Math.round(s.getState_Rotation?.() || 0) % 360) + 360) % 360;
    silkByLayer[`L${ly}`].add(rot);
    silkTexts.push({ ly, text: s.getState_Text?.() || '', rot });
  }
}
const l3Rots = [...silkByLayer.L3].sort((a, b) => a - b);
const l4Rots = [...silkByLayer.L4].sort((a, b) => a - b);
const silkscreenAudit = {
  topOrientations_deg: l3Rots,
  bottomOrientations_deg: l4Rots,
  unifiedOrientationPass: l3Rots.length <= 1 && l4Rots.length <= 1,
  stringCount: silkTexts.length,
  sampleTexts: silkTexts.slice(0, 25).map(t => `${t.text}(${t.rot}°)`),
};

// 8. Connectivity, DRC & Board Outline Snapshot
const rats = await eda.pcb_Document.getRatlines();
const drcPass = await eda.pcb_Drc.check(false, false, false);
const outlines = allPolys
  .filter(p => p.getState_Layer() === 11)
  .map(p => ({ id: p.getState_PrimitiveId(), src: p.getState_Polygon?.()?.getSource?.() }));

return {
  summary: {
    mipiWidthUniform: mipiWidthAudit.pass,
    mipiCoLayerPass: mipiWidthAudit.coLayerPass,
    mipiSpacingUniform: mipiSpacingAudit.pass,
    mipiViasPaired: mipiPairedViaAudit.pass,
    mipiMaxViasLe4: mipiPairedViaAudit.maxViasPerNetLe4Pass,
    mipiGndViaLe30milAdvisory: mipiPairedViaAudit.gndStitchLe30milAdvisory,
    mipiInterPairLe36milAdvisory: mipiLengthAudit.interPairLe36milPass,
    mipiTotalLenLt6inch: mipiLengthAudit.totalLenLt6000milPass,
    noRightOrAcuteAnglesAllTracks: cornerAngleAudit.pass,
    mipiPowerSameLayerGe20mil: mipiNoiseAudit.sameLayerPowerPass_ge20mil,
    mipiSignalInterPairGe3W: mipiNoiseAudit.interPairOrSignalPass_ge3W,
    mipiClkGe6WAdvisory: mipiNoiseAudit.clkClearanceAdvisory_ge6W,
    referencePlaneCrossingsCount: crossLayerUnderMipi.length,
    silkscreenUnifiedOrientation: silkscreenAudit.unifiedOrientationPass,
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
