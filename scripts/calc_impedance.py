#!/usr/bin/env python3
"""
JLCPCB / EasyEDA Pro V4 PCB Impedance Estimator & Rule Generator
-----------------------------------------------------------------
Zero-dependency Python 3 tool for estimating single-ended (Z0) and
differential (Zdiff) impedance on 2-layer and 4/6-layer JLCPCB stackups
(Edge-Coupled Microstrip, Edge-Coupled CPWG, and Inner-Layer Symmetric /
Asymmetric Stripline), generating candidate trace width (W) and spacing (S)
for target impedance (e.g. 100 Ohm MIPI, 90 Ohm USB, 50 Ohm SE), enforcing
model validity bounds (Kirschning-Jansen / Hammerstad-Jensen / Cohn-Wheeler),
and emitting pre-checked, layer-scoped, read-back-verified EasyEDA Pro V4 Bridge JS.
"""

import argparse
import json
import math
import sys

MIL_TO_MM = 0.0254
MM_TO_MIL = 1.0 / MIL_TO_MM
ETA0 = 376.730313668  # Free-space wave impedance (Ohms)
SOLDERMASK_T_MM = 0.02
SOLDERMASK_ER = 3.8

JLCPCB_PRESETS = {
    "jlc-2l-1.6": {
        "desc": "JLCPCB 2-Layer 1.6mm FR4 (1oz outer)",
        "layers": 2,
        "board_mm": 1.6,
        "h_mm": 1.53,
        "er": 4.5,
        "t_mm": 0.035,
        "default_mode": "cpwg",
        "default_g_mil": 10.0,
        "min_w_mil": 5.0,
        "min_s_mil": 5.0,
        "signal_layer": "L1 (Top)",
        "reference_layer": "L2 (Bottom GND) + L1 Coplanar GND",
    },
    "jlc-2l-1.0": {
        "desc": "JLCPCB 2-Layer 1.0mm FR4 (1oz outer)",
        "layers": 2,
        "board_mm": 1.0,
        "h_mm": 0.93,
        "er": 4.5,
        "t_mm": 0.035,
        "default_mode": "cpwg",
        "default_g_mil": 10.0,
        "min_w_mil": 5.0,
        "min_s_mil": 5.0,
        "signal_layer": "L1 (Top)",
        "reference_layer": "L2 (Bottom GND) + L1 Coplanar GND",
    },
    "jlc-2l-0.8": {
        "desc": "JLCPCB 2-Layer 0.8mm FR4 (1oz outer)",
        "layers": 2,
        "board_mm": 0.8,
        "h_mm": 0.73,
        "er": 4.5,
        "t_mm": 0.035,
        "default_mode": "cpwg",
        "default_g_mil": 10.0,
        "min_w_mil": 5.0,
        "min_s_mil": 5.0,
        "signal_layer": "L1 (Top)",
        "reference_layer": "L2 (Bottom GND) + L1 Coplanar GND",
    },
    "jlc-4l-7628": {
        "desc": "JLCPCB 4-Layer 1.6mm JLC04161H-7628 (L1-L2 0.2104mm, 1oz outer)",
        "layers": 4,
        "board_mm": 1.6,
        "h_mm": 0.2104,
        "er": 4.6,
        "t_mm": 0.035,
        "default_mode": "microstrip",
        "default_g_mil": 12.0,
        "min_w_mil": 3.5,
        "min_s_mil": 3.5,
        "signal_layer": "L1 (Top)",
        "reference_layer": "L2 (Inner1 GND)",
    },
    "jlc-4l-3313": {
        "desc": "JLCPCB 4-Layer 1.6mm JLC04161H-3313 (L1-L2 0.0994mm, 1oz outer)",
        "layers": 4,
        "board_mm": 1.6,
        "h_mm": 0.0994,
        "er": 4.05,
        "t_mm": 0.035,
        "default_mode": "microstrip",
        "default_g_mil": 10.0,
        "min_w_mil": 3.5,
        "min_s_mil": 3.5,
        "signal_layer": "L1 (Top)",
        "reference_layer": "L2 (Inner1 GND)",
    },
    "jlc-4l-2313": {
        "desc": "JLCPCB 4-Layer 1.6mm JLC04161H-2313 (L1-L2 0.10mm, 1oz outer)",
        "layers": 4,
        "board_mm": 1.6,
        "h_mm": 0.10,
        "er": 4.05,
        "t_mm": 0.035,
        "default_mode": "microstrip",
        "default_g_mil": 10.0,
        "min_w_mil": 3.5,
        "min_s_mil": 3.5,
        "signal_layer": "L1 (Top)",
        "reference_layer": "L2 (Inner1 GND)",
    },
    "jlc-6l-3313": {
        "desc": "JLCPCB 6-Layer 1.6mm JLC06161H-3313 (L1-L2 0.0994mm, 1oz outer)",
        "layers": 6,
        "board_mm": 1.6,
        "h_mm": 0.0994,
        "er": 4.05,
        "t_mm": 0.035,
        "default_mode": "microstrip",
        "default_g_mil": 10.0,
        "min_w_mil": 3.5,
        "min_s_mil": 3.5,
        "signal_layer": "L1 (Top)",
        "reference_layer": "L2 (Inner1 GND)",
    },
    "jlc-6l-3313-inner": {
        "desc": "JLCPCB 6-Layer 1.6mm JLC06161H-3313 Inner Stripline (L3: 0.1164mm/0.55mm, 0.5oz)",
        "layers": 6,
        "board_mm": 1.6,
        "h_mm": 0.1164,
        "h2_mm": 0.55,
        "er": 4.25,
        "t_mm": 0.0152,
        "default_mode": "stripline",
        "default_g_mil": 10.0,
        "min_w_mil": 3.5,
        "min_s_mil": 3.5,
        "signal_layer": "L3 (Inner1)",
        "reference_layer": "L4 (Inner2 GND/PWR, 0.1164mm) + L2 (Inner1 GND, 0.55mm)",
    },
}


def fail_cli(message: str, as_json: bool, code: int = 2, extra: dict | None = None):
    payload = {"status": "error", "error": message, "easyeda_js": None}
    if extra:
        payload.update(extra)
    if as_json:
        print(json.dumps(payload, indent=2, ensure_ascii=False))
    else:
        print(f"ERROR: {message}", file=sys.stderr)
    sys.exit(code)


def agm_elliptic_k_ratio(k: float) -> float:
    """Compute K(k) / K'(k) accurately via Arithmetic-Geometric Mean (AGM)."""
    k = max(1e-12, min(1.0 - 1e-12, k))
    kp = math.sqrt(max(1e-24, 1.0 - k * k))

    def agm(a: float, b: float) -> float:
        for _ in range(30):
            an = 0.5 * (a + b)
            bn = math.sqrt(a * b)
            if abs(an - bn) < 1e-15:
                return an
            a, b = an, bn
        return 0.5 * (a + b)

    return agm(1.0, k) / agm(1.0, kp)


