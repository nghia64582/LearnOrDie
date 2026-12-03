"""Manual popsicle-stick frame designer: data model, JSON and validation.

Pure python (no Tk). Units are mm. The frame origin is its bottom-left
corner, X to the right, Y up.

Model
-----
* Point: a named position. ``x``/``y`` are offsets from the edge named by
  ``x_ref`` ("left" | "right") and ``y_ref`` ("bottom" | "top"), so a
  point anchored to the right/top edge follows when the frame is resized.
* Stick: placed by two points (``start``/``end``). They are the centres of
  the two rounded caps (cap radius R = W/2 + 1 = 6 on a 10 mm stick), so
  the cut piece is ``|end - start| + 2R`` long and must fit the usable
  stick length (stock 114 - width 10 = 104 mm). Every stick has a layer
  (1-3) so sticks that cross must lie in different layers.
* Hole: drilled in one stick, either at a point (``point``: hole follows
  that point) or at ``offset`` mm along the stick axis from ``start``.
  Holes of different sticks at the same position form a pin.

JSON: ``{"schema": "laserctrl.stick_frame", "version": 1, ...}`` - see
``FrameDesign.to_dict``. Loaders accept any version <= SCHEMA_VERSION.
"""

from __future__ import annotations

import copy
import json
import math
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

SCHEMA_NAME = "laserctrl.stick_frame"
SCHEMA_VERSION = 1

DEFAULT_STOCK_LENGTH = 114.0
DEFAULT_WIDTH = 10.0
DEFAULT_CAP_RADIUS = 6.0
DEFAULT_HOLE_DIAMETER = 3.0
LAYERS = (1, 2, 3)

PIN_TOL = 0.05          # holes closer than this are the same pin (mm)
MIN_CLEARANCE = 1.0     # same-layer sticks closer than this -> warning
COLLISION_DEPTH = 0.01  # overlap deeper than this -> collision error
HOLE_WALL = 1.0         # min wood between hole edge and stick edge/end
ARC_SEGMENTS = 10

X_REFS = ("left", "right")
Y_REFS = ("bottom", "top")

Vec = Tuple[float, float]


# ---------------------------------------------------------------------------
# Data classes
# ---------------------------------------------------------------------------

@dataclass
class Point:
    id: str
    x: float = 0.0
    y: float = 0.0
    x_ref: str = "left"
    y_ref: str = "bottom"


@dataclass
class Hole:
    id: str
    offset: Optional[float] = None   # mm along the axis from start
    point: Optional[str] = None      # or: at this point
    diameter: float = DEFAULT_HOLE_DIAMETER

    @property
    def radius(self) -> float:
        return self.diameter / 2.0


@dataclass
class Stick:
    id: str
    start: str
    end: str
    layer: int = 1
    width: float = DEFAULT_WIDTH
    cap_radius: float = DEFAULT_CAP_RADIUS
    holes: List[Hole] = field(default_factory=list)
    label: str = ""


@dataclass
class Issue:
    level: str                       # "error" | "warning" | "info"
    code: str
    message: str
    refs: List[Tuple] = field(default_factory=list)   # ("stick", id) ...

    def __str__(self):
        return f"{self.level.upper()}: {self.message}"


@dataclass
class Pin:
    pos: Vec
    holes: List[Tuple[str, str]]     # (stick id, hole id)

    @property
    def sticks(self) -> List[str]:
        out = []
        for s, _ in self.holes:
            if s not in out:
                out.append(s)
        return out


# ---------------------------------------------------------------------------
# Small geometry helpers
# ---------------------------------------------------------------------------

def _sub(a: Vec, b: Vec) -> Vec:
    return (a[0] - b[0], a[1] - b[1])


def _dot(a: Vec, b: Vec) -> float:
    return a[0] * b[0] + a[1] * b[1]


