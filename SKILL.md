---
name: mipi-adapter-pcb-design
description: >-
  Enforces schematic, mechanical, PCB placement, impedance estimation, per-segment reference
  plane verification, paired-via MIPI D-PHY differential routing, and EasyEDA Pro V4
  (嘉立创EDA专业版 V4) verification standards for MIPI DSI display adapter boards.
  Trigger on: "mipi转接板", "MIPI转接板", "MIPI屏幕转接板", "MIPI FPC转接板", "MIPI adapter",
  "MIPI-DSI", or whenever auditing, designing, or repairing a MIPI D-PHY display adapter
  schematic or PCB in EasyEDA Pro V4.
---

# MIPI Adapter Board Design & EasyEDA Pro V4 Standards

Follow these mandatory rules when working on a **MIPI D-PHY display adapter board** in EasyEDA Pro V4 (嘉立创EDA专业版 V4) with Antigravity.

## 0. Execution Workflow, Modes & Pre-Flight Checks

### 0.1 Determine Task Mode First (Never Modify Unasked)
1. **`audit` (Read-Only Review/Check)**: Read, calculate, inspect, run DRC/checks, and report. **NEVER** modify rules, components, traces, vias, teardrops, or save the document.
2. **`design` (New Creation / Full Layout)**: Create/configure schematic, rules, placement, routing, teardrops, pours, and verify.
3. **`repair` (Targeted Fix)**: Modify only the requested nets, components, or regions, preserving all unrelated work.

### 0.2 Tool Capability & API Version Check
- At entry, verify the active EasyEDA Pro document (`project`, `PCB`, required APIs, and return schemas).
- Note version-gated APIs: e.g., `eda.pcb_Layer.getCurrentPhysicalStackingConfiguration()` was added in **EDA v4.2+**. If an API is unavailable in the user's V4 build, complete all supported checks and explicitly mark unavailable checks as **`NOT_CHECKED`** (never guess or fabricate pass status).

### 0.3 Project Record & Mechanical Lock Snapshot
Before editing or auditing, record and verify these concrete inputs:
- **Pin-to-pin mapping** across both connectors (`U1` ↔ `U2`), **FPC contact side** (top/bottom contact, 同面/异面), viewing direction, and pin numbering basis.
- **MIPI lane count & exact net names** from the live netlist (e.g., `CLK`, `D0`, `D1`, plus `D2/D3` if 4-lane) — pass explicit `--pairs` to `calc_impedance.py` instead of relying on defaults.
- **Per-lane data rate** & endpoint datasheets (host SoC + panel IC) to set sourced skew/impedance budgets.
- **Power / IO / Touch pull-up voltage domains** and **fab stackup/design rules**.
- **Before/After Lock Snapshot**: Record board outline geometry (`Layer 11`) and locked connector IDs, `X`, `Y`, `rotation`, and `layer` at the start; re-read and diff them at the end. **Never** move or resize user-locked objects by even `0.1 mil`.

### 0.4 Anti-Laziness Gate: Mandatory Full Re-Check Before Completion (严禁只做部分/严禁偷懒)
- **Zero partial execution**: NEVER execute only 1–2 rules, skip the remaining rules, or dump unverified work on the user to manually review.
- **Live read-back mandatory**: After your **final** edit (and before reporting done), you **MUST** execute [scripts/audit_pcb_rules.js](./scripts/audit_pcb_rules.js) against the live EasyEDA Pro PCB to programmatically re-verify **EVERY** rule from live geometry (never from memory or intent).
- **Fix-and-reverify loop**: In `design` (and for all in-scope rules in `repair`), if ANY automated check returns `FAIL` (e.g., MIPI width change after via, unpaired vias, 90° corner, power/inductor clearance, silkscreen angle conflict, DRC error), you **MUST** fix it and re-run `scripts/audit_pcb_rules.js` + DRC + screenshot inspection until every applicable item passes — do not stop early.

---

## 1. Pre-Design Mechanical & Schematic Rules

1. **Mechanical & Pinout Orientation**:
   - Confirm display-to-adapter mounting posture (back-to-back 180° fold, side-exit FPC, external cable) from drawings/datasheets so pin order is never mirrored.
2. **Schematic Drawing Style vs. Electrical Acceptance**:
   - **Drawing style preference**: Power nets (`VCC_3V3`, `1V8`, `5V`, `GND`) use **power symbols**; signal nets (`MIPI_*`, `LCM_RST`, `TP_*`, `VLED_A`, `LED_K`) use **Net Labels**. Pull a short wire segment out of pins before attaching symbols, orient cleanly, and avoid overlapping components or text.
   - *(Note: A connector pin bank naturally contains both power and signal pins; electrical acceptance is verified by netlist connectivity and exact net naming, not by forbidding mixed pin types on one connector.)*