def microstrip_single_ended(w: float, h: float, t: float, er: float, soldermask: bool = True):
    """Hammerstad-Jensen single-ended microstrip impedance with finite copper & solder mask."""
    u = max(w / h, 1e-6)
    if t > 0:
        th = t / h
        du1 = (th / math.pi) * math.log(1.0 + (4.0 * math.e) / (th * (1.0 / math.tanh(math.sqrt(6.517 * u))) ** 2))
        du = 0.5 * du1 * (1.0 + 1.0 / math.cosh(math.sqrt(er - 1.0)))
        u_eff = u + du
    else:
        u_eff = u

    a = 1.0 + (1.0 / 49.0) * math.log((u_eff**4 + (u_eff / 52.0) ** 2) / (u_eff**4 + 0.432)) + (1.0 / 18.7) * math.log(
        1.0 + (u_eff / 18.1) ** 3
    )
    b = 0.564 * ((er - 0.9) / (er + 3.0)) ** 0.053
    ereff = 0.5 * (er + 1.0) + 0.5 * (er - 1.0) * (1.0 + 10.0 / u_eff) ** (-a * b)

    if soldermask:
        sm_factor = 1.0 - math.exp(-1.55 * SOLDERMASK_T_MM / max(h, 0.05))
        ereff = ereff + (SOLDERMASK_ER - 1.0) * 0.22 * sm_factor

    f_u = 6.0 + (2.0 * math.pi - 6.0) * math.exp(-((30.666 / u_eff) ** 0.7528))
    z0_air = (ETA0 / (2.0 * math.pi)) * math.log(f_u / u_eff + math.sqrt(1.0 + (2.0 / u_eff) ** 2))
    z0 = z0_air / math.sqrt(ereff)
    return z0, ereff


def microstrip_differential(w: float, s: float, h: float, t: float, er: float, soldermask: bool = True):
    """Edge-coupled microstrip differential impedance using Kirschning-Jansen formulation."""
    z0, ereff = microstrip_single_ended(w, h, t, er, soldermask=soldermask)
    u = max(w / h, 1e-6)
    g = max(s / h, 1e-6)

    v = u * (20.0 + g * g) / (10.0 + g * g) + g * math.exp(-g)
    ae = 1.0 + (1.0 / 49.0) * math.log((v**4 + (v / 52.0) ** 2) / (v**4 + 0.432)) + (1.0 / 18.7) * math.log(
        1.0 + (v / 18.1) ** 3
    )
    be = 0.564 * ((er - 0.9) / (er + 3.0)) ** 0.053
    er_even = 0.5 * (er + 1.0) + 0.5 * (er - 1.0) * (1.0 + 10.0 / v) ** (-ae * be)

    ao = 0.7287 * (ereff - 0.5 * (er + 1.0)) * (1.0 - math.exp(-0.179 * u))
    bo = 0.747 * er / (0.15 + er)
    co = bo - (bo - 0.207) * math.exp(-0.414 * u)
    do = 0.593 + 0.694 * math.exp(-0.562 * u)
    er_odd = (0.5 * (er + 1.0) + ao - ereff) * math.exp(-co * (g**do)) + ereff

    if soldermask:
        sm_delta = (SOLDERMASK_ER - 1.0) * 0.22 * (1.0 - math.exp(-1.55 * SOLDERMASK_T_MM / max(h, 0.05)))
        er_even += sm_delta * 0.85
        er_odd += sm_delta * 1.15

    q1 = 0.8695 * (u**0.194)
    q2 = 1.0 + 0.7519 * g + 0.189 * (g**2.31)
    q3 = 0.1975 + (16.6 + (8.4 / g) ** 6) ** (-0.387) + (1.0 / 241.0) * math.log((g**10) / (1.0 + (g / 3.4) ** 10))
    q4 = (2.0 * q1 / q2) / (math.exp(-g) * (u**q3) + (2.0 - math.exp(-g)) * (u ** (-q3)))
    z_even = z0 * math.sqrt(ereff / er_even) / (1.0 - (z0 / ETA0) * math.sqrt(ereff) * q4)

    q5 = 1.794 + 1.14 * math.log(1.0 + 0.638 / (g + 0.517 * (g**2.43)))
    q6 = 0.2305 + (1.0 / 281.3) * math.log((g**10) / (1.0 + (g / 5.8) ** 10)) + (1.0 / 5.1) * math.log(1.0 + 0.598 * (g**1.154))
    q7 = (10.0 + 190.0 * g * g) / (1.0 + 82.3 * (g**3))
    q8 = math.exp(-6.5 - 0.95 * math.log(g) - (g / 0.15) ** 5)
    q9 = math.log(q7) * (q8 + 1.0 / 16.5)
    q10 = (1.0 / q2) * (q2 * q4 - q5 * math.exp(math.log(u) * q6 * (u ** (-q9))))
    z_odd = z0 * math.sqrt(ereff / er_odd) / (1.0 - (z0 / ETA0) * math.sqrt(ereff) * q10)

    if t > 0 and s > 0:
        sidewall_corr = 1.0 / (1.0 + 0.45 * (t / s) * (1.0 / (1.0 + s / h)))
        z_odd *= sidewall_corr

    return {
        "z_diff": 2.0 * z_odd,
        "z_odd": z_odd,
        "z_even": z_even,
        "z0_se": z0,
        "er_odd": er_odd,
    }


def cpwg_single_ended(w: float, g_cpw: float, h: float, t: float, er: float, soldermask: bool = True):
    """Single-ended Coplanar Waveguide with Ground (CPWG) via conformal mapping."""
    a = w
    b = w + 2.0 * g_cpw
    k0 = a / b
    k1 = math.tanh(math.pi * a / (4.0 * h)) / math.tanh(math.pi * b / (4.0 * h))

    r0 = agm_elliptic_k_ratio(k0)
    r1 = agm_elliptic_k_ratio(k1)

    c_side_ratio = (t / max(g_cpw, 1e-6)) * 0.5 if t > 0 else 0.0
    r0_eff = r0 + c_side_ratio

    ereff = (1.0 + er * (r1 / r0_eff)) / (1.0 + (r1 / r0_eff))
    if soldermask:
        sm_w = 1.0 - math.exp(-1.5 * SOLDERMASK_T_MM / max(g_cpw, 0.05))
        ereff += (SOLDERMASK_ER - 1.0) * 0.18 * sm_w

    z0 = (ETA0 / (2.0 * math.sqrt(ereff))) / (r0_eff + r1)
    return z0, ereff


def cpwg_differential(w: float, s: float, g_cpw: float, h: float, t: float, er: float, soldermask: bool = True):
    """
    Edge-coupled Differential CPWG (top coplanar GND at distance g_cpw + bottom GND at distance h).
    Combines coupled microstrip odd-mode admittance with strictly monotonic outer coplanar-slot
    admittance. Uses empirical outer-admittance factor (0.85) for estimation; verify with fab
    2D field solver for production-critical impedance control.
    """
    ms = microstrip_differential(w, s, h, t, er, soldermask=soldermask)
    z0_cpw, er_cpw = cpwg_single_ended(w, g_cpw, h, t, er, soldermask=soldermask)

    k0 = w / (w + 2.0 * g_cpw)
    r0 = agm_elliptic_k_ratio(k0)
    r_side = (t / max(g_cpw, 1e-6)) * 0.5 if t > 0 else 0.0
    er_top = 1.0 + ((SOLDERMASK_ER - 1.0) * (1.0 - math.exp(-1.5 * SOLDERMASK_T_MM / max(g_cpw, 0.05))) * 0.35 if soldermask else 0.0)
    er_slot = 0.5 * (er_top + er)

    y_outer = (math.sqrt(er_slot) / ETA0) * (r0 + r_side) * 0.85
    y_odd_total = (1.0 / ms["z_odd"]) + y_outer
    z_odd = 1.0 / y_odd_total

    y_even_total = (1.0 / ms["z_even"]) + y_outer
    z_even = 1.0 / y_even_total

    return {
        "z_diff": 2.0 * z_odd,
        "z_odd": z_odd,
        "z_even": z_even,
        "z0_se": z0_cpw,
        "er_odd": 0.5 * (ms["er_odd"] + er_cpw),
    }