def _dist(a: Vec, b: Vec) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _seg_point_dist(p: Vec, a: Vec, b: Vec) -> float:
    ab = _sub(b, a)
    L2 = _dot(ab, ab)
    if L2 <= 0:
        return _dist(p, a)
    t = max(0.0, min(1.0, _dot(_sub(p, a), ab) / L2))
    return _dist(p, (a[0] + ab[0] * t, a[1] + ab[1] * t))


def _seg_seg_dist(a: Vec, b: Vec, c: Vec, d: Vec) -> float:
    return min(_seg_point_dist(a, c, d), _seg_point_dist(b, c, d),
               _seg_point_dist(c, a, b), _seg_point_dist(d, a, b))


def convex_overlap_depth(P: Sequence[Vec], Q: Sequence[Vec]) -> float:
    """Separating-axis test. >0: penetration depth; <=0: separated."""
    depth = float("inf")
    for poly in (P, Q):
        n = len(poly)
        for i in range(n):
            a, b = poly[i], poly[(i + 1) % n]
            ax = (-(b[1] - a[1]), b[0] - a[0])
            L = math.hypot(*ax)
            if L < 1e-12:
                continue
            ax = (ax[0] / L, ax[1] / L)
            pa = [_dot(v, ax) for v in P]
            qa = [_dot(v, ax) for v in Q]
            ov = min(max(pa), max(qa)) - max(min(pa), min(qa))
            if ov <= 0:
                return ov
            depth = min(depth, ov)
    return depth


def convex_distance(P: Sequence[Vec], Q: Sequence[Vec]) -> float:
    """Distance between two convex polygons (0 if they overlap)."""
    if convex_overlap_depth(P, Q) > 0:
        return 0.0
    best = float("inf")
    for i in range(len(P)):
        a, b = P[i], P[(i + 1) % len(P)]
        for j in range(len(Q)):
            best = min(best, _seg_seg_dist(a, b, Q[j], Q[(j + 1) % len(Q)]))
    return best


def point_in_convex(p: Vec, poly: Sequence[Vec], margin: float = 0.0) -> bool:
    """True if p lies inside the convex polygon, at least `margin` from its edges."""
    sign = 0
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        e = _sub(b, a)
        L = math.hypot(*e)
        if L < 1e-12:
            continue
        cr = (e[0] * (p[1] - a[1]) - e[1] * (p[0] - a[0])) / L
        if abs(cr) < 1e-12:
            cr = 0.0
        s = 1 if cr > 0 else (-1 if cr < 0 else 0)
        if s == 0:
            if margin > 0:
                return False
            continue
        if sign == 0:
            sign = s
        elif s != sign:
            return False
        if abs(cr) < margin:
            return False
    return True


def matrix_rank(rows: List[List[float]], tol: float = 1e-9) -> int:
    """Rank by Gaussian elimination with partial pivoting (no numpy)."""
    m = [list(r) for r in rows]
    if not m:
        return 0
    ncol = len(m[0])
    rank = 0
    for c in range(ncol):
        piv = max(range(rank, len(m)), key=lambda r: abs(m[r][c]), default=None)
        if piv is None or abs(m[piv][c]) < tol:
            continue
        m[rank], m[piv] = m[piv], m[rank]
        pv = m[rank][c]
        for r in range(len(m)):
            if r != rank and abs(m[r][c]) > 0:
                f = m[r][c] / pv
                row = m[rank]
                m[r] = [x - f * y for x, y in zip(m[r], row)]
        rank += 1
        if rank == len(m):
            break
    return rank


# ---------------------------------------------------------------------------
# Design
# ---------------------------------------------------------------------------