---

## 2. PCB Placement, Silkscreen & Noise Isolation

1. **FPC Accessibility & Keepout**:
   - Orient every FPC connector for unobstructed cable insertion/latching; **never place passive components inside an FPC connector's body or pad footprint area.**
2. **Hand-Soldering, Decoupling Scope & Test Points**:
   - Default to Top-layer SMD assembly with hand-soldering clearance; place decoupling caps tightly next to connector/IC power pins on the same side.
   - *(Host SoC vs. Adapter Board note: Host SoC BGA guides such as RK3566 require placing `MIPI_DSI_TX0/TX1_AVDD_0V9/1V8` caps directly on the BGA backside and placing the MIPI device close to the SoC; on a pure FPC adapter board without the SoC BGA, keep the adapter MIPI path as short as practical and place single-side decoupling caps right beside the power pins.)*
   - Prefer Top-layer circular exposed-copper SMD test pads (`~1.27 mm / 50 mil`, `>= 85 mil` pitch) with clear silkscreen labels for debug/touch headers.
3. **Noise Isolation (Boost Converter, Power Traces vs. High-Speed MIPI)**:
   - Keep switching boost inductors (`L1`), diodes (`D1`), `SW` nodes, and power/backlight lines (`VCC_3V3`, `VLED_A`, `LED_K`) separated from MIPI differential pairs; keep the `SW` loop short and wide (`>= 16~18 mil`).
   - Enforce **`>= 20~30 mil` (`0.5~0.75 mm`, or `>= 3W`)** clearance on the same layer, avoid routing `SW` parallel to or directly under MIPI pairs, and place a **GND pour + stitching via fence** between the boost/power zone and MIPI corridor.
   - If a compact outline crowds MIPI, **relocate non-locked power-rail components** (without moving user-locked `U1`/`U2` or board outline). If trade-offs remain unclear or space is insufficient, **stop and ask the user for the next step** (e.g., expand board outline, change part, or confirm shielded inductor).
4. **Compact Outline with Fab Edge Clearance**:
   - Keep board size compact while preserving fab edge clearance (JLCPCB default: `>= 0.30 mm / 11.8 mil`).
5. **Silkscreen Keepout, Connector Pin Marking, Spec Block & Unified Orientation**:
   - **Keepout**: Never place silkscreen over pads, vias, or component bodies (`silkscreenAudit.noPadOrViaOverlapPass`).
   - **Unified orientation**: All visible silkscreen text **and component designator attributes (`PCB_PrimitiveAttribute`: `R1/C1/U1`)** on the same board side MUST face **one consistent direction** (e.g., all `0°` horizontal); **never** mix `90°` and `270°` rotations (`silkscreenAudit.unifiedOrientationPass`).
   - **Connector Pin-1 & Last-Pin Marking**: Label **`1`** and the **last pin** (e.g., `30`, `31`) cleanly beside every plug-in/FPC connector (`silkscreenAudit.connectorPinMarksPass`).
   - **Display Parameter Block**: On an open blank silkscreen area, add all 6 fields (`silkscreenAudit.displaySpecBlockAudit.all6Present`): **屏幕尺寸**、**屏幕驱动 IC**、**分辨率**、**多少 Pin 转多少 Pin**、**是否需要外接信号**、**是否需要外接供电及电压（多少 V）**.

---

## 3. Impedance Estimation & MIPI Routing Rules