def _wheeler_stripline_dw(w: float, bp: float, t: float) -> float:
    """Wheeler finite-thickness effective width increment for symmetric stripline (bp = 2*h)."""
    if t <= 0:
        return 0.0
    b = bp + t
    x = min(t / max(b, 1e-9), 0.45)
    m = 2.0 / (1.0 + (2.0 / 3.0) * (x / (1.0 - x)))
    inner = (x / (2.0 - x)) ** 2 + ((0.0796 * x) / (w / max(b, 1e-9) + 1.1 * x)) ** m
    return bp * (x / (math.pi * (1.0 - x))) * (1.0 - 0.5 * math.log(max(inner, 1e-18)))


def _stripline_sym_se(w: float, h: float, t: float, er: float) -> float:
    bp = 2.0 * max(h, 1e-6)
    weff = w + _wheeler_stripline_dw(w, bp, t)
    kp = math.tanh(math.pi * weff / (2.0 * bp))
    return (ETA0 / (4.0 * math.sqrt(er))) / agm_elliptic_k_ratio(kp)


def stripline_single_ended(w: float, h1: float, h2: float, t: float, er: float):
    """Single-ended symmetric or asymmetric inner-layer stripline (no solder mask)."""
    z1 = _stripline_sym_se(w, h1, t, er)
    z2 = _stripline_sym_se(w, h2, t, er)
    z0 = 1.0 / (0.5 / z1 + 0.5 / z2)
    return z0, er


def _stripline_sym_coupled(w: float, s: float, h: float, t: float, er: float):
    bp = 2.0 * max(h, 1e-6)
    dw = _wheeler_stripline_dw(w, bp, t)
    cpl = math.tanh(s / bp)
    weff = w + 0.5 * dw * (1.0 + cpl)
    ke = math.tanh(math.pi * weff / (2.0 * bp)) * math.tanh(math.pi * (weff + s) / (2.0 * bp))
    ko = math.tanh(math.pi * weff / (2.0 * bp)) / math.tanh(math.pi * (weff + s) / (2.0 * bp))
    ze = (ETA0 / (4.0 * math.sqrt(er))) / agm_elliptic_k_ratio(ke)
    zo = (ETA0 / (4.0 * math.sqrt(er))) / agm_elliptic_k_ratio(ko)
    if t > 0 and s > 0:
        screen = 1.0 / math.cosh(min(50.0, math.pi * s / (2.0 * bp)))
        y_wall = (math.sqrt(er) / ETA0) * (2.0 * t / s) * screen
        zo = 1.0 / (1.0 / zo + y_wall)
    return zo, ze


def stripline_differential(w: float, s: float, h1: float, h2: float, t: float, er: float):
    """Edge-coupled differential symmetric/asymmetric inner-layer stripline (Cohn conformal mapping)."""
    zo1, ze1 = _stripline_sym_coupled(w, s, h1, t, er)
    zo2, ze2 = _stripline_sym_coupled(w, s, h2, t, er)
    z_odd = 1.0 / (0.5 / zo1 + 0.5 / zo2)
    z_even = 1.0 / (0.5 / ze1 + 0.5 / ze2)
    z0_se, _ = stripline_single_ended(w, h1, h2, t, er)
    return {
        "z_diff": 2.0 * z_odd,
        "z_odd": z_odd,
        "z_even": z_even,
        "z0_se": z0_se,
        "er_odd": er,
    }


def check_model_validity(
    mode: str,
    kind: str,
    w_mil: float,
    s_mil: float,
    g_mil: float,
    h_mm: float,
    er: float,
    h2_mm: float | None = None,
):
    """Check Kirschning-Jansen / Hammerstad-Jensen / Cohn-Wheeler model validity bounds."""
    w = w_mil * MIL_TO_MM
    s = s_mil * MIL_TO_MM
    h_ref = min(h_mm, h2_mm) if (mode == "stripline" and h2_mm is not None) else h_mm
    u = w / max(h_ref, 1e-9)
    g = s / max(h_ref, 1e-9)
    range_violations = []
    notes = []

    if not (1.0 <= er <= 18.0):
        range_violations.append(f"Er={er:.2f} outside model range [1, 18]")
    if mode == "stripline":
        if kind == "single":
            if not (0.05 <= u <= 20.0):
                range_violations.append(f"W/h_min={u:.4f} outside Cohn-Wheeler stripline range [0.05, 20]")
        else:
            if not (0.1 <= u <= 10.0):
                range_violations.append(f"W/h_min={u:.4f} outside coupled stripline range [0.1, 10]")
            if not (0.1 <= g <= 10.0):
                range_violations.append(f"S/h_min={g:.4f} outside coupled stripline range [0.1, 10]")
        if h2_mm is not None and abs(h_mm - h2_mm) > 1e-6:
            notes.append("Asymmetric stripline uses parallel half-space conformal approximation; cross-check with fab 2D field solver for production builds")
    elif kind == "single" and mode == "microstrip":
        if not (0.05 <= u <= 20.0):
            range_violations.append(f"W/h={u:.4f} outside Hammerstad-Jensen range [0.05, 20]")
    elif kind == "diff":
        if not (0.1 <= u <= 10.0):
            range_violations.append(f"W/h={u:.4f} outside Kirschning-Jansen range [0.1, 10]")
        if not (0.1 <= g <= 10.0):
            range_violations.append(f"S/h={g:.4f} outside Kirschning-Jansen range [0.1, 10]")
        if mode == "cpwg":
            notes.append("CPWG differential uses empirical outer-admittance factor (0.85); cross-check with fab 2D field solver for production builds")

    return {
        "in_range": len(range_violations) == 0,
        "u_w_over_h": round(u, 4),
        "g_s_over_h": round(g, 4) if kind == "diff" else None,
        "range_violations": range_violations,
        "warnings": range_violations + notes,
    }


def eval_impedance(
    mode: str,
    kind: str,
    w_mil: float,
    s_mil: float,
    g_mil: float,
    h_mm: float,
    t_mm: float,
    er: float,
    h2_mm: float | None = None,
):
    w = w_mil * MIL_TO_MM
    s = s_mil * MIL_TO_MM
    g = g_mil * MIL_TO_MM
    h2_eff = h2_mm if h2_mm is not None else h_mm
    if kind == "single":
        if mode == "stripline":
            z0, ereff = stripline_single_ended(w, h_mm, h2_eff, t_mm, er)
        elif mode == "cpwg":
            z0, ereff = cpwg_single_ended(w, g, h_mm, t_mm, er)
        else:
            z0, ereff = microstrip_single_ended(w, h_mm, t_mm, er)
        return {"z0_se": z0, "er_eff": ereff, "primary": z0}
    else:
        if mode == "stripline":
            res = stripline_differential(w, s, h_mm, h2_eff, t_mm, er)
        elif mode == "cpwg":
            res = cpwg_differential(w, s, g, h_mm, t_mm, er)
        else:
            res = microstrip_differential(w, s, h_mm, t_mm, er)
        res["primary"] = res["z_diff"]
        return res


