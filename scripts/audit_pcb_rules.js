/**
 * EasyEDA Pro V4 Live PCB Full-Rule Audit Script (Bridge-ready)
 * -------------------------------------------------------------
 * Execute inside EasyEDA Pro V4 Bridge (`async function(eda) { ... }`) after the
 * final edit (or in `audit` mode) to objectively verify ALL skill rules from live
 * PCB geometry — preventing partial execution or skipped checks.
 *
 * Checks performed:
 *  1. MIPI constant trace width (forbids width changes across segments/vias/layers)
 *  2. MIPI strictly paired vias (equal count & drill/pad size for P vs N)
 *  3. MIPI copper length & intra-pair skew
 *  4. Board-wide 90-degree corner scan across ALL copper tracks (Top & Bottom)
 *  5. MIPI clearance to inductor (L1), diode (D1), SW & power/backlight traces +
 *     cross-layer projection crossings under MIPI segments (reference plane check)
 *  6. Silkscreen orientation consistency (flags mixed 90/270 or conflicting angles)
 *  7. Ratlines, DRC status, and current mechanical snapshot (outline + connectors)
 */

const allLines = await eda.pcb_PrimitiveLine.getAll();
const allVias = await eda.pcb_PrimitiveVia.getAll();
const allComps = await eda.pcb_PrimitiveComponent.getAll();
const allPolys = await eda.pcb_PrimitivePolyline.getAll();
let allStrings = [];
try { allStrings = await eda.pcb_PrimitiveString.getAll(); } catch {}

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

// Detect MIPI differential nets and pair them (P/N)
const mipiNetRe = /(MIPI|DSI).*(P|N)$|^(CLK|D[0-3])(P|N)$/i;
const mipiNets = [...new Set(copperLines.map(l => l.net).filter(n => mipiNetRe.test(n)))].sort();
const pairMap = {};
for (const net of mipiNets) {
  const base = net.slice(0, -1);
  const pol = net.slice(-1).toUpperCase();
  if (!pairMap[base]) pairMap[base] = { P: null, N: null };
  pairMap[base][pol] = net;
}

// 1. MIPI Constant Trace Width Audit (forbids e.g. 10mil -> 6/8mil after via)
const mipiWidthAudit = { pass: true, perNet: {}, violations: [] };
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
  }
}

// 2. MIPI Paired Vias & 3. Length / Skew Audit
const mipiPairedViaAudit = { pass: true, pairs: {}, violations: [] };
const mipiLengthAudit = { pairs: {} };
for (const [base, pn] of Object.entries(pairMap)) {
  const vP = pn.P ? vias.filter(v => v.net === pn.P) : [];
  const vN = pn.N ? vias.filter(v => v.net === pn.N) : [];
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

  const lenOf = net => net
    ? +copperLines.filter(l => l.net === net).reduce((acc, s) => acc + Math.hypot(s.ex - s.sx, s.ey - s.sy), 0).toFixed(2)
    : 0;
  const lP = lenOf(pn.P), lN = lenOf(pn.N);
  mipiLengthAudit.pairs[base] = { lenP_mil: lP, lenN_mil: lN, intraPairSkew_mil: +Math.abs(lP - lN).toFixed(2) };
}

// 4. Board-wide 90-degree corner check across ALL copper tracks
const rightAngleAudit = { pass: true, count: 0, samples: [] };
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
  const dot = a.dx * b.dx + a.dy * b.dy;
  if (Math.abs(dot) < 0.12) {
    rightAngleAudit.pass = false;
    rightAngleAudit.count++;
    if (rightAngleAudit.samples.length < 20) {
      rightAngleAudit.samples.push({ net: a.net, ly: a.ly, x: +a.x.toFixed(1), y: +a.y.toFixed(1) });
    }
  }
}

// 5. MIPI Clearance to Inductor / SW / Power Traces & Cross-Layer Projection Crossings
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

const mipiSegs = copperLines.filter(l => mipiNetRe.test(l.net));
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
const powerSegs = copperLines.filter(l => l.net && l.net !== 'GND' && !mipiNetRe.test(l.net) && (powerRe.test(l.net) || inductorNets.has(l.net)));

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
  sameLayerPass_ge20mil: minSameLayerPowerClr >= 20.0,
  minSameLayerPowerClearance: minSameLayerPair,
  nearestInductorOrDiodePad: nearestInductorPad,
  crossLayerReferencePlaneCrossings: crossLayerUnderMipi,
};

// 6. Silkscreen Orientation Consistency Audit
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

// 7. Connectivity, DRC & Board Outline Snapshot
const rats = await eda.pcb_Document.getRatlines();
const drcPass = await eda.pcb_Drc.check(false, false, false);
const outlines = allPolys
  .filter(p => p.getState_Layer() === 11)
  .map(p => ({ id: p.getState_PrimitiveId(), src: p.getState_Polygon?.()?.getSource?.() }));

return {
  summary: {
    mipiWidthUniform: mipiWidthAudit.pass,
    mipiViasPaired: mipiPairedViaAudit.pass,
    noRightAnglesAllTracks: rightAngleAudit.pass,
    mipiPowerSameLayerGe20mil: mipiNoiseAudit.sameLayerPass_ge20mil,
    referencePlaneCrossingsCount: crossLayerUnderMipi.length,
    silkscreenUnifiedOrientation: silkscreenAudit.unifiedOrientationPass,
    ratlinesZero: (rats?.total ?? -1) === 0,
    drcPass: drcPass === true,
  },
  mipiWidthAudit,
  mipiPairedViaAudit,
  mipiLengthAudit,
  rightAngleAudit,
  mipiNoiseAudit,
  silkscreenAudit,
  connectivityAndDrc: { ratTotal: rats?.total ?? null, drcPass },
  mechanicalSnapshot: { outlines, lockedConnectors },
};