class FrameDesign:
    def __init__(self, width: float = 300.0, height: float = 60.0,
                 stock_length: float = DEFAULT_STOCK_LENGTH, name: str = ""):
        self.width = float(width)
        self.height = float(height)
        self.stock_length = float(stock_length)
        self.name = name
        self.points: Dict[str, Point] = {}
        self.sticks: Dict[str, Stick] = {}

    # ---- ids ----------------------------------------------------------
    def _next_id(self, prefix: str, used) -> str:
        n = 0
        for k in used:
            if k.startswith(prefix) and k[len(prefix):].isdigit():
                n = max(n, int(k[len(prefix):]))
        return f"{prefix}{n + 1}"

    def _all_hole_ids(self):
        return [h.id for s in self.sticks.values() for h in s.holes]

    # ---- points -------------------------------------------------------
    def point_xy(self, pid: str) -> Vec:
        p = self.points[pid]
        x = p.x if p.x_ref == "left" else self.width - p.x
        y = p.y if p.y_ref == "bottom" else self.height - p.y
        return (x, y)

    def set_point_xy(self, pid: str, x: float, y: float,
                     x_ref: Optional[str] = None, y_ref: Optional[str] = None) -> None:
        p = self.points[pid]
        if x_ref is not None:
            if x_ref not in X_REFS:
                raise ValueError(f"x_ref must be one of {X_REFS}")
            p.x_ref = x_ref
        if y_ref is not None:
            if y_ref not in Y_REFS:
                raise ValueError(f"y_ref must be one of {Y_REFS}")
            p.y_ref = y_ref
        p.x = float(x) if p.x_ref == "left" else self.width - float(x)
        p.y = float(y) if p.y_ref == "bottom" else self.height - float(y)

    def add_point(self, x: float, y: float, x_ref: str = "left", y_ref: str = "bottom",
                  pid: Optional[str] = None) -> str:
        """Add a point at world (x, y); refs choose the edge it follows."""
        pid = pid or self._next_id("P", self.points)
        if pid in self.points:
            raise ValueError(f"Point {pid} already exists")
        self.points[pid] = Point(pid)
        self.set_point_xy(pid, x, y, x_ref, y_ref)
        return pid

    def find_point(self, x: float, y: float, tol: float = PIN_TOL) -> Optional[str]:
        best, bd = None, tol
        for pid in self.points:
            d = _dist(self.point_xy(pid), (x, y))
            if d <= bd:
                best, bd = pid, d
        return best

    def point_users(self, pid: str) -> Tuple[List[str], List[Tuple[str, str]]]:
        sticks = [s.id for s in self.sticks.values() if pid in (s.start, s.end)]
        holes = [(s.id, h.id) for s in self.sticks.values() for h in s.holes if h.point == pid]
        return sticks, holes

    def remove_point(self, pid: str) -> None:
        """Remove a point, the sticks placed on it and holes bound to it."""
        sticks, holes = self.point_users(pid)
        for sid in sticks:
            self.sticks.pop(sid, None)
        for sid, hid in holes:
            if sid in self.sticks:
                self.remove_hole(sid, hid)
        self.points.pop(pid, None)

    def prune_points(self) -> None:
        """Drop points nothing refers to."""
        for pid in list(self.points):
            s, h = self.point_users(pid)
            if not s and not h:
                del self.points[pid]

    # ---- sticks -------------------------------------------------------
    def add_stick(self, start: str, end: str, layer: int = 1, width: float = DEFAULT_WIDTH,
                  cap_radius: float = DEFAULT_CAP_RADIUS, label: str = "",
                  sid: Optional[str] = None) -> str:
        for p in (start, end):
            if p not in self.points:
                raise ValueError(f"Unknown point {p}")
        if start == end:
            raise ValueError("A stick needs two different points")
        if int(layer) not in LAYERS:
            raise ValueError(f"Layer must be one of {LAYERS}")
        sid = sid or self._next_id("S", self.sticks)
        if sid in self.sticks:
            raise ValueError(f"Stick {sid} already exists")
        self.sticks[sid] = Stick(sid, start, end, int(layer), float(width), float(cap_radius),
                                 [], label)
        return sid

    def remove_stick(self, sid: str, prune: bool = True) -> None:
        self.sticks.pop(sid, None)
        if prune:
            self.prune_points()

    def axis(self, sid: str) -> Tuple[Vec, Vec, Vec, float]:
        """(start, end, unit direction, axis length) of a stick."""
        s = self.sticks[sid]
        a, b = self.point_xy(s.start), self.point_xy(s.end)
        d = _dist(a, b)
        u = ((b[0] - a[0]) / d, (b[1] - a[1]) / d) if d > 1e-12 else (1.0, 0.0)
        return a, b, u, d

    def stick_length(self, sid: str) -> float:
        """Cut piece length: axis + both caps."""
        return self.axis(sid)[3] + 2.0 * self.sticks[sid].cap_radius

    @property
    def usable_length(self) -> float:
        return self.stock_length - DEFAULT_WIDTH

    def max_span(self, sid: str) -> float:
        return self.usable_length - 2.0 * self.sticks[sid].cap_radius

    def stick_polygon(self, sid: str, segments: int = ARC_SEGMENTS) -> List[Vec]:
        """Convex outline: body of width W, caps of radius R around start/end
        clipped to the stick width (R > W/2 gives the flatter laser cap)."""
        s = self.sticks[sid]
        a, b, u, _ = self.axis(sid)
        n = (-u[1], u[0])
        h = s.width / 2.0
        R = max(s.cap_radius, 1e-6)
        alpha = math.asin(min(1.0, h / R))
        pts: List[Vec] = []

        def arc(c: Vec, th0: float, th1: float):
            for i in range(segments + 1):
                th = th0 + (th1 - th0) * i / segments
                cx, sn = math.cos(th), math.sin(th)
                pts.append((c[0] + R * (cx * u[0] + sn * n[0]),
                            c[1] + R * (cx * u[1] + sn * n[1])))

        arc(b, -alpha, alpha)                       # end cap, -n side to +n side
        arc(a, math.pi - alpha, math.pi + alpha)    # start cap, +n side to -n side
        return pts

    # ---- holes --------------------------------------------------------
    def add_hole(self, sid: str, offset: Optional[float] = None, point: Optional[str] = None,
                 diameter: float = DEFAULT_HOLE_DIAMETER, hid: Optional[str] = None) -> str:
        if (offset is None) == (point is None):
            raise ValueError("A hole needs either an offset or a point")
        if point is not None and point not in self.points:
            raise ValueError(f"Unknown point {point}")
        hid = hid or self._next_id("H", self._all_hole_ids())
        if hid in self._all_hole_ids():
            raise ValueError(f"Hole {hid} already exists")
        self.sticks[sid].holes.append(
            Hole(hid, None if offset is None else float(offset), point, float(diameter)))
        return hid

    def get_hole(self, sid: str, hid: str) -> Hole:
        for h in self.sticks[sid].holes:
            if h.id == hid:
                return h
        raise KeyError(hid)

    def find_hole(self, hid: str) -> Optional[Tuple[str, Hole]]:
        for s in self.sticks.values():
            for h in s.holes:
                if h.id == hid:
                    return s.id, h
        return None

    def remove_hole(self, sid: str, hid: str, prune: bool = True) -> None:
        s = self.sticks[sid]
        s.holes = [h for h in s.holes if h.id != hid]
        if prune:
            self.prune_points()

    def hole_xy(self, sid: str, hole: Hole) -> Vec:
        if hole.point is not None:
            return self.point_xy(hole.point)
        a, _, u, _ = self.axis(sid)
        return (a[0] + u[0] * hole.offset, a[1] + u[1] * hole.offset)

    def hole_local(self, sid: str, hole: Hole) -> Tuple[float, float]:
        """(t along axis from start, signed distance from the axis)."""
        a, _, u, _ = self.axis(sid)
        p = _sub(self.hole_xy(sid, hole), a)
        return _dot(p, u), p[0] * -u[1] + p[1] * u[0]

    # ---- frame --------------------------------------------------------
    def resize(self, width: float, height: float) -> None:
        if width <= 0 or height <= 0:
            raise ValueError("Frame size must be positive")
        self.width, self.height = float(width), float(height)

    # ---- pins ---------------------------------------------------------
    def pins(self) -> List[Pin]:
        out: List[Pin] = []
        for s in self.sticks.values():
            for h in s.holes:
                p = self.hole_xy(s.id, h)
                for pin in out:
                    if _dist(pin.pos, p) <= PIN_TOL:
                        pin.holes.append((s.id, h.id))
                        break
                else:
                    out.append(Pin(p, [(s.id, h.id)]))
        return out

    # ---- rigidity (body-bar, for phase 2) ------------------------------
    def rigidity(self) -> Tuple[int, int]:
        """(rank, needed). Each stick is a rigid body (3 DOF); every pin ties
        its sticks pairwise (2 rows). Rigid when rank == 3*N - 3."""
        ids = list(self.sticks)
        idx = {s: i for i, s in enumerate(ids)}
        n = 3 * len(ids)
        if len(ids) < 2:
            return 0, 0
        cen = {}
        for s in ids:
            a, b, _, _ = self.axis(s)
            cen[s] = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        rows = []
        for pin in self.pins():
            st = pin.sticks
            for other in st[1:]:
                for comp in (0, 1):
                    row = [0.0] * n
                    for s, sign in ((st[0], 1.0), (other, -1.0)):
                        k = 3 * idx[s]
                        rx, ry = pin.pos[0] - cen[s][0], pin.pos[1] - cen[s][1]
                        row[k + comp] += sign
                        row[k + 2] += sign * (-ry if comp == 0 else rx)
                    rows.append(row)
        return matrix_rank(rows), n - 3

    # ---- validation ---------------------------------------------------
    def validate(self) -> List[Issue]:
        issues: List[Issue] = []
        E = lambda code, msg, refs: issues.append(Issue("error", code, msg, refs))
        W = lambda code, msg, refs: issues.append(Issue("warning", code, msg, refs))
        polys: Dict[str, List[Vec]] = {}
        for s in self.sticks.values():
            ref = [("stick", s.id)]
            if s.start not in self.points or s.end not in self.points:
                E("missing_point", f"{s.id}: start/end point missing", ref)
                continue
            if s.layer not in LAYERS:
                E("layer", f"{s.id}: layer {s.layer} not in {LAYERS}", ref)
            _, _, _, d = self.axis(s.id)
            if d < 1e-6:
                E("zero_length", f"{s.id}: start and end are the same place", ref)
                continue
            polys[s.id] = self.stick_polygon(s.id)
            L = self.stick_length(s.id)
            if L > self.usable_length + 1e-6:
                E("too_long", f"{s.id}: length {L:.1f} > {self.usable_length:g} mm "
                              f"(axis {d:.1f} > {self.max_span(s.id):g})", ref)
            ts = []
            for h in s.holes:
                href = [("hole", s.id, h.id)]
                if h.point is not None and h.point not in self.points:
                    E("missing_point", f"{s.id}/{h.id}: point {h.point} missing", href)
                    continue
                t, off = self.hole_local(s.id, h)
                ts.append((t, h))
                r = h.radius
                # along the axis: hole centre should sit within the cap centres
                end_gap = min(t, d - t)          # <0: beyond a cap centre
                to_end = end_gap + s.cap_radius  # hole centre -> physical end
                if to_end - r < HOLE_WALL - 1e-9:
                    E("hole_outside", f"{s.id}/{h.id}: hole is {to_end:.1f} mm from the stick end "
                                      f"(min {r + HOLE_WALL:g})", href)
                elif end_gap < -1e-6:
                    W("hole_near_end", f"{s.id}/{h.id}: hole {to_end:.1f} mm from the end, "
                                       f"closer than the cap radius {s.cap_radius:g}", href)
                if abs(off) + r > s.width / 2.0 - 1e-9:
                    E("hole_outside", f"{s.id}/{h.id}: hole is {abs(off):.1f} mm off the axis "
                                      f"and breaks the edge", href)
                elif abs(off) > 0.5 and abs(off) + r > s.width / 2.0 - HOLE_WALL:
                    W("hole_off_axis", f"{s.id}/{h.id}: hole {abs(off):.1f} mm off the axis, "
                                       f"wall under {HOLE_WALL:g} mm", href)
            ts.sort(key=lambda x: x[0])
            for (t1, h1), (t2, h2) in zip(ts, ts[1:]):
                p1, p2 = self.hole_xy(s.id, h1), self.hole_xy(s.id, h2)
                gap = _dist(p1, p2) - h1.radius - h2.radius
                if gap < HOLE_WALL - 1e-9:
                    E("holes_overlap", f"{s.id}: holes {h1.id}/{h2.id} only {max(gap, 0):.1f} mm apart",
                      [("hole", s.id, h1.id), ("hole", s.id, h2.id)])
            if len(ts) >= 2:
                span = ts[-1][0] - ts[0][0]
                if span > self.max_span(s.id) + 1e-6:
                    E("hole_span", f"{s.id}: hole span {span:.1f} > {self.max_span(s.id):g} mm", ref)

        # same-layer collisions / clearance
        ids = list(polys)
        for i in range(len(ids)):
            for j in range(i + 1, len(ids)):
                a, b = self.sticks[ids[i]], self.sticks[ids[j]]
                if a.layer != b.layer:
                    continue
                P, Q = polys[a.id], polys[b.id]
                if not _bbox_near(P, Q, MIN_CLEARANCE):
                    continue
                depth = convex_overlap_depth(P, Q)
                refs = [("stick", a.id), ("stick", b.id)]
                if depth > COLLISION_DEPTH:
                    E("collision", f"{a.id} and {b.id} overlap on layer {a.layer}", refs)
                else:
                    dd = convex_distance(P, Q)
                    if dd < MIN_CLEARANCE - 1e-9:
                        W("clearance", f"{a.id} and {b.id}: only {dd:.2f} mm apart on layer {a.layer}", refs)

        # pins
        pins = self.pins()
        pin_of = {}
        for pin in pins:
            for sid, hid in pin.holes:
                pin_of[(sid, hid)] = pin
            st = pin.sticks
            refs = [("hole", s, h) for s, h in pin.holes]
            where = f"({pin.pos[0]:.1f}, {pin.pos[1]:.1f})"
            if len(pin.holes) != len(st):
                E("duplicate_hole", f"Two holes of one stick at {where}", refs)
            if len(st) == 1:
                W("pin_single", f"Hole {pin.holes[0][1]} on {st[0]} at {where} is not shared (pin joins 1 stick)", refs)
            elif len(st) > 2:
                W("pin_many", f"Pin at {where} joins {len(st)} sticks ({', '.join(st)})", refs)
            if len(st) >= 2:
                layers = sorted(self.sticks[s].layer for s in st)
                if len(set(layers)) != len(layers):
                    E("pin_same_layer", f"Pin at {where} joins sticks on the same layer", refs)
                elif layers[-1] - layers[0] > len(layers) - 1:
                    W("pin_gap", f"Pin at {where} skips a layer (L{layers[0]}-L{layers[-1]}): needs a spacer", refs)

        # holes covered by a stick on another layer without a matching hole
        for s in self.sticks.values():
            if s.id not in polys:
                continue
            for h in s.holes:
                if h.point is not None and h.point not in self.points:
                    continue
                p = self.hole_xy(s.id, h)
                pin = pin_of.get((s.id, h.id))
                for o in self.sticks.values():
                    if o.id == s.id or o.layer == s.layer or o.id not in polys:
                        continue
                    if pin is not None and o.id in pin.sticks:
                        continue
                    if point_in_convex(p, polys[o.id], margin=-h.radius) or \
                            _circle_hits_poly(p, h.radius, polys[o.id]):
                        W("hole_blocked", f"{s.id}/{h.id} is covered by {o.id} (layer {o.layer}) "
                                          f"which has no matching hole", [("hole", s.id, h.id), ("stick", o.id)])
        return issues

    def summary(self) -> Dict[str, object]:
        lengths = {sid: round(self.stick_length(sid), 2) for sid in self.sticks}
        rank, need = self.rigidity()
        pins = [p for p in self.pins() if len(p.sticks) >= 2]
        return dict(sticks=len(self.sticks), holes=len(self._all_hole_ids()), pins=len(pins),
                    layers=sorted({s.layer for s in self.sticks.values()}),
                    lengths=lengths, rigid=(need > 0 and rank == need), dof=need - rank)

    # ---- Small parts export --------------------------------------------
    def to_parts(self):
        """One Small parts piece per stick (both caps rounded, holes from the
        bottom end = start cap)."""
        from engraver_ctrl.cut_plan_builder import Part
        parts = []
        for s in self.sticks.values():
            R = s.cap_radius
            holes = sorted(round(self.hole_local(s.id, h)[0] + R, 3) for h in s.holes)
            parts.append(Part(length=round(self.stick_length(s.id), 3), is_cut_down=True,
                              is_cut_up=True, hole_centers=holes, label=s.label or s.id, qty=1))
        return parts

    # ---- JSON ---------------------------------------------------------
    def to_dict(self) -> dict:
        return {
            "schema": SCHEMA_NAME,
            "version": SCHEMA_VERSION,
            "name": self.name,
            "units": "mm",
            "frame": {"width": self.width, "height": self.height},
            "stock": {"length": self.stock_length},
            "points": [
                {"id": p.id, "x": p.x, "y": p.y, "x_ref": p.x_ref, "y_ref": p.y_ref}
                for p in self.points.values()
            ],
            "sticks": [
                {
                    "id": s.id, "label": s.label, "start": s.start, "end": s.end,
                    "layer": s.layer, "width": s.width, "cap_radius": s.cap_radius,
                    "holes": [_hole_dict(h) for h in s.holes],
                }
                for s in self.sticks.values()
            ],
        }

    @classmethod
    def from_dict(cls, data: dict) -> "FrameDesign":
        if not isinstance(data, dict):
            raise ValueError("Design file must contain a JSON object")
        if data.get("schema", SCHEMA_NAME) != SCHEMA_NAME:
            raise ValueError(f"Not a stick frame design (schema {data.get('schema')!r})")
        version = int(data.get("version", 1))
        if version > SCHEMA_VERSION:
            raise ValueError(f"Design version {version} is newer than this app ({SCHEMA_VERSION})")
        data = migrate(data, version)
        fr = data.get("frame", {})
        d = cls(fr.get("width", 300.0), fr.get("height", 60.0),
                data.get("stock", {}).get("length", DEFAULT_STOCK_LENGTH), data.get("name", ""))
        for p in data.get("points", []):
            pid = str(p["id"])
            if pid in d.points:
                raise ValueError(f"Duplicate point id {pid}")
            xr, yr = p.get("x_ref", "left"), p.get("y_ref", "bottom")
            if xr not in X_REFS or yr not in Y_REFS:
                raise ValueError(f"Point {pid}: bad edge reference")
            d.points[pid] = Point(pid, float(p["x"]), float(p["y"]), xr, yr)
        hole_ids = set()
        for s in data.get("sticks", []):
            sid = str(s["id"])
            if sid in d.sticks:
                raise ValueError(f"Duplicate stick id {sid}")
            for k in ("start", "end"):
                if s[k] not in d.points:
                    raise ValueError(f"Stick {sid}: unknown {k} point {s[k]}")
            st = Stick(sid, s["start"], s["end"], int(s.get("layer", 1)),
                       float(s.get("width", DEFAULT_WIDTH)),
                       float(s.get("cap_radius", DEFAULT_CAP_RADIUS)), [], s.get("label", ""))
            for h in s.get("holes", []):
                hid = str(h["id"])
                if hid in hole_ids:
                    raise ValueError(f"Duplicate hole id {hid}")
                hole_ids.add(hid)
                pt = h.get("point")
                off = h.get("offset")
                if (pt is None) == (off is None):
                    raise ValueError(f"Hole {hid}: needs exactly one of point/offset")
                if pt is not None and pt not in d.points:
                    raise ValueError(f"Hole {hid}: unknown point {pt}")
                st.holes.append(Hole(hid, None if off is None else float(off), pt,
                                     float(h.get("diameter", DEFAULT_HOLE_DIAMETER))))
            d.sticks[sid] = st
        return d

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), indent=2)

    @classmethod
    def from_json(cls, text: str) -> "FrameDesign":
        try:
            data = json.loads(text)
        except json.JSONDecodeError as e:
            raise ValueError(f"Invalid JSON: {e}") from e
        return cls.from_dict(data)

    def save(self, path: str) -> None:
        with open(path, "w", encoding="utf-8") as f:
            f.write(self.to_json())
            f.write("\n")

    @classmethod
    def load(cls, path: str) -> "FrameDesign":
        with open(path, "r", encoding="utf-8") as f:
            return cls.from_json(f.read())

    def copy(self) -> "FrameDesign":
        return copy.deepcopy(self)