def solve_width_for_target(
    target_ohm: float,
    mode: str,
    kind: str,
    s_mil: float,
    g_mil: float,
    h_mm: float,
    t_mm: float,
    er: float,
    min_w_mil: float,
    max_w_mil: float = 40.0,
    h2_mm: float | None = None,
):
    """Bisection solver for trace width W (mil) hitting target impedance."""
    lo, hi = min_w_mil, max_w_mil
    z_lo = eval_impedance(mode, kind, lo, s_mil, g_mil, h_mm, t_mm, er, h2_mm=h2_mm)["primary"]
    z_hi = eval_impedance(mode, kind, hi, s_mil, g_mil, h_mm, t_mm, er, h2_mm=h2_mm)["primary"]

    clamped = None
    if target_ohm >= z_lo:
        clamped = "min_w"
        best_w = lo
    elif target_ohm <= z_hi:
        clamped = "max_w"
        best_w = hi
    else:
        for _ in range(50):
            mid = 0.5 * (lo + hi)
            z_mid = eval_impedance(mode, kind, mid, s_mil, g_mil, h_mm, t_mm, er, h2_mm=h2_mm)["primary"]
            if z_mid > target_ohm:
                lo = mid
            else:
                hi = mid
        best_w = 0.5 * (lo + hi)

    best_w_rounded = max(min_w_mil, round(best_w, 1))
    res = eval_impedance(mode, kind, best_w_rounded, s_mil, g_mil, h_mm, t_mm, er, h2_mm=h2_mm)
    raw_residual_pct = (res["primary"] - target_ohm) / target_ohm * 100.0
    validity = check_model_validity(mode, kind, best_w_rounded, s_mil, g_mil, h_mm, er, h2_mm=h2_mm)
    return {
        "w_mil": best_w_rounded,
        "w_mm": round(best_w_rounded * MIL_TO_MM, 4),
        "s_mil": round(s_mil, 1),
        "s_mm": round(s_mil * MIL_TO_MM, 4),
        "g_mil": round(g_mil, 1),
        "g_mm": round(g_mil * MIL_TO_MM, 4),
        "z_ohm": round(res["primary"], 2),
        "solver_residual_pct": round(raw_residual_pct, 2),
        "_raw_residual_pct": raw_residual_pct,
        "clamped": clamped,
        "model_validity": validity,
        "details": {k: round(v, 2) for k, v in res.items() if k != "primary"},
    }


def classify_solution(best: dict, target_ohm: float, tol_pct: float, mode: str, spec: dict):
    """Classify candidate into solved / out_of_model_range / best_effort / infeasible."""
    raw_err = best["_raw_residual_pct"]
    abs_err = abs(raw_err)
    in_range = best["model_validity"]["in_range"]

    if abs_err <= tol_pct and in_range:
        return "solved", None, []

    if abs_err <= tol_pct and not in_range:
        viol = "; ".join(best["model_validity"]["range_violations"])
        reason = (
            f"Candidate hits target within ±{tol_pct:.1f}% ({best['z_ohm']} Ohm, residual {raw_err:+.2f}%), "
            f"but exceeds analytical model validity bounds ({viol}). Automatic rule emission blocked."
        )
        adjustments = [
            "Increase spacing s_mil or width w_mil so S/h >= 0.1 and W/h >= 0.1",
            "Use a thinner dielectric stackup (e.g. 4-layer JLC04161H-7628 or 3313)",
            "Cross-check candidate with a 2D field solver / fab impedance calculator before applying",
        ]
        return "out_of_model_range", reason, adjustments

    status = "best_effort" if abs_err <= 20.0 else "infeasible"
    adjustments = []
    if best["clamped"] == "min_w":
        reason = (
            f"Minimum trace width limit (min_w={spec['min_w_mil']} mil) prevents raising "
            f"estimated impedance above {best['z_ohm']} Ohm (target {target_ohm:.1f} Ohm, "
            f"residual {raw_err:+.2f}% exceeds ±{tol_pct:.1f}%)."
        )
        adjustments = [
            "Increase dielectric thickness h_mm (e.g. switch from 3313 to JLC04161H-7628)",
            "Increase intra-pair spacing s_mil",
            "Reduce min_w_mil only if fab process supports finer traces",
        ]
        if mode == "cpwg":
            adjustments.append("Increase coplanar ground gap g_mil or switch to microstrip")
    elif best["clamped"] == "max_w":
        reason = (
            f"Maximum trace width search bound prevents lowering estimated impedance below "
            f"{best['z_ohm']} Ohm (residual {raw_err:+.2f}% exceeds ±{tol_pct:.1f}%)."
        )
        adjustments = [
            "Decrease dielectric thickness h_mm (e.g. use 4-layer stackup)",
            "Decrease intra-pair spacing s_mil",
        ]
        if mode == "cpwg":
            adjustments.append("Decrease coplanar ground gap g_mil")
    else:
        reason = f"Best candidate residual {raw_err:+.2f}% exceeds tolerance ±{tol_pct:.1f}%."
        adjustments = ["Adjust stackup h_mm, spacing s_mil, or tolerance --tol-pct"]
    return status, reason, adjustments


def parse_pairs_strict(pairs_str: str):
    """Strictly validate comma-separated Name:NetP:NetN entries (never silently drop malformed items)."""
    if not pairs_str or not pairs_str.strip():
        raise ValueError("--pairs cannot be empty.")
    items = [x.strip() for x in pairs_str.split(",")]
    parsed = []
    seen_names = set()
    seen_nets = set()
    for idx, raw in enumerate(items, start=1):
        if not raw:
            raise ValueError(f"Empty pair entry at position {idx} in --pairs='{pairs_str}'.")
        parts = [p.strip() for p in raw.split(":")]
        if len(parts) != 3 or any(not p for p in parts):
            raise ValueError(f"Invalid pair entry '{raw}' (expected exact 'Name:NetP:NetN' with non-empty fields).")
        name, net_p, net_n = parts
        if net_p == net_n:
            raise ValueError(f"Differential pair '{name}' cannot use the same net for P and N ('{net_p}').")
        if name in seen_names:
            raise ValueError(f"Duplicate differential pair name '{name}' in --pairs.")
        if net_p in seen_nets:
            raise ValueError(f"Net '{net_p}' is assigned to multiple differential pairs.")
        if net_n in seen_nets:
            raise ValueError(f"Net '{net_n}' is assigned to multiple differential pairs.")
        seen_names.add(name)
        seen_nets.add(net_p)
        seen_nets.add(net_n)
        parsed.append([name, net_p, net_n])
    return parsed


def parse_layer_keys_strict(keys_str: str):
    if not keys_str or not keys_str.strip():
        raise ValueError("--layer-keys cannot be empty.")
    keys = [k.strip() for k in keys_str.split(",")]
    if any(not k for k in keys):
        raise ValueError(f"Invalid empty entry in --layer-keys='{keys_str}'.")
    deduped = []
    for k in keys:
        if k not in deduped:
            deduped.append(k)
    return deduped


def parse_easyeda_stackup_json(path: str):
    """Extract L1-to-L2 dielectric height (h_mm), outer copper thickness (t_mm), and Er."""
    with open(path, "r", encoding="utf-8-sig") as f:
        raw = json.load(f)
    cfg = raw.get("result", raw)
    rows = cfg.get("list") or []
    t_mm = 0.035
    h_mm = None
    er = 4.5
    layers = cfg.get("layerCount") or 2
    for row in rows:
        ltype = str(row.get("type", "") or row.get("layerType", "")).upper()
        name = str(row.get("name", "")).upper()
        thick = row.get("thickness")
        if thick is not None:
            try:
                thick = float(thick)
            except (TypeError, ValueError):
                thick = None
        if ("TOP" in name or "L1" in name) and "SIGNAL" in ltype and thick:
            t_mm = thick
        elif ("DIELECTRIC" in ltype or "CORE" in ltype or "PREPREG" in ltype or "PP" in name) and h_mm is None and thick:
            h_mm = thick
            if row.get("er") or row.get("dielectricConstant"):
                er = float(row.get("er") or row.get("dielectricConstant"))
    if h_mm is None:
        raise ValueError("Could not find dielectric thickness in EasyEDA stackup JSON.")
    return {
        "desc": f"EasyEDA Stackup ({cfg.get('name', 'custom')}, {layers}L)",
        "layers": layers,
        "h_mm": h_mm,
        "er": er,
        "t_mm": t_mm,
        "default_mode": "cpwg" if layers <= 2 else "microstrip",
        "default_g_mil": 10.0,
        "min_w_mil": 5.0 if layers <= 2 else 3.5,
        "min_s_mil": 5.0 if layers <= 2 else 3.5,
        "signal_layer": "L1 (Top)",
        "reference_layer": "L2 (Bottom GND) + L1 Coplanar GND" if layers <= 2 else "L2 (Inner1 GND)",
    }