1. **Impedance Estimation & Candidate Sizing (先估算再配置，不将残差当成品精度)**:
   - Run [scripts/calc_impedance.py](./scripts/calc_impedance.py) to generate **impedance estimates and candidate `W / S / G`** (supporting outer-layer `microstrip`, 2-layer `cpwg`, and 6+ layer inner-layer symmetric/asymmetric `stripline` via `--mode stripline [--h2-mm ...]` or preset `jlc-6l-3313-inner`) from the live stackup (`getCurrentPhysicalStackingConfiguration()`, EDA v4.2+) or matching JLCPCB preset, passing the exact full pair list verified against the project's lane count and explicit target layer keys (`--layer-keys`):
     ```bash
     python scripts/calc_impedance.py --stackup jlc-4l-3313 --target 100 --pairs "MIPI_CLK:MIPI_CLKP:MIPI_CLKN,MIPI_D0:MIPI_D0P:MIPI_D0N,MIPI_D1:MIPI_D1P:MIPI_D1N" --layer-keys "1" --emit-easyeda-js
     ```
   - Auto-emitting/applying EasyEDA rules requires **`status === "solved"` AND `model_validity.in_range === true`** (`out_of_model_range`, `best_effort`, and `infeasible` block script generation; `--kind single --emit-easyeda-js` is rejected; malformed/duplicate `--pairs` or invalid numeric arguments fail with exit code `2`).
   - Record effective `h / Er / t / soldermask` assumptions, transmission-line model, param sources, and model validity bounds (`in_range`, Kirschning–Jansen `0.1 <= W/h <= 10`, `0.1 <= S/h <= 10`, `1 <= Er <= 18`). **Never** report solver residual as fabricated PCB impedance accuracy; production builds must be cross-checked against the fab's stackup & impedance calculator.
   - Emitted JS runs all read-only pre-checks before any write, scopes updates strictly to `--layer-keys` (leaving unrelated layer rows untouched), checks existing `minValue`/`maxValue` bounds, verifies full `(name, positiveNet, negativeNet)` and rule read-back, checks `save() === true`, and reports exact `partialChanges` on mid-flight failure.
   - *Conditional rule of thumb*: On 2-layer `1.6 mm` boards, CPWG (`G ≈ 6~10 mil`) is typically acceptable only for short, low/mid **per-lane** rate MIPI (e.g., `<= 300 Mbps/lane`); for `> 500 Mbps/lane`, recommend a 4-layer stackup (`JLC04161H-3313` or `7628`) — never treat this heuristic as a pass/fail gate.
2. **Strict Constant MIPI Width, Fixed Spacing, Co-Layer & Edge Coupling (全程同层等宽等距)**:
   - Every segment and arc (`PCB_PrimitiveLine` + `PCB_PrimitiveArc`) of every MIPI differential pair (`P` and `N`, across Top `L1`, Bottom `L2`, and all inner signal layers `L15..L46`, **before AND after every via**, including fanout and serpentine segments) **MUST** use the **exact same constant trace width** (`W`). **Strictly forbidden** to start at e.g. `10 mil` and change to `6 mil` or `8 mil` after a via or mid-route.
   - Keep P and N on the **exact same signal layer** for every coupled segment (never route P on Top while N runs in parallel on Bottom), and maintain **fixed intra-pair spacing (`S`)** along the coupled trunk (only short, symmetric transitions allowed at fine-pitch pad fanout or paired via entry/exit).
   - Default to **same-layer edge-coupled** differential pairs (`100 Ω ±10%` target) — do **not** use cross-layer broadside coupling. Inner-layer stripline (`--mode stripline` / `jlc-6l-3313-inner`) is supported for 6+ layer stackups.
   - Programmatically verified via `scripts/audit_pcb_rules.js`: `mipiWidthAudit.pass`, `mipiWidthAudit.coLayerPass`, `mipiSpacingAudit.pass`, and `mipiSpacingAudit.sameSideObstacleBypassPass`.
3. **Obstacle Bypass, 3W/6W + Ground Guard Isolation & Zero-Stub Differential Test Points**:
   - **Same-side obstacle bypass (整对同侧绕行)**: When bypassing vias, pads, or components, route **both P and N together around the same side** — **never** split P and N around opposite sides of an obstacle.
   - **Tiered clearance (`>= 3W` / `6W`) & Ground Guard**: Keep MIPI pairs at **`>= 3W`** edge-to-edge clearance from other signal traces and adjacent MIPI pairs; **where space permits, route ground copper / stitched ground guard traces between adjacent MIPI pairs and other signals**. For high-frequency clock pairs (`MIPI_CLK`), target **`>= 4W~6W`** clearance (or add GND shielding vias where tight).
   - **Differential test points (禁拉 Stub)**: If test points are placed on MIPI differential traces, place them **in-line and symmetrically directly on the traces** — **never** branch a T-stub off a high-speed differential trace to an offset pad.
4. **Board-Wide Obtuse/Arc Routing (禁止直角与锐角)**:
   - **Default routing rule**: **ALL traces on the board** (power, backlight, control, touch, MIPI) must use **135° obtuse corners (45° chamfers) or smooth arcs** — **strictly forbid 90° right angles, `< 90°` acute angles**, and overlapping traces (without adding unnecessary vias or breaking high-speed reference planes for low-speed aesthetics).