def migrate(data: dict, version: int) -> dict:
    """Upgrade older schema versions in place (only v1 exists so far)."""
    return data


def _hole_dict(h: Hole) -> dict:
    d = {"id": h.id, "diameter": h.diameter}
    if h.point is not None:
        d["point"] = h.point
    else:
        d["offset"] = h.offset
    return d


def _bbox_near(P, Q, margin):
    return not (max(x for x, _ in P) + margin < min(x for x, _ in Q)
                or max(x for x, _ in Q) + margin < min(x for x, _ in P)
                or max(y for _, y in P) + margin < min(y for _, y in Q)
                or max(y for _, y in Q) + margin < min(y for _, y in P))


def _circle_hits_poly(c: Vec, r: float, poly: Sequence[Vec]) -> bool:
    if point_in_convex(c, poly):
        return True
    n = len(poly)
    return any(_seg_point_dist(c, poly[i], poly[(i + 1) % n]) < r for i in range(n))


# ---------------------------------------------------------------------------
# Sample
# ---------------------------------------------------------------------------

def sample_design(with_collision: bool = True) -> FrameDesign:
    """Small Warren-like frame 90 x 60: chords on L1, verticals and one
    diagonal on L2, the other diagonal on L3 (pins skip L2 -> spacer
    warning). Optionally one brace on L2 that hits the right vertical."""
    d = FrameDesign(90, 60, name="Sample Warren 90x60")
    bl = d.add_point(0, 0)
    br = d.add_point(90, 0, x_ref="right")
    tl = d.add_point(0, 60, y_ref="top")
    tr = d.add_point(90, 60, x_ref="right", y_ref="top")
    b1 = d.add_point(14, 0)
    t1 = d.add_point(38, 60, y_ref="top")
    t2 = d.add_point(52, 60, y_ref="top")
    b2 = d.add_point(76, 0, x_ref="right")
    bot = d.add_stick(bl, br, 1, label="Bottom")
    top = d.add_stick(tl, tr, 1, label="Top")
    v1 = d.add_stick(bl, tl, 2, label="Left")
    v2 = d.add_stick(br, tr, 2, label="Right")
    d1 = d.add_stick(b1, t1, 2, label="Diag A")
    d2 = d.add_stick(t2, b2, 3, label="Diag B")
    for sid, pts in ((bot, (bl, b1, b2, br)), (top, (tl, t1, t2, tr)), (v1, (bl, tl)),
                     (v2, (br, tr)), (d1, (b1, t1)), (d2, (t2, b2))):
        for p in pts:
            d.add_hole(sid, point=p)
    if with_collision:
        c1 = d.add_point(66, 12)
        c2 = d.add_point(92, 40)
        d.add_stick(c1, c2, 2, label="Brace")
    return d