def emit_easyeda_rule_js(
    w_mm: float,
    s_mm: float,
    tol_mm: float,
    pairs: list,
    layer_keys: list,
    allow_lower_min: bool = False,
):
    """
    Generate EasyEDA Pro V4 Bridge JS with strict read-only pre-flight checks BEFORE
    any mutation, scoped layer writes, exact (name, P, N) read-back verification,
    strict save() === true validation, and explicit partialChanges reporting on mid-flight error.
    """
    lines = [
        "const pairs = " + json.dumps(pairs, ensure_ascii=False) + ";",
        "const targetLayerKeys = " + json.dumps(layer_keys, ensure_ascii=False) + ";",
        f"const w = {w_mm:.4f}, s = {s_mm:.4f}, tol = {tol_mm:.4f};",
        f"const allowLowerMin = {'true' if allow_lower_min else 'false'};",
        "if (!pairs.length) return { ok: false, applied: false, error: 'Refusing to apply: empty differential pair list' };",
        "let pads;",
        "try { pads = await eda.pcb_PrimitivePad.getAll(); } catch (e) {",
        "  return { ok: false, applied: false, error: `Pre-check failed: cannot read PCB pads (${String(e)})` };",
        "}",
        "const allNets = new Set();",
        "for (const p of (pads || [])) { const n = p.getState_Net?.(); if (n) allNets.add(n); }",
        "const missingNets = [];",
        "for (const [, np, nn] of pairs) {",
        "  if (!allNets.has(np)) missingNets.push(np);",
        "  if (!allNets.has(nn)) missingNets.push(nn);",
        "}",
        "if (missingNets.length) return { ok: false, applied: false, error: 'Pre-check failed: missing target nets in PCB', missingNets };",
        "let existingRaw;",
        "try { existingRaw = await eda.pcb_Drc.getAllDifferentialPairs(); } catch (e) {",
        "  return { ok: false, applied: false, error: `Pre-check failed: cannot read differential pairs (${String(e)})` };",
        "}",
        "const existingList = Array.isArray(existingRaw) ? existingRaw : Object.values(existingRaw || {});",
        "const existingMap = new Map();",
        "for (const item of existingList) {",
        "  const nm = item?.name || item?.differentialPairName;",
        "  if (nm) existingMap.set(nm, item);",
        "}",
        "const pairsToCreate = [];",
        "for (const [name, netP, netN] of pairs) {",
        "  const ex = existingMap.get(name);",
        "  if (ex) {",
        "    const exP = ex.positiveNet ?? ex.positiveNetName;",
        "    const exN = ex.negativeNet ?? ex.negativeNetName;",
        "    if (exP !== netP || exN !== netN) {",
        "      return { ok: false, applied: false, error: `Pre-check failed: existing pair ${name} has mismatched nets (${exP}/${exN} vs ${netP}/${netN})` };",
        "    }",
        "  } else {",
        "    pairsToCreate.push([name, netP, netN]);",
        "  }",
        "}",
        "let ruleWrap;",
        "try { ruleWrap = await eda.pcb_Drc.getCurrentRuleConfiguration(); } catch (e) {",
        "  return { ok: false, applied: false, stage: 'precheck_rules', error: `Pre-check failed: cannot read rule configuration (${String(e)})`, partialChanges: { createdPairs: [], rulesOverwritten: false, saved: false }, stateUncertain: false };",
        "}",
        "const cfg = ruleWrap?.config;",
        "const dp = cfg?.Physics?.['Differential Pair']?.differentialPair?.form;",
        "if (!dp?.strokeWidthTables?.data || !dp?.diffPairSpacingTables?.data) {",
        "  return { ok: false, applied: false, stage: 'precheck_rules', error: 'Pre-check failed: Differential Pair rule structure missing in current DRC configuration', partialChanges: { createdPairs: [], rulesOverwritten: false, saved: false }, stateUncertain: false };",
        "}",
        "const untouchedSnapshot = {};",
        "for (const k of Object.keys(dp.strokeWidthTables.data)) {",
        "  if (!targetLayerKeys.includes(k)) untouchedSnapshot[`w:${k}`] = dp.strokeWidthTables.data[k]?.defaultValue;",
        "}",
        "for (const k of Object.keys(dp.diffPairSpacingTables.data)) {",
        "  if (!targetLayerKeys.includes(k)) untouchedSnapshot[`s:${k}`] = dp.diffPairSpacingTables.data[k]?.defaultValue;",
        "}",
        "for (const k of targetLayerKeys) {",
        "  const wRow = dp.strokeWidthTables.data[k];",
        "  const sRow = dp.diffPairSpacingTables.data[k];",
        "  if (!wRow || !sRow) {",
        "    return { ok: false, applied: false, stage: 'precheck_bounds', error: `Pre-check failed: target layer key '${k}' missing in Differential Pair rule tables`, partialChanges: { createdPairs: [], rulesOverwritten: false, saved: false }, stateUncertain: false };",
        "  }",
        "  if (!allowLowerMin && typeof wRow.minValue === 'number' && w < wRow.minValue - 1e-4) {",
        "    return { ok: false, applied: false, stage: 'precheck_bounds', error: `Pre-check failed: width ${w}mm < existing minValue ${wRow.minValue}mm on layer key ${k}`, partialChanges: { createdPairs: [], rulesOverwritten: false, saved: false }, stateUncertain: false };",
        "  }",
        "  if (typeof wRow.maxValue === 'number' && w > wRow.maxValue + 1e-4) {",
        "    return { ok: false, applied: false, stage: 'precheck_bounds', error: `Pre-check failed: width ${w}mm > existing maxValue ${wRow.maxValue}mm on layer key ${k}`, partialChanges: { createdPairs: [], rulesOverwritten: false, saved: false }, stateUncertain: false };",
        "  }",
        "  if (!allowLowerMin && typeof sRow.minValue === 'number' && s < sRow.minValue - 1e-4) {",
        "    return { ok: false, applied: false, stage: 'precheck_bounds', error: `Pre-check failed: spacing ${s}mm < existing minValue ${sRow.minValue}mm on layer key ${k}`, partialChanges: { createdPairs: [], rulesOverwritten: false, saved: false }, stateUncertain: false };",
        "  }",
        "  if (typeof sRow.maxValue === 'number' && s > sRow.maxValue + 1e-4) {",
        "    return { ok: false, applied: false, stage: 'precheck_bounds', error: `Pre-check failed: spacing ${s}mm > existing maxValue ${sRow.maxValue}mm on layer key ${k}`, partialChanges: { createdPairs: [], rulesOverwritten: false, saved: false }, stateUncertain: false };",
        "  }",
        "}",
        "const partialChanges = { createdPairs: [], rulesOverwritten: false, saved: false };",
        "let stage = 'create_pairs';",
        "let stateUncertain = false;",
        "try {",
        "  for (const [name, netP, netN] of pairsToCreate) {",
        "    stage = `create_pair:${name}`;",
        "    stateUncertain = true;",
        "    const created = await eda.pcb_Drc.createDifferentialPair(name, netP, netN);",
        "    stateUncertain = false;",
        "    if (created !== true) {",
        "      return { ok: false, applied: false, stage, error: `createDifferentialPair failed for ${name}`, partialChanges, stateUncertain: false };",
        "    }",
        "    partialChanges.createdPairs.push(name);",
        "  }",
        "  for (const k of targetLayerKeys) {",
        "    const wRow = dp.strokeWidthTables.data[k];",
        "    const sRow = dp.diffPairSpacingTables.data[k];",
        "    if (allowLowerMin && typeof wRow.minValue === 'number' && w < wRow.minValue) wRow.minValue = w;",
        "    if (allowLowerMin && typeof sRow.minValue === 'number' && s < sRow.minValue) sRow.minValue = s;",
        "    wRow.defaultValue = w;",
        "    sRow.defaultValue = s;",
        "  }",
        "  dp.differentailPairLenTolerMax = tol;",
        "  stage = 'overwrite_rules';",
        "  stateUncertain = true;",
        "  const overwriteOk = await eda.pcb_Drc.overwriteCurrentRuleConfiguration(cfg);",
        "  stateUncertain = false;",
        "  if (overwriteOk !== true) {",
        "    return { ok: false, applied: false, stage, error: 'overwriteCurrentRuleConfiguration() did not return true', partialChanges, stateUncertain: false };",
        "  }",
        "  partialChanges.rulesOverwritten = true;",
        "  stage = 'readback_verify';",
        "  stateUncertain = true;",
        "  const verifyWrap = await eda.pcb_Drc.getCurrentRuleConfiguration();",
        "  const vDp = verifyWrap?.config?.Physics?.['Differential Pair']?.differentialPair?.form;",
        "  const vPairsRaw = await eda.pcb_Drc.getAllDifferentialPairs();",
        "  stateUncertain = false;",
        "  const vPairsList = Array.isArray(vPairsRaw) ? vPairsRaw : Object.values(vPairsRaw || {});",
        "  const vPairsMap = new Map();",
        "  for (const item of vPairsList) {",
        "    const nm = item?.name || item?.differentialPairName;",
        "    if (nm) vPairsMap.set(nm, item);",
        "  }",
        "  for (const [name, netP, netN] of pairs) {",
        "    const got = vPairsMap.get(name);",
        "    if (!got) return { ok: false, applied: false, stage, error: `Read-back failed: pair ${name} missing`, partialChanges, stateUncertain: false };",
        "    const gotP = got.positiveNet ?? got.positiveNetName;",
        "    const gotN = got.negativeNet ?? got.negativeNetName;",
        "    if (gotP !== netP || gotN !== netN) {",
        "      return { ok: false, applied: false, stage, error: `Read-back failed: pair ${name} nets mismatch (${gotP}/${gotN} vs ${netP}/${netN})`, partialChanges, stateUncertain: false };",
        "    }",
        "  }",
        "  for (const k of targetLayerKeys) {",
        "    const gotW = vDp?.strokeWidthTables?.data?.[k]?.defaultValue;",
        "    const gotS = vDp?.diffPairSpacingTables?.data?.[k]?.defaultValue;",
        "    if (typeof gotW !== 'number' || Math.abs(gotW - w) > 1e-3) {",
        "      return { ok: false, applied: false, stage, error: `Read-back width mismatch on layer key ${k}: expected ${w}, got ${gotW}`, partialChanges, stateUncertain: false };",
        "    }",
        "    if (typeof gotS !== 'number' || Math.abs(gotS - s) > 1e-3) {",
        "      return { ok: false, applied: false, stage, error: `Read-back spacing mismatch on layer key ${k}: expected ${s}, got ${gotS}`, partialChanges, stateUncertain: false };",
        "    }",
        "  }",
        "  for (const [snapKey, origVal] of Object.entries(untouchedSnapshot)) {",
        "    const [kind, k] = snapKey.split(':');",
        "    const curVal = kind === 'w' ? vDp?.strokeWidthTables?.data?.[k]?.defaultValue : vDp?.diffPairSpacingTables?.data?.[k]?.defaultValue;",
        "    if (curVal !== origVal) {",
        "      return { ok: false, applied: false, stage, error: `Read-back failed: non-target layer key ${k} unexpectedly changed (${origVal} -> ${curVal})`, partialChanges, stateUncertain: false };",
        "    }",
        "  }",
        "  const gotTol = vDp?.differentailPairLenTolerMax;",
        "  if (typeof gotTol !== 'number' || Math.abs(gotTol - tol) > 1e-3) {",
        "    return { ok: false, applied: false, stage, error: `Read-back tolerance mismatch: expected ${tol}, got ${gotTol}`, partialChanges, stateUncertain: false };",
        "  }",
        "  stage = 'save_document';",
        "  stateUncertain = true;",
        "  const saveOk = await eda.pcb_Document.save();",
        "  stateUncertain = false;",
        "  if (saveOk !== true) {",
        "    return { ok: false, applied: false, stage, error: `eda.pcb_Document.save() did not return true (got ${String(saveOk)})`, partialChanges, stateUncertain: false };",
        "  }",
        "  partialChanges.saved = true;",
        "  return { ok: true, applied: true, stage: 'done', verifiedWidthMm: w, verifiedSpacingMm: s, verifiedTolMm: tol, layerKeysUpdated: targetLayerKeys, pairsVerified: pairs.length, partialChanges, stateUncertain: false };",
        "} catch (err) {",
        "  return { ok: false, applied: false, stage, error: `Exception during ${stage}: ${String(err)}`, partialChanges, stateUncertain };",
        "}",
    ]
    return "\n".join(lines)