5. **Symmetric Fanout, Sourced Skew/Length Budgets (RK3566 Reference) & Mismatch-End Tuning**:
   - **Symmetric fanout**: Fan out P/N pads symmetrically wherever connector geometry permits; for staggered dual-row connectors (e.g., `U1`), account for connector internal pin-length differences in the link budget.
   - Distinguish **intra-pair P/N skew**, **inter-pair (data-to-clock & lane-to-lane) skew**, and **total end-to-end route length** (host + adapter + connector internals + FPC + panel):
     - **Official RK3566 MIPI_DSI full-link limits**: impedance `100 Ω ±10%`, **intra-pair skew `<= 12 mil`**, **inter-pair skew `<= 36 mil`**, **total trace length `< 6 inch` (`< 6000 mil` / `~152.4 mm`)**.
     - **Adapter-board default conservative target**: intra-pair `<= 5 mil` (leaves margin for host + FPC cable) unless endpoint docs specify otherwise (e.g., ESP32-P4 `<= 10 mil` intra / `<= 30 mil` inter; TI SN65DPHY440SS `<= 5 mil`); always record the limit's source.
   - **Compensate at the mismatch end & stop once budget is met**: Place serpentine tuning **as close as possible to the mismatch-origin end** (if connector-entry space forces mid-trunk tuning, document why and verify local coupling/clearance). Once the project skew budget is met, **stop tuning** — do **not** add unnecessary serpentines, extra layer transitions, or damage reference planes just to force `0.0 mil`.