def strip_internal_fields(c: dict) -> dict:
    return {k: v for k, v in c.items() if not k.startswith("_")}


def main():
    p = argparse.ArgumentParser(description="JLCPCB / EasyEDA Pro V4 Impedance Estimator & Rule Generator")
    p.add_argument("--stackup", choices=sorted(JLCPCB_PRESETS.keys()), default="jlc-4l-3313", help="JLCPCB stackup preset")
    p.add_argument("--stackup-json", help="Path to JSON saved from eda.pcb_Layer.getCurrentPhysicalStackingConfiguration()")
    p.add_argument("--h-mm", type=float, help="Override primary dielectric height h1 (mm, > 0)")
    p.add_argument("--h2-mm", type=float, help="Second reference-plane dielectric height h2 (mm, > 0) for asymmetric stripline; defaults to h_mm")
    p.add_argument("--er", type=float, help="Override dielectric constant Er (> 1)")
    p.add_argument("--t-oz", type=float, help="Override copper weight in oz (> 0, 1oz=0.035mm)")
    p.add_argument("--mode", choices=["microstrip", "cpwg", "stripline"], help="Transmission line geometry")
    p.add_argument("--kind", choices=["diff", "single"], default="diff", help="Differential or single-ended")
    p.add_argument("--target", type=float, default=100.0, help="Target impedance in Ohms (> 0)")
    p.add_argument("--tol-pct", type=float, default=10.0, help="Allowed solver residual tolerance %% (>= 0, default 10%%)")
    p.add_argument("--w-mil", type=float, help="If set, run forward estimation for this trace width (mil, > 0)")
    p.add_argument("--s-mil", type=float, help="Intra-pair spacing S (mil); if omitted in solver mode, sweeps standard spacings")
    p.add_argument("--g-mil", type=float, help="Coplanar ground gap G (mil, > 0) for CPWG mode")
    p.add_argument("--tol-mil", type=float, default=5.0, help="Max intra-pair length skew tolerance (mil, >= 0) for EasyEDA rule")
    p.add_argument("--pairs", default="MIPI_CLK:MIPI_CLKP:MIPI_CLKN,MIPI_D0:MIPI_D0P:MIPI_D0N,MIPI_D1:MIPI_D1P:MIPI_D1N",
                   help="Comma-separated Name:NetP:NetN entries (strictly validated when --emit-easyeda-js is set)")
    p.add_argument("--layer-keys", default="1",
                   help="Comma-separated EasyEDA DRC layer table keys to update (default '1' for Top outer layer)")
    p.add_argument("--emit-easyeda-js", action="store_true",
                   help="Emit EasyEDA Pro V4 Bridge JS snippet (only when status=solved, in_range=true, and kind=diff)")
    p.add_argument("--allow-lower-min", action="store_true", help="Allow emitted JS to lower existing DRC minValue fab limits")
    p.add_argument("--json", action="store_true", help="Output result as JSON")
    args = p.parse_args()

    # Unified numeric input validation (reject NaN, +/-Infinity, and invalid ranges)
    for flag, val in [
        ("--target", args.target),
        ("--tol-pct", args.tol_pct),
        ("--tol-mil", args.tol_mil),
        ("--h-mm", args.h_mm),
        ("--h2-mm", args.h2_mm),
        ("--er", args.er),
        ("--t-oz", args.t_oz),
        ("--w-mil", args.w_mil),
        ("--s-mil", args.s_mil),
        ("--g-mil", args.g_mil),
    ]:
        if val is not None and not math.isfinite(val):
            fail_cli(f"{flag} must be finite (got {val})", args.json)

    if args.target <= 0:
        fail_cli(f"--target must be > 0 (got {args.target})", args.json)
    if args.tol_pct < 0:
        fail_cli(f"--tol-pct must be >= 0 (got {args.tol_pct})", args.json)
    if args.tol_mil < 0:
        fail_cli(f"--tol-mil must be >= 0 (got {args.tol_mil})", args.json)
    if args.h_mm is not None and args.h_mm <= 0:
        fail_cli(f"--h-mm must be > 0 (got {args.h_mm})", args.json)
    if args.h2_mm is not None and args.h2_mm <= 0:
        fail_cli(f"--h2-mm must be > 0 (got {args.h2_mm})", args.json)
    if args.er is not None and args.er <= 1.0:
        fail_cli(f"--er must be > 1.0 (got {args.er})", args.json)
    if args.t_oz is not None and args.t_oz <= 0:
        fail_cli(f"--t-oz must be > 0 (got {args.t_oz})", args.json)
    if args.w_mil is not None and args.w_mil <= 0:
        fail_cli(f"--w-mil must be > 0 (got {args.w_mil})", args.json)
    if args.g_mil is not None and args.g_mil <= 0:
        fail_cli(f"--g-mil must be > 0 (got {args.g_mil})", args.json)
    if args.s_mil is not None:
        if args.kind == "diff" and args.s_mil <= 0:
            fail_cli(f"--s-mil must be > 0 for differential mode (got {args.s_mil})", args.json)
        if args.kind == "single" and args.s_mil < 0:
            fail_cli(f"--s-mil must be >= 0 (got {args.s_mil})", args.json)

    if args.kind == "single" and args.emit_easyeda_js:
        fail_cli(
            "--emit-easyeda-js is only supported for differential pairs (--kind diff); single-ended rules must not write MIPI Differential Pair rules.",
            args.json,
            extra={"status": "rejected"},
        )

    parsed_pairs = []
    layer_keys = []
    if args.emit_easyeda_js:
        try:
            parsed_pairs = parse_pairs_strict(args.pairs)
            layer_keys = parse_layer_keys_strict(args.layer_keys)
        except ValueError as e:
            fail_cli(str(e), args.json, extra={"status": "invalid_input"})

    base_source = "stackup_json" if args.stackup_json else f"preset:{args.stackup}"
    try:
        spec = parse_easyeda_stackup_json(args.stackup_json) if args.stackup_json else dict(JLCPCB_PRESETS[args.stackup])
    except Exception as e:
        fail_cli(f"Failed to load stackup: {e}", args.json)

    param_sources = {
        "h_mm": base_source,
        "er": base_source,
        "t_mm": base_source,
        "soldermask": f"assumed_default (t={SOLDERMASK_T_MM}mm, er={SOLDERMASK_ER})",
    }
    overrides = []
    if args.h_mm is not None:
        spec["h_mm"] = args.h_mm
        param_sources["h_mm"] = "cli_override"
        overrides.append(f"h={args.h_mm}mm")
    if args.er is not None:
        spec["er"] = args.er
        param_sources["er"] = "cli_override"
        overrides.append(f"Er={args.er}")
    if args.t_oz is not None:
        spec["t_mm"] = round(args.t_oz * 0.035, 4)
        param_sources["t_mm"] = "cli_override"
        overrides.append(f"t={args.t_oz}oz")
    if args.h2_mm is not None:
        spec["h2_mm"] = args.h2_mm
        param_sources["h2_mm"] = "cli_override"
        overrides.append(f"h2={args.h2_mm}mm")
    if overrides:
        spec["desc"] = f"{spec['desc']} [OVERRIDDEN: {', '.join(overrides)}]"

    mode = args.mode or spec["default_mode"]
    g_mil = args.g_mil if args.g_mil is not None else spec["default_g_mil"]
    h2_mm = None
    if mode == "stripline":
        if "h2_mm" in spec and spec["h2_mm"] is not None:
            h2_mm = spec["h2_mm"]
            if "h2_mm" not in param_sources:
                param_sources["h2_mm"] = base_source
        else:
            h2_mm = spec["h_mm"]
            param_sources["h2_mm"] = f"symmetric_from_h_mm ({param_sources['h_mm']})"
        param_sources["soldermask"] = "not_applicable (inner stripline)"

    # Validate final merged stackup parameters (covers values loaded from --stackup-json too)
    if not math.isfinite(spec["h_mm"]) or spec["h_mm"] <= 0:
        fail_cli(f"Effective h_mm must be finite and > 0 (got {spec['h_mm']})", args.json)
    if h2_mm is not None and (not math.isfinite(h2_mm) or h2_mm <= 0):
        fail_cli(f"Effective h2_mm must be finite and > 0 (got {h2_mm})", args.json)
    if not math.isfinite(spec["er"]) or spec["er"] <= 1.0:
        fail_cli(f"Effective er must be finite and > 1.0 (got {spec['er']})", args.json)
    if not math.isfinite(spec["t_mm"]) or spec["t_mm"] <= 0:
        fail_cli(f"Effective t_mm must be finite and > 0 (got {spec['t_mm']})", args.json)
    if not math.isfinite(g_mil) or g_mil <= 0:
        fail_cli(f"Effective g_mil must be finite and > 0 (got {g_mil})", args.json)

    effective_params = {
        "h_mm": spec["h_mm"],
        "h2_mm": h2_mm,
        "er": spec["er"],
        "t_mm": spec["t_mm"],
        "soldermask_t_mm": 0.0 if mode == "stripline" else SOLDERMASK_T_MM,
        "soldermask_er": None if mode == "stripline" else SOLDERMASK_ER,
        "signal_layer": spec["signal_layer"],
        "reference_layer": spec["reference_layer"],
        "model": f"{mode}_{args.kind}",
    }

    if args.w_mil is not None:
        s_mil = args.s_mil if args.s_mil is not None else (6.0 if args.kind == "diff" else 0.0)
        res = eval_impedance(mode, args.kind, args.w_mil, s_mil, g_mil, spec["h_mm"], spec["t_mm"], spec["er"], h2_mm=h2_mm)
        raw_residual_pct = (res["primary"] - args.target) / args.target * 100.0
        validity = check_model_validity(mode, args.kind, args.w_mil, s_mil, g_mil, spec["h_mm"], spec["er"], h2_mm=h2_mm)
        within_tol = abs(raw_residual_pct) <= args.tol_pct
        if within_tol and validity["in_range"]:
            fwd_status = "solved"
        elif within_tol and not validity["in_range"]:
            fwd_status = "out_of_model_range"
        else:
            fwd_status = "out_of_tolerance"
        out = {
            "status": fwd_status,
            "stackup": spec["desc"],
            "effective_params": effective_params,
            "param_sources": param_sources,
            "model_validity": validity,
            "target_ohm": args.target,
            "tol_pct": args.tol_pct,
            "w_mil": args.w_mil,
            "s_mil": s_mil,
            "g_mil": g_mil,
            "z_ohm": round(res["primary"], 2),
            "solver_residual_pct": round(raw_residual_pct, 2),
            "details": {k: round(v, 2) for k, v in res.items() if k != "primary"},
            "easyeda_js": None,
        }
        if args.emit_easyeda_js and fwd_status == "solved":
            out["easyeda_js"] = emit_easyeda_rule_js(
                round(args.w_mil * MIL_TO_MM, 4),
                round(s_mil * MIL_TO_MM, 4),
                args.tol_mil * MIL_TO_MM,
                parsed_pairs,
                layer_keys,
                allow_lower_min=args.allow_lower_min,
            )
        if args.json:
            print(json.dumps(out, indent=2, ensure_ascii=False))
        else:
            print(f"[{spec['desc']}] mode={mode} ({args.kind}) | status={fwd_status}")
            h_disp = f"h1={spec['h_mm']}mm, h2={h2_mm}mm" if mode == "stripline" else f"h={spec['h_mm']}mm"
            print(f"  Effective: {h_disp}, Er={spec['er']}, t={spec['t_mm']}mm | Ref: {spec['reference_layer']}")
            print(f"  W={args.w_mil:.2f} mil ({args.w_mil*MIL_TO_MM:.4f} mm), S={s_mil:.2f} mil, G={g_mil:.2f} mil")
            print(f"  Estimated Z = {out['z_ohm']:.2f} Ohm (target {args.target:.1f} Ohm, solver residual {raw_residual_pct:+.2f}%)")
            if validity["warnings"]:
                print(f"  Model warnings: {'; '.join(validity['warnings'])}")
            if out["easyeda_js"]:
                print("\n--- EasyEDA Pro V4 Bridge JS ---")
                print(out["easyeda_js"])
        if args.emit_easyeda_js and fwd_status != "solved":
            sys.exit(2)
        return

    spacings = [args.s_mil] if args.s_mil is not None else ([5.0, 6.0, 7.0, 8.0] if spec["layers"] >= 4 else [5.0, 6.0, 8.0, 10.0])
    if args.kind == "single":
        spacings = [0.0]

    candidates = []
    for s in spacings:
        if args.kind == "diff" and s < spec["min_s_mil"]:
            continue
        candidates.append(
            solve_width_for_target(
                args.target,
                mode,
                args.kind,
                s,
                g_mil,
                spec["h_mm"],
                spec["t_mm"],
                spec["er"],
                spec["min_w_mil"],
                h2_mm=h2_mm,
            )
        )

    if not candidates:
        fail_cli(f"No candidate spacing satisfies fab minimum min_s={spec['min_s_mil']} mil.", args.json)

    # Candidate selection priority:
    # 1. Satisfies BOTH model validity (in_range) AND target tolerance (unrounded)
    # 2. Satisfies target tolerance (even if out of model range, kept for analysis only)
    # 3. Closest residual + practical routing width (4~12 mil)
    def score(c):
        raw_abs = abs(c["_raw_residual_pct"])
        within_tol = raw_abs <= args.tol_pct
        in_range = c["model_validity"]["in_range"]
        tier = 0 if (within_tol and in_range) else (1 if within_tol else (2 if in_range else 3))
        w_pen = 0.0 if 4.0 <= c["w_mil"] <= 12.0 else abs(c["w_mil"] - 8.0) * 0.5
        return (tier, raw_abs + w_pen)

    best = min(candidates, key=score)
    status, reason, adjustments = classify_solution(best, args.target, args.tol_pct, mode, spec)

    can_emit = args.emit_easyeda_js and status == "solved" and best["model_validity"]["in_range"]
    out = {
        "status": status,
        "stackup": spec["desc"],
        "effective_params": effective_params,
        "param_sources": param_sources,
        "target_ohm": args.target,
        "tol_pct": args.tol_pct,
        "recommended": strip_internal_fields(best),
        "candidates": [strip_internal_fields(c) for c in candidates],
        "reason": reason,
        "suggested_adjustments": adjustments,
        "easyeda_js": None,
    }
    if can_emit:
        out["easyeda_js"] = emit_easyeda_rule_js(
            best["w_mm"],
            best["s_mm"],
            args.tol_mil * MIL_TO_MM,
            parsed_pairs,
            layer_keys,
            allow_lower_min=args.allow_lower_min,
        )

    if args.json:
        print(json.dumps(out, indent=2, ensure_ascii=False))
    else:
        print(f"=== {spec['desc']} | mode={mode} | target={args.target:.1f} Ohm ±{args.tol_pct:.1f}% ({args.kind}) | status={status} ===")
        h_disp = f"h1={spec['h_mm']}mm, h2={h2_mm}mm" if mode == "stripline" else f"h={spec['h_mm']}mm"
        print(f"  Effective: {h_disp}, Er={spec['er']}, t={spec['t_mm']}mm | Ref: {spec['reference_layer']}")
        for c in candidates:
            mark = " <-- RECOMMENDED" if c is best else ""
            flags = []
            if c["clamped"]:
                flags.append(f"CLAMPED:{c['clamped']}")
            if not c["model_validity"]["in_range"]:
                flags.append("OUT_OF_MODEL_RANGE")
            flag_str = f" [{' | '.join(flags)}]" if flags else ""
            print(
                f"  W={c['w_mil']:5.1f} mil ({c['w_mm']:.4f} mm) | S={c['s_mil']:4.1f} mil ({c['s_mm']:.4f} mm) "
                f"| G={c['g_mil']:4.1f} mil => Z={c['z_ohm']:6.2f} Ohm (residual {c['solver_residual_pct']:+.2f}%){flag_str}{mark}"
            )
        if best["model_validity"]["warnings"]:
            print(f"  Model warnings (recommended): {'; '.join(best['model_validity']['warnings'])}")
        if reason:
            print(f"  [!] {reason}")
            for adj in adjustments:
                print(f"      - {adj}")
        if out["easyeda_js"]:
            print("\n--- EasyEDA Pro V4 Bridge JS ---")
            print(out["easyeda_js"])

    if args.emit_easyeda_js and not can_emit:
        sys.exit(2)


if __name__ == "__main__":
    main()