6. **Minimized & Capped Paired Vias (`<= 4` Vias/Trace) + Symmetric Stitching GND Vias (`<= 30 mil`)**:
   - Minimize layer transitions; when transitions are unavoidable, **each MIPI trace MUST NOT exceed `4` vias** (`<= 4` vias/net, RK3566 limit).
   - Place P and N vias **closely side-by-side** with identical via count, drill/pad size, start/end layers, and surrounding reference environment.
   - Place **symmetric GND stitching vias** right beside the signal vias with **center-to-center distance `<= 30 mil`** (RK3566 specification; *fab note*: use `8/16 mil` or `10/20 mil` vias to comfortably meet `<= 30 mil` center spacing — with `12/24 mil` vias, `30 mil` center-to-center leaves `6 mil` edge-to-edge right at JLCPCB's minimum via clearance, so place at the closest DRC-legal spacing `~30~34 mil`).
7. **Per-Segment Reference Plane & Continuous Via-Slot Check (逐段参考地与防连续过孔断流)**:
   - Low-speed signals (`LCM_RST`, `VLED_A`, `LED_K`, `TP_*`) must not parallel MIPI closely or cut through the MIPI via corridor; route them via perimeter or unused connector interior space and fill cleared corridors with **GND shielding vias**.
   - **Layer-transition return path**:
     - If reference planes before and after transition are **both GND** (2L Top↔Bot GND, 4L GND↔GND), place symmetric **GND stitching vias (`<= 30 mil` center target)** beside the paired signal vias.
     - If a 4-layer transition switches between a **GND plane and a Power plane** (e.g., L2 Power / L3 GND), place a **reference-plane decoupling/return capacitor** (e.g., `0.1 µF` / `10~100 nF` 0402 between that Power net and GND) right beside the transition vias.
   - **For every MIPI segment**, explicitly check:
     - Signal layer and continuous GND reference plane;
     - **No continuous row of dense vias** whose antipads/clearances merge to block or slot the return current path beneath MIPI traces;
     - Whether any trace, slot, cutout, or pour clearance on the reference layer crosses underneath (e.g., Bottom `VLED_A`/`LED_K` crossing under Top MIPI segments);
     - Return-path GND vias (`<= 30 mil` target) or cross-plane decoupling caps at every layer transition;
     - For CPWG, post-pour coplanar GND gap `G`, continuity, and stitching.
   - Mark any unverified segment item as **`NOT_CHECKED`**.

---

## 4. Teardrops, Pours, DRC & Final Report

1. **Default Teardrops & Symmetry Re-Check**:
   - In `design` (or `repair` when within the declared repair scope), after routing completes, apply EasyEDA Pro V4's default **Teardrop** setting (*Tools → Teardrop* / 工具 → 泪滴 → 默认添加); in the high-speed differential zone, re-check trace spacing, symmetry, and local geometry before final pour/DRC.
2. **Synchronize Pours & Targeted Via Connectivity Refresh**:
   - In `design` (or `repair` within declared scope), align Top/Bottom GND pours to the current board outline and call `rebuildCopperRegion()`, verifying zero copper islands and zero floating GND pads.
   - *EasyEDA Pro V4 API workaround*: If newly created vias report false `0`-length ratlines, run `eda.pcb_PrimitiveVia.modify(...)` on the affected vias and `save()` before DRC.
3. **0-DRC Integrity & Mode-Specific Acceptance (`design` vs. `repair`)**:
   - **Never** relax existing DRC/fab rules just to obtain a superficial `0 DRC`.
   - **`design` & Manufacturing Sign-Off**: Requires full-board `ratlines.total === 0`, `pcb_Drc.check()` passing with `0` errors / `0` warnings under project rules, saved document, and full-board + key local visual inspection.
   - **`repair` (Diff-Based Scoped Acceptance)**:
     - Capture the baseline DRC list and explicit repair scope at task start; keep teardrops and pour edits within the declared scope.
     - At completion, separate DRC results into: **(a) Target issues fixed**, **(b) Newly introduced issues (MUST be 0)**, and **(c) Pre-existing out-of-scope issues (untouched)**.
     - A targeted repair can conclude as **`TASK_COMPLETED` (修复完成)** while still reporting **`NOT_SIGNED_OFF` (整板制造验收未通过)** if pre-existing out-of-scope DRC issues remain — never silently expand scope just to hide unrelated pre-existing warnings.

### Mandatory Final Verification Report Format (Evidence Required — Run `scripts/audit_pcb_rules.js` First)
Before declaring completion, run [scripts/audit_pcb_rules.js](./scripts/audit_pcb_rules.js) on the live saved PCB and conclude with this complete evidence report (every item must show measured values and `PASS` / `FAIL` / `NOT_CHECKED` — never omit items or claim pass without live read-back):
1. **Task Status & Sign-Off Verdict**: Explicitly separate **Task Status** (`TASK_COMPLETED` / `TASK_BLOCKED`) from **Design Sign-Off** (`SIGNED_OFF` / `NOT_SIGNED_OFF`). If any mandatory check is `NOT_CHECKED` or `FAIL`, sign-off MUST be **`NOT_SIGNED_OFF`**.
2. **Connectivity & DRC**: ratline count, DRC errors/warnings, rule configuration name (in `repair` mode: target fixed / newly introduced / pre-existing out-of-scope).
3. **MIPI Constant Width/Spacing, Co-Layer & Differential Pairs**: `uniqueWidths` per MIPI net across all copper layers (`L1/L2/L15..L46`) and arcs (1 value, zero width change before/after vias), `coLayerPass`, `uniqueTrunkSpacings_mil` (constant `S`), `sameSideObstacleBypassPass` (no via/pad splitting P/N), pair list, exact P/N copper lengths including arcs (`< 6000 mil` / 6 inch full-link budget), intra-pair skew (`<= 5 mil` local default / `<= 12 mil` RK3566) & inter-pair skew (`<= 36 mil` RK3566), close paired via counts (`<= 4` vias/net), and signal-via-to-GND-via center distance (`<= 30 mil` RK3566 target).
4. **Board-Wide Obtuse/Arc Routing & Noise/3W/6W Isolation**: count of `<= 90°` right/acute corners across ALL tracks (`= 0`), measured min same-layer clearance from MIPI to `L1`/`D1`/`SW`/power traces (`>= 20~30 mil`), inter-pair/signal clearance (`>= 3W`, plus ground guard if space permits), `MIPI_CLK` clearance (`>= 4W~6W` advisory), and zero-stub check for any differential test points.
5. **Reference Plane & Transition Return Path**: per-segment reference continuity, `noViaSlotBlockingRefPass` (absence of `>= 3` continuous dense non-GND vias slotting the GND plane), any cross-layer crossings/splits under MIPI, symmetric GND stitching vias (`<= 30 mil` target for GND↔GND) or cross-plane decoupling caps (GND↔Power) at transitions, CPWG `G` status.
6. **Impedance**: parameter sources, model (`microstrip` / `cpwg` / `stripline`), estimated `Zdiff`/`Z0`, validity bounds, and EDA rule read-back status.
7. **Silkscreen & Teardrops**: orientation angles per side across both strings and component designator attributes (`unifiedOrientationPass`, no `90°`/`270°` mix), pad/via keepout (`noPadOrViaOverlapPass`), Pin-1/last-pin markings (`connectorPinMarksPass`), 6-field display spec block (`displaySpecBlockAudit.all6Present`), teardrop status.
8. **Mechanical Lock Diff**: before vs. after comparison of board outline and locked connectors (`U1`/`U2`, `0.0 mil` delta).
9. **Visual Inspection**: full-board & key local screenshots checked via `read_file`.
10. **Unfinished / `NOT_CHECKED` / `FAIL`**: explicit list with reasons.
