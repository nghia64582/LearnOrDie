"""Manual popsicle-stick frame designer: data model, JSON and validation.

Pure python (no Tk). Units are mm. The frame origin is its bottom-left
corner, X to the right, Y up.

Model
-----
* Point: a named position on the frame rectangle (never in the interior).
  Stored as ``edge`` ("bottom" | "right" | "top" | "left"), ``offset``
  along that edge, and ``origin`` (the end the offset is measured from:
  left/right on the horizontal edges, bottom/top on the vertical ones).
  Corners belong to one edge and are allowed. Resizing the frame keeps
  the edge and origin and clamps the offset to the new edge length.
* Stick: placed by two points (``start``/``end``). They are the centres of
  the two rounded caps (cap radius R = W/2 + 1 = 6 on a 10 mm stick), so
  the cut piece is ``|end - start| + 2R`` long and must fit the usable
  stick length (stock 114 - width 10 = 104 mm). Every stick has a layer
  (1-3) so sticks that cross must lie in different layers.
* Hole: drilled in one stick, at a frame ``point``, at ``offset`` mm along
  the stick axis from ``start``, or ``link``ed to another hole (a shared
  pin that is not a frame point — used when the pin sits inside the
  frame). Holes of different sticks at the same position form a pin.

Stick ends are ``round`` (cap of radius R around the end point) or
``flat`` (straight cut through the end point). A stick can also be a
*piece* of a longer line (after Split): it keeps the line's two frame
points as start/end and only covers ``span`` = [s0, s1] mm of it, measured
on the line's total length from its start outer end (s1 = None: to the
line end). Pieces and splices of one line therefore move together.

JSON: ``{"schema": "laserctrl.stick_frame", "version": 3, ...}`` - see
``FrameDesign.to_dict``. Loaders accept any version <= SCHEMA_VERSION;
version 1 files are migrated (off-edge points are projected); v1/v2
sticks get round ends and no span.
"""

from __future__ import annotations

import copy
import json
import math
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

SCHEMA_NAME = "laserctrl.stick_frame"
SCHEMA_VERSION = 3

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
END_SHAPES = ("round", "flat")
BUTT_TOL = 0.05         # pieces of one line meeting within this are butted (touching is fine)

EDGES = ("bottom", "right", "top", "left")
EDGE_SNAP = 1.0         # mm grid when adding / dragging a point along an edge
OFF_EDGE_TOL = 0.05     # mm: on-edge test and defensive validation

Vec = Tuple[float, float]


# ---------------------------------------------------------------------------
# Data classes
# ---------------------------------------------------------------------------

@dataclass
class Point:
    """A point on the frame perimeter (one edge + offset from origin)."""
    id: str
    edge: str = "bottom"
    offset: float = 0.0
    origin: str = "left"


@dataclass
class Hole:
    id: str
    offset: Optional[float] = None   # mm along the axis from start
    point: Optional[str] = None      # or: at this frame point
    link: Optional[str] = None       # or: follow another hole (shared pin)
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
    ends: List[str] = field(default_factory=lambda: ["round", "round"])   # start, end
    # piece of a split line: [s0, s1 or None] on the line's total length,
    # and the line's outer extension [e0, e1] beyond its start/end points
    span: Optional[List[Optional[float]]] = None
    line_ext: Optional[List[float]] = None
    # splices: chosen hole mode "L-R" (holes left/right of the joint) and hole gap
    splice_holes: Optional[str] = None
    splice_gap: Optional[float] = None

    @property
    def is_piece(self) -> bool:
        return self.span is not None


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
# Perimeter (points live only on the frame rectangle)
# ---------------------------------------------------------------------------

def origins_for(edge: str) -> Tuple[str, str]:
    if edge not in EDGES:
        raise ValueError(f"edge must be one of {EDGES}")
    return ("left", "right") if edge in ("bottom", "top") else ("bottom", "top")


def default_origin(edge: str) -> str:
    return origins_for(edge)[0]


def edge_axis_length(width: float, height: float, edge: str) -> float:
    return float(width) if edge in ("bottom", "top") else float(height)


def perimeter_xy(width: float, height: float, edge: str, offset: float,
                 origin: Optional[str] = None) -> Vec:
    """World coordinates of an edge point. Offset is not clamped."""
    origin = default_origin(edge) if origin is None else origin
    if origin not in origins_for(edge):
        raise ValueError(f"origin {origin!r} is not valid on the {edge} edge")
    t = float(offset)
    L = edge_axis_length(width, height, edge)
    if origin == origins_for(edge)[1]:
        t = L - t
    if edge == "bottom":
        return (t, 0.0)
    if edge == "right":
        return (float(width), t)
    if edge == "top":
        return (t, float(height))
    return (0.0, t)


def project_to_perimeter(width: float, height: float, x: float, y: float,
                         snap: Optional[float] = None,
                         edge: Optional[str] = None
                         ) -> Tuple[str, float, float, float]:
    """Project (x, y) onto the frame rectangle.

    Returns (edge, t_from_start, wx, wy). ``t_from_start`` is measured from
    the left end of a horizontal edge or the bottom end of a vertical one.
    Ties (corners) prefer edges in the order bottom, right, top, left.
    """
    W, H = float(width), float(height)
    x, y = float(x), float(y)
    cands = [
        ("bottom", max(0.0, min(W, x)), 0.0),
        ("right",  W, max(0.0, min(H, y))),
        ("top",    max(0.0, min(W, x)), H),
        ("left",   0.0, max(0.0, min(H, y))),
    ]
    if edge is not None:
        if edge not in EDGES:
            raise ValueError(f"edge must be one of {EDGES}")
        cands = [c for c in cands if c[0] == edge]
    best = min(cands, key=lambda c: (_dist((x, y), (c[1], c[2])), EDGES.index(c[0])))
    e, wx, wy = best
    t = wx if e in ("bottom", "top") else wy
    if snap:
        t = round(t / float(snap)) * float(snap)
        L = W if e in ("bottom", "top") else H
        t = max(0.0, min(L, t))
        if e == "bottom":
            wx, wy = t, 0.0
        elif e == "right":
            wx, wy = W, t
        elif e == "top":
            wx, wy = t, H
        else:
            wx, wy = 0.0, t
    return e, t, wx, wy


def point_to_perimeter_distance(width: float, height: float, x: float, y: float) -> float:
    _, _, wx, wy = project_to_perimeter(width, height, x, y)
    return _dist((x, y), (wx, wy))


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
        self.load_warnings: List[Issue] = []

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
    def edge_length(self, edge: str) -> float:
        return edge_axis_length(self.width, self.height, edge)

    def point_xy(self, pid: str) -> Vec:
        p = self.points[pid]
        return perimeter_xy(self.width, self.height, p.edge, p.offset, p.origin)

    def point_t(self, pid: str) -> float:
        """Offset of a point from the start (left/bottom) of its edge."""
        p = self.points[pid]
        L = self.edge_length(p.edge)
        if p.origin == origins_for(p.edge)[1]:
            return L - p.offset
        return p.offset

    def _assign_point(self, pid: str, edge: str, t_from_start: float,
                      origin: Optional[str] = None, keep_origin: bool = True) -> None:
        p = self.points[pid]
        if edge not in EDGES:
            raise ValueError(f"edge must be one of {EDGES}")
        if origin is None and keep_origin and p.edge == edge and p.origin in origins_for(edge):
            origin = p.origin
        elif origin is None:
            origin = default_origin(edge)
        if origin not in origins_for(edge):
            raise ValueError(f"origin {origin!r} is not valid on the {edge} edge")
        L = self.edge_length(edge)
        t = max(0.0, min(L, float(t_from_start)))
        p.edge, p.origin = edge, origin
        p.offset = (L - t) if origin == origins_for(edge)[1] else t

    def set_point_edge(self, pid: str, edge: str, offset: float,
                       origin: Optional[str] = None) -> None:
        """Place a point on an edge. Offset is from ``origin`` and is clamped."""
        origin = default_origin(edge) if origin is None else origin
        L = self.edge_length(edge)
        t = L - float(offset) if origin == origins_for(edge)[1] else float(offset)
        self._assign_point(pid, edge, t, origin, keep_origin=False)

    def set_point_xy(self, pid: str, x: float, y: float, edge: Optional[str] = None,
                     origin: Optional[str] = None, snap: Optional[float] = None) -> None:
        """Project (x, y) onto the perimeter (or onto ``edge`` if given)."""
        e, t, _, _ = project_to_perimeter(self.width, self.height, x, y, snap=snap, edge=edge)
        self._assign_point(pid, e, t, origin, keep_origin=origin is None)

    def add_point(self, x: float, y: float, edge: Optional[str] = None,
                  origin: Optional[str] = None, pid: Optional[str] = None,
                  snap: Optional[float] = None) -> str:
        """Add a point: (x, y) is projected onto the frame perimeter."""
        pid = pid or self._next_id("P", self.points)
        if pid in self.points:
            raise ValueError(f"Point {pid} already exists")
        e, t, _, _ = project_to_perimeter(self.width, self.height, x, y, snap=snap, edge=edge)
        if origin is None:
            origin = default_origin(e)
        self.points[pid] = Point(pid, e, 0.0, origin)
        self._assign_point(pid, e, t, origin, keep_origin=False)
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

    def line_axis(self, sid: str) -> Tuple[Vec, Vec, Vec, float]:
        """(start point, end point, unit direction, distance) of the line
        through the stick's two frame points."""
        s = self.sticks[sid]
        a, b = self.point_xy(s.start), self.point_xy(s.end)
        d = _dist(a, b)
        u = ((b[0] - a[0]) / d, (b[1] - a[1]) / d) if d > 1e-12 else (1.0, 0.0)
        return a, b, u, d

    def end_ext(self, sid: str) -> Tuple[float, float]:
        """How far each physical end reaches past the axis end (R or 0)."""
        s = self.sticks[sid]
        return tuple(s.cap_radius if e == "round" else 0.0 for e in s.ends)

    def piece_range(self, sid: str) -> Optional[Tuple[float, float, float]]:
        """(s0, s1, line total) of a split piece, None for a whole stick."""
        s = self.sticks[sid]
        if s.span is None:
            return None
        e0, e1 = s.line_ext or (s.cap_radius, s.cap_radius)
        total = self.line_axis(sid)[3] + e0 + e1
        s1 = total if s.span[1] is None else float(s.span[1])
        return float(s.span[0]), s1, total

    def axis(self, sid: str) -> Tuple[Vec, Vec, Vec, float]:
        """(start, end, unit direction, axis length) of a stick. The axis
        ends are the cap centres (round end) or the end faces (flat end);
        holes are measured from the start one."""
        s = self.sticks[sid]
        A, B, u, D = self.line_axis(sid)
        if s.span is None:
            return A, B, u, D
        s0, s1, _ = self.piece_range(sid)
        e0 = (s.line_ext or (s.cap_radius, s.cap_radius))[0]
        x0, x1 = s0 - e0, s1 - e0
        k0, k1 = self.end_ext(sid)
        ta = x0 + k0
        L = max(0.0, (x1 - k1) - ta)
        a = (A[0] + u[0] * ta, A[1] + u[1] * ta)
        b = (a[0] + u[0] * L, a[1] + u[1] * L)
        return a, b, u, L

    def axis_len_between(self, p: str, q: str) -> float:
        return _dist(self.point_xy(p), self.point_xy(q))

    def stick_length(self, sid: str) -> float:
        """Physical length: axis + both end extensions (R for round, 0 for flat)."""
        return self.axis(sid)[3] + sum(self.end_ext(sid))

    @property
    def usable_length(self) -> float:
        return self.stock_length - DEFAULT_WIDTH

    def max_span(self, sid: str) -> float:
        return self.usable_length - sum(self.end_ext(sid))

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

        e0, e1 = s.ends
        if e1 == "round":
            arc(b, -alpha, alpha)                       # end cap, -n side to +n side
        else:
            pts += [(b[0] - h * n[0], b[1] - h * n[1]), (b[0] + h * n[0], b[1] + h * n[1])]
        if e0 == "round":
            arc(a, math.pi - alpha, math.pi + alpha)    # start cap, +n side to -n side
        else:
            pts += [(a[0] + h * n[0], a[1] + h * n[1]), (a[0] - h * n[0], a[1] - h * n[1])]
        return pts

    def butted(self, a: str, b: str) -> bool:
        """Two pieces of the same line that meet end to end (flat faces)."""
        sa, sb = self.sticks[a], self.sticks[b]
        if not (sa.is_piece and sb.is_piece) or (sa.start, sa.end) != (sb.start, sb.end):
            return False
        ra, rb = self.piece_range(a), self.piece_range(b)
        return abs(ra[1] - rb[0]) <= BUTT_TOL or abs(rb[1] - ra[0]) <= BUTT_TOL

    # ---- holes --------------------------------------------------------
    def add_hole(self, sid: str, offset: Optional[float] = None, point: Optional[str] = None,
                 link: Optional[str] = None, diameter: float = DEFAULT_HOLE_DIAMETER,
                 hid: Optional[str] = None) -> str:
        modes = sum(v is not None for v in (offset, point, link))
        if modes != 1:
            raise ValueError("A hole needs exactly one of offset, point or link")
        if point is not None and point not in self.points:
            raise ValueError(f"Unknown point {point}")
        if link is not None:
            if self.find_hole(link) is None:
                raise ValueError(f"Unknown hole {link}")
        hid = hid or self._next_id("H", self._all_hole_ids())
        if hid in self._all_hole_ids():
            raise ValueError(f"Hole {hid} already exists")
        if link == hid:
            raise ValueError("A hole cannot link to itself")
        self.sticks[sid].holes.append(
            Hole(hid, None if offset is None else float(offset), point, link, float(diameter)))
        if link is not None:
            try:
                self.hole_xy(sid, self.get_hole(sid, hid))
            except ValueError:
                self.sticks[sid].holes = [h for h in self.sticks[sid].holes if h.id != hid]
                raise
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
        if hid in self._all_hole_ids():
            self._retarget_links(sid, hid)
        s = self.sticks[sid]
        s.holes = [h for h in s.holes if h.id != hid]
        if prune:
            self.prune_points()

    def _retarget_links(self, sid: str, hid: str) -> None:
        """Keep shared pins alive when their target hole is removed."""
        gone = self.get_hole(sid, hid)
        followers = [(s.id, h) for s in self.sticks.values() for h in s.holes if h.link == hid]
        if not followers:
            return
        if gone.point is not None:
            for _, fh in followers:
                fh.link, fh.point, fh.offset = None, gone.point, None
            return
        root_sid, root = followers[0]
        if gone.link is not None:
            root.link, root.point, root.offset = gone.link, None, None
        else:
            pos = self.hole_xy(sid, gone)
            a, _, u, L = self.axis(root_sid)
            t = max(0.0, min(L, _dot(_sub(pos, a), u)))
            root.link, root.point, root.offset = None, None, t
        for _, fh in followers[1:]:
            if fh is root:
                continue
            fh.link, fh.point, fh.offset = root.id, None, None

    def hole_xy(self, sid: str, hole: Hole) -> Vec:
        seen = set()
        cur_sid, cur = sid, hole
        while cur.link is not None:
            if cur.id in seen:
                raise ValueError(f"{hole.id}: hole link cycle")
            seen.add(cur.id)
            found = self.find_hole(cur.link)
            if found is None:
                raise ValueError(f"{cur.id}: linked hole {cur.link} is missing")
            cur_sid, cur = found
        if cur.point is not None:
            return self.point_xy(cur.point)
        if cur.offset is None:
            return self.axis(cur_sid)[0]
        a, _, u, _ = self.axis(cur_sid)
        return (a[0] + u[0] * cur.offset, a[1] + u[1] * cur.offset)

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
        for p in self.points.values():
            p.offset = max(0.0, min(self.edge_length(p.edge), p.offset))

    # ---- perimeter positions (used by drag limiting) -------------------
    def point_state(self, pid: str) -> Tuple[str, float]:
        """(edge, t from the start of the edge) of a point."""
        return self.points[pid].edge, self.point_t(pid)

    def apply_positions(self, positions: Dict[str, Tuple[str, float]]) -> None:
        """Set several points at once from (edge, t) pairs; origins are kept
        when a point stays on its edge."""
        for pid, (edge, t) in positions.items():
            self._assign_point(pid, edge, t, keep_origin=True)

    def overlapping_pairs(self, sticks: Optional[Sequence[str]] = None) -> frozenset:
        """Same-layer stick pairs that overlap now (collision depth)."""
        ids = [s for s in (sticks if sticks is not None else self.sticks) if s in self.sticks]
        polys = {sid: self.stick_polygon(sid) for sid in self.sticks}
        out = set()
        for a in ids:
            for b in self.sticks:
                if a == b or self.sticks[a].layer != self.sticks[b].layer:
                    continue
                if not _bbox_near(polys[a], polys[b], 0.0):
                    continue
                if convex_overlap_depth(polys[a], polys[b]) > COLLISION_DEPTH:
                    out.add(tuple(sorted((a, b))))
        return frozenset(out)

    # ---- pins ---------------------------------------------------------
    def pins(self) -> List[Pin]:
        out: List[Pin] = []
        for s in self.sticks.values():
            for h in s.holes:
                try:
                    p = self.hole_xy(s.id, h)
                except ValueError:
                    continue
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
        issues.extend(self.load_warnings)
        for p in self.points.values():
            ref = [("point", p.id)]
            if p.edge not in EDGES:
                E("point_off_edge", f"{p.id}: unknown edge {p.edge!r}", ref)
                continue
            try:
                origins_for(p.edge)  # also checks edge
                if p.origin not in origins_for(p.edge):
                    E("point_off_edge", f"{p.id}: origin {p.origin!r} is not valid on the {p.edge} edge", ref)
                    continue
            except ValueError as e:
                E("point_off_edge", f"{p.id}: {e}", ref)
                continue
            L = self.edge_length(p.edge)
            if p.offset < -OFF_EDGE_TOL or p.offset > L + OFF_EDGE_TOL:
                E("point_off_edge", f"{p.id}: offset {p.offset:g} is outside the {p.edge} edge "
                                    f"(0–{L:g} mm)", ref)
                continue
            xy = self.point_xy(p.id)
            dist = point_to_perimeter_distance(self.width, self.height, *xy)
            if dist > OFF_EDGE_TOL:
                E("point_off_edge", f"{p.id} at ({xy[0]:.1f}, {xy[1]:.1f}) is {dist:.1f} mm "
                                    f"off the frame edge", ref)
        # hole links
        for s in self.sticks.values():
            for h in s.holes:
                if h.link is None:
                    continue
                href = [("hole", s.id, h.id)]
                try:
                    self.hole_xy(s.id, h)
                except ValueError as e:
                    E("hole_link", str(e), href)
        polys: Dict[str, List[Vec]] = {}
        for s in self.sticks.values():
            ref = [("stick", s.id)]
            if s.start not in self.points or s.end not in self.points:
                E("missing_point", f"{s.id}: start/end point missing", ref)
                continue
            if s.layer not in LAYERS:
                E("layer", f"{s.id}: layer {s.layer} not in {LAYERS}", ref)
            if self.line_axis(s.id)[3] < 1e-6:
                E("zero_length", f"{s.id}: start and end are the same place", ref)
                continue
            if any(e not in END_SHAPES for e in s.ends):
                E("end_shape", f"{s.id}: end shapes must be round or flat", ref)
                continue
            _, _, _, d = self.axis(s.id)
            if s.is_piece:
                s0, s1, total = self.piece_range(s.id)
                if s1 - s0 < sum(self.end_ext(s.id)) - 1e-6 or s1 - s0 < 1e-6:
                    E("piece_short", f"{s.id}: piece {s0:g}-{s1:g} mm is too short for its ends", ref)
                    continue
                if s0 < -1e-6 or s1 > total + 1e-6:
                    E("piece_outside", f"{s.id}: piece {s0:g}-{s1:g} mm runs past the line "
                                       f"(0-{total:.1f} mm)", ref)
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
                try:
                    t, off = self.hole_local(s.id, h)
                except ValueError:
                    continue
                ts.append((t, h))
                r = h.radius
                # along the axis: hole centre should sit within the cap centres
                k0, k1 = self.end_ext(s.id)
                end_gap = min(t, d - t)          # <0: beyond a cap centre / end face
                to_end = min(t + k0, d - t + k1) # hole centre -> physical end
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
                if self.butted(a.id, b.id):
                    if depth > COLLISION_DEPTH + BUTT_TOL:
                        E("collision", f"{a.id} and {b.id} overlap on layer {a.layer}", refs)
                    continue                     # butt joint: touching is the point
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
                try:
                    p = self.hole_xy(s.id, h)
                except ValueError:
                    continue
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
        """One Small parts piece per stick (round ends -> rounded cap, flat ends
        -> straight cut; holes from the start end)."""
        from engraver_ctrl.cut_plan_builder import Part
        parts = []
        for s in self.sticks.values():
            k0 = self.end_ext(s.id)[0]
            holes = sorted(round(self.hole_local(s.id, h)[0] + k0, 3) for h in s.holes)
            parts.append(Part(length=round(self.stick_length(s.id), 3),
                              is_cut_down=s.ends[0] == "round", is_cut_up=s.ends[1] == "round",
                              hole_centers=holes, label=s.label or s.id, qty=1))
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
                {"id": p.id, "edge": p.edge, "offset": p.offset, "origin": p.origin}
                for p in self.points.values()
            ],
            "sticks": [
                {
                    "id": s.id, "label": s.label, "start": s.start, "end": s.end,
                    "layer": s.layer, "width": s.width, "cap_radius": s.cap_radius,
                    "ends": list(s.ends),
                    **({"span": list(s.span), "line_ext": list(s.line_ext)} if s.span is not None else {}),
                    **({"splice_holes": s.splice_holes} if s.splice_holes else {}),
                    **({"splice_gap": s.splice_gap} if s.splice_gap is not None else {}),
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
            warn = d._import_point(p)
            if warn is not None:
                d.load_warnings.append(warn)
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
            ends = s.get("ends", ["round", "round"])
            if not isinstance(ends, (list, tuple)) or len(ends) != 2 or \
                    any(e not in END_SHAPES for e in ends):
                raise ValueError(f"Stick {sid}: ends must be two of {END_SHAPES}")
            st.ends = [str(e) for e in ends]
            if s.get("span") is not None:
                sp = s["span"]
                if not isinstance(sp, (list, tuple)) or len(sp) != 2:
                    raise ValueError(f"Stick {sid}: span must be [from, to]")
                st.span = [float(sp[0]), None if sp[1] is None else float(sp[1])]
                ext = s.get("line_ext", [st.cap_radius, st.cap_radius])
                st.line_ext = [float(ext[0]), float(ext[1])]
            if s.get("splice_holes"):
                st.splice_holes = str(s["splice_holes"])
            if s.get("splice_gap") is not None:
                st.splice_gap = float(s["splice_gap"])
            for h in s.get("holes", []):
                hid = str(h["id"])
                if hid in hole_ids:
                    raise ValueError(f"Duplicate hole id {hid}")
                hole_ids.add(hid)
                pt = h.get("point")
                off = h.get("offset")
                link = h.get("link")
                if sum(v is not None for v in (pt, off, link)) != 1:
                    raise ValueError(f"Hole {hid}: needs exactly one of point, offset or link")
                if pt is not None and pt not in d.points:
                    raise ValueError(f"Hole {hid}: unknown point {pt}")
                st.holes.append(Hole(hid, None if off is None else float(off), pt, link,
                                     float(h.get("diameter", DEFAULT_HOLE_DIAMETER))))
            d.sticks[sid] = st
        for s in d.sticks.values():
            for h in s.holes:
                if h.link is not None and d.find_hole(h.link) is None:
                    raise ValueError(f"Hole {h.id}: unknown link {h.link}")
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

    def _import_point(self, raw: dict) -> Optional[Issue]:
        """Load one point from JSON (v1 or v2). Off-edge points are projected."""
        pid = str(raw["id"])
        if pid in self.points:
            raise ValueError(f"Duplicate point id {pid}")
        if raw.get("edge") is not None:
            edge = str(raw["edge"])
            if edge not in EDGES:
                raise ValueError(f"Point {pid}: unknown edge {edge!r}")
            origin = str(raw.get("origin") or default_origin(edge))
            if origin not in origins_for(edge):
                raise ValueError(f"Point {pid}: origin {origin!r} is not valid on the {edge} edge")
            offset = float(raw.get("offset", 0))
            L = self.edge_length(edge)
            clamped = max(0.0, min(L, offset))
            self.points[pid] = Point(pid, edge, clamped, origin)
            if abs(clamped - offset) > OFF_EDGE_TOL:
                return Issue("warning", "projected_point",
                             f"{pid}: offset {offset:g} clamped to {clamped:g} on the {edge} edge",
                             [("point", pid)])
            return None
        # v1: x / y / x_ref / y_ref
        xr = raw.get("x_ref", "left")
        yr = raw.get("y_ref", "bottom")
        if xr not in ("left", "right") or yr not in ("bottom", "top"):
            raise ValueError(f"Point {pid}: bad edge reference")
        if "x" not in raw or "y" not in raw:
            raise ValueError(f"Point {pid}: expected edge/offset or x/y")
        x, y = float(raw["x"]), float(raw["y"])
        wx = x if xr == "left" else self.width - x
        wy = y if yr == "bottom" else self.height - y
        e, t, px, py = project_to_perimeter(self.width, self.height, wx, wy)
        dist = _dist((wx, wy), (px, py))
        if dist <= OFF_EDGE_TOL:
            if e in ("bottom", "top"):
                origin, offset = xr, x
            else:
                origin, offset = yr, y
            if origin not in origins_for(e):
                origin = default_origin(e)
                offset = t if origin == origins_for(e)[0] else self.edge_length(e) - t
            self.points[pid] = Point(pid, e, 0.0, origin)
            self.set_point_edge(pid, e, offset, origin)
            return None
        origin = default_origin(e)
        self.points[pid] = Point(pid, e, 0.0, origin)
        self._assign_point(pid, e, t, origin, keep_origin=False)
        return Issue(
            "warning", "projected_point",
            f"{pid} was at ({wx:g}, {wy:g}), moved to the {e} edge at ({px:g}, {py:g})",
            [("point", pid)],
        )


def migrate(data: dict, version: int) -> dict:
    """Upgrade older schema versions in place. Point projection happens in
    FrameDesign._import_point so both v1 and odd v2 files are covered."""
    return data


def _hole_dict(h: Hole) -> dict:
    d = {"id": h.id, "diameter": h.diameter}
    if h.point is not None:
        d["point"] = h.point
    elif h.link is not None:
        d["link"] = h.link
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
# Drag limiting: same-layer sticks cannot pass through each other
# ---------------------------------------------------------------------------

DRAG_STEP = 1.0         # mm of point travel between collision samples
DRAG_PRECISION = 0.05   # mm: stop position accuracy


@dataclass
class MoveResult:
    positions: Dict[str, Tuple[str, float]]   # pid -> (edge, t) to apply
    blocked: bool = False
    blockers: List[str] = field(default_factory=list)   # sticks that stopped it
    fraction: float = 1.0                     # share of the requested move done



def perimeter_param(width: float, height: float, edge: str, t: float) -> float:
    """Arc length around the frame (bottom L->R, right B->T, top R->L, left T->B)."""
    W, H = float(width), float(height)
    if edge == "bottom":
        return t
    if edge == "right":
        return W + t
    if edge == "top":
        return W + H + (W - t)
    return 2 * W + H + (H - t)


def perimeter_from_param(width: float, height: float, s: float) -> Tuple[str, float]:
    W, H = float(width), float(height)
    P = 2 * (W + H)
    s = s % P
    if s < W:
        return "bottom", s
    if s < W + H:
        return "right", s - W
    if s < 2 * W + H:
        return "top", W - (s - W - H)
    return "left", H - (s - 2 * W - H)


def _path_delta(P: float, s0: float, s1: float) -> float:
    """Signed shortest way round the perimeter from s0 to s1."""
    return ((s1 - s0 + P / 2.0) % P) - P / 2.0


def _stick_hits(design: "FrameDesign", moved_sticks: Sequence[str], ignore) -> List[Tuple[str, str]]:
    """Same-layer overlapping pairs that involve a moved stick, minus `ignore`."""
    polys: Dict[str, List[Vec]] = {}

    def poly(sid):
        if sid not in polys:
            polys[sid] = design.stick_polygon(sid)
        return polys[sid]

    hits = []
    seen = set()
    for a in moved_sticks:
        for b in design.sticks:
            if a == b or design.sticks[a].layer != design.sticks[b].layer:
                continue
            key = tuple(sorted((a, b)))
            if key in seen or key in ignore:
                continue
            seen.add(key)
            if _bbox_near(poly(a), poly(b), 0.0) and \
                    convex_overlap_depth(poly(a), poly(b)) > COLLISION_DEPTH:
                hits.append((a, b))
    return hits


LENGTH_TOL = 1e-5       # mm: length change that counts as "changed" while dragging


def stick_group(design: "FrameDesign", sid: str) -> List[str]:
    """The stick and, if it is a split piece or splice, every piece and
    splice of the same line (they share the line's two frame points)."""
    s = design.sticks[sid]
    if not s.is_piece:
        return [sid]
    key = frozenset((s.start, s.end))
    return [o for o, st in design.sticks.items()
            if st.is_piece and frozenset((st.start, st.end)) == key]


def limit_move(design: "FrameDesign", target: Dict[str, Tuple[str, float]],
               ignore_pairs=frozenset(), step: float = DRAG_STEP,
               precision: float = DRAG_PRECISION) -> MoveResult:
    """Move points from where they are now towards ``target`` without letting
    two same-layer sticks pass through each other.

    ``target`` maps point id -> (edge, t from the edge start). Each point
    travels the shortest way round the frame perimeter (so it can turn
    corners); all points move together by one fraction of their own path.
    The path is sampled every ``step`` mm, and at the first overlap the
    exact stop is found by bisection to ``precision`` mm, so a stick stops
    flush against the other one.

    * Pairs listed in ``ignore_pairs`` (use ``design.overlapping_pairs()`` at
      the start of a drag) are never blocking: sticks that already overlap
      (legacy designs, shared end points) stay free to move in any direction.
    * Different layers never block. Clearance < 1 mm is only a validation
      warning and does not block.
    The design is left unchanged; apply ``result.positions`` yourself.
    """
    W, H = design.width, design.height
    P = 2.0 * (W + H)
    cur = {pid: design.point_state(pid) for pid in target}
    s0 = {pid: perimeter_param(W, H, *cur[pid]) for pid in target}
    delta = {pid: _path_delta(P, s0[pid], perimeter_param(W, H, *target[pid])) for pid in target}
    travel = max((abs(v) for v in delta.values()), default=0.0)
    full = {pid: target[pid] for pid in target}
    if travel < 1e-9:
        return MoveResult(dict(full), False, [], 1.0)
    moved = [sid for sid, st in design.sticks.items()
             if st.start in target or st.end in target]
    ignore = frozenset(tuple(sorted(p)) for p in ignore_pairs)

    def at(f: float) -> Dict[str, Tuple[str, float]]:
        if f >= 1.0:
            return dict(full)
        if f <= 0.0:
            return dict(cur)
        return {pid: perimeter_from_param(W, H, s0[pid] + f * delta[pid]) for pid in target}

    saved = {pid: (design.points[pid].edge, design.points[pid].offset, design.points[pid].origin)
             for pid in target}

    def hits_at(f: float):
        design.apply_positions(at(f))
        return _stick_hits(design, moved, ignore)

    try:
        n = max(1, min(2000, int(math.ceil(travel / max(step, 1e-3)))))
        good, bad, bad_hits = 0.0, None, []
        for k in range(1, n + 1):
            f = k / n
            h = hits_at(f)
            if h:
                bad, bad_hits = f, h
                break
            good = f
        if bad is None:
            return MoveResult(dict(full), False, [], 1.0)
        lo, hi = good, bad
        while (hi - lo) * travel > precision:
            mid = (lo + hi) / 2.0
            h = hits_at(mid)
            if h:
                hi, bad_hits = mid, h
            else:
                lo = mid
        blockers = []
        for a, b in bad_hits:
            for sid in (a, b):
                if sid not in moved and sid not in blockers:
                    blockers.append(sid)
        if not blockers:
            blockers = [sid for pair in bad_hits for sid in pair if sid not in blockers]
        return MoveResult(at(lo), True, blockers, lo)
    finally:
        for pid, (edge, off, origin) in saved.items():
            pt = design.points[pid]
            pt.edge, pt.offset, pt.origin = edge, off, origin


# ---------------------------------------------------------------------------
# Dragging a whole stick without changing its length
# ---------------------------------------------------------------------------

RIGID_STEP = 1.0        # mm of mouse travel per integration step
CORNER_TOL = 1e-7


def _edge_dir(edge: str) -> Vec:
    """Unit vector along the edge in the direction of increasing t."""
    return (1.0, 0.0) if edge in ("bottom", "top") else (0.0, 1.0)


def _rigid_velocities(pa: Vec, ea: str, pb: Vec, eb: str, v: Vec) -> Tuple[Vec, Vec]:
    """Velocities of the two ends for the rigid motion (translation +
    rotation) of the stick that follows the mouse velocity ``v`` best while
    each end slides along its own edge."""
    ta, tb = _edge_dir(ea), _edge_dir(eb)
    dx, dy = pb[0] - pa[0], pb[1] - pa[1]
    L = math.hypot(dx, dy)
    u = (dx / L, dy / L) if L > 1e-12 else (1.0, 0.0)
    # end velocities alpha*ta, beta*tb; rigidity: (vb - va) . u = 0
    c1 = -_dot(ta, u)
    c2 = _dot(tb, u)
    tav, tbv = _dot(ta, v), _dot(tb, v)
    if abs(c2) > 1e-12:
        k = -c1 / c2
        alpha = (tav + k * tbv) / (1.0 + k * k)
        beta = k * alpha
    elif abs(c1) > 1e-12:
        alpha, beta = 0.0, tbv
    else:
        alpha, beta = tav, tbv
    return (alpha * ta[0], alpha * ta[1]), (beta * tb[0], beta * tb[1])


@dataclass
class RigidDragResult:
    positions: Dict[str, Tuple[str, float]]
    blocked: bool = False                 # stopped by a same-layer stick
    blockers: List[str] = field(default_factory=list)
    length_limited: bool = False          # stopped at a frame corner / edge end


def rigid_stick_drag(design: "FrameDesign", sid: str,
                     orig: Dict[str, Tuple[str, float]], delta: Vec,
                     ignore_pairs=frozenset(), step: float = RIGID_STEP) -> RigidDragResult:
    """Where the two end points of ``sid`` go when the whole stick is dragged
    by ``delta`` (mouse movement since the drag started).

    ``orig`` = {pid: (edge, t)} of the stick's start and end at drag start.
    The stick moves as a rigid body: each end slides along its own edge,
    both ends move by whatever amounts keep the distance between them (so
    the stick's length, and every piece/splice length of a split group)
    constant. An end never turns a corner onto the next edge: when an end
    reaches the end of its edge, the whole move stops there
    (``length_limited``). Same-layer collisions stop the move flush, as in
    ``limit_move``. The design is left unchanged.
    """
    st = design.sticks[sid]
    a, b = st.start, st.end
    W, H = design.width, design.height
    group = stick_group(design, sid)
    ignore = frozenset(tuple(sorted(p)) for p in ignore_pairs)
    saved = {pid: (design.points[pid].edge, design.points[pid].offset, design.points[pid].origin)
             for pid in (a, b)}

    def set_state(state):
        for pid in (a, b):
            design._assign_point(pid, state[pid][0], state[pid][1], keep_origin=True)

    def xy(pid):
        return design.point_xy(pid)

    start = {pid: tuple(orig[pid]) for pid in (a, b)}
    axis0 = None
    try:
        set_state(start)
        axis0 = design.line_axis(sid)[3]

        prefer_fixed = None

        def restore_length(tol: float = LENGTH_TOL) -> bool:
            nonlocal prefer_fixed
            """Move end b (else a) along its edge so the axis length is axis0."""
            order = [(b, a), (a, b)]
            if prefer_fixed is not None:
                order.sort(key=lambda pair: 0 if pair[1] == prefer_fixed else 1)
            for mover, anchor in order:
                if abs(design.line_axis(sid)[3] - axis0) <= tol:
                    return True
                edge = design.points[mover].edge
                cands = [c for c in perimeter_points_at_distance(W, H, xy(anchor), axis0)
                         if c[0] == edge]
                if not cands:
                    continue
                here = xy(mover)
                best = min(cands, key=lambda c: _dist(c[2], here))
                design._assign_point(mover, edge, best[1], keep_origin=True)
            return abs(design.line_axis(sid)[3] - axis0) <= tol

        def advance(state, v) -> Tuple[Dict[str, Tuple[str, float]], bool]:
            """One small rigid step. -> (state, hit_corner)."""
            set_state(state)
            va, vb = _rigid_velocities(xy(a), state[a][0], xy(b), state[b][0], v)
            new = {}
            corner = False
            for pid, vel in ((a, va), (b, vb)):
                edge = state[pid][0]
                e_dir = _edge_dir(edge)
                dt = _dot(vel, e_dir)
                t_new = state[pid][1] + dt
                L = design.edge_length(edge)
                if t_new < -CORNER_TOL or t_new > L + CORNER_TOL:
                    corner = True
                new[pid] = (edge, max(0.0, min(L, t_new)))
            if corner:
                return state, True
            set_state(new)
            if not restore_length():
                return state, True
            return {pid: design.point_state(pid) for pid in (a, b)}, False

        travel = math.hypot(*delta)
        n = max(1, min(4000, int(math.ceil(travel / max(step, 1e-3)))))
        dv = (delta[0] / n, delta[1] / n)
        samples = [start]           # configurations along the drag, in order
        length_limited = False
        state = start
        for _ in range(n):
            nxt, corner = advance(state, dv)
            if corner:
                # stop right where the end reaches the end of its edge
                length_limited = True
                lo, hi = 0.0, 1.0
                best = state
                for _ in range(30):
                    mid = (lo + hi) / 2.0
                    cand, c2 = advance(state, (dv[0] * mid, dv[1] * mid))
                    if c2:
                        hi = mid
                    else:
                        lo, best = mid, cand
                if best is not state:
                    # land exactly on the edge end (no 1e-7 leftovers)
                    snapped = {}
                    for pid in (a, b):
                        e_, t_ = best[pid]
                        Le = design.edge_length(e_)
                        if abs(t_) < 1e-6:
                            t_ = 0.0
                        elif abs(t_ - Le) < 1e-6:
                            t_ = Le
                        snapped[pid] = (e_, t_)
                    set_state(snapped)
                    prefer_fixed = next((pid for pid in (a, b)
                                         if snapped[pid][1] in (0.0, design.edge_length(snapped[pid][0]))), None)
                    restore_length(0.0)       # the other end follows exactly
                    prefer_fixed = None
                    snapped = {pid: design.point_state(pid) for pid in (a, b)}
                    if abs(design.line_axis(sid)[3] - axis0) <= LENGTH_TOL:
                        best = snapped
                    samples.append(best)
                break
            samples.append(nxt)
            state = nxt

        # collisions along the path: last configuration before the first overlap
        blocked, blockers = False, []
        chosen = samples[-1]

        samples_dv = dv

        def along(s1, f):
            """Configuration a fraction f of the way from sample s1 to the next
            one, following the rigid (length-preserving) motion."""
            if f <= 0.0:
                return s1
            cand, _corner = advance(s1, (samples_dv[0] * f, samples_dv[1] * f))
            return cand

        def hits(state):
            set_state(state)
            return _stick_hits(design, group, ignore)

        for i in range(1, len(samples)):
            h = hits(samples[i])
            if not h:
                continue
            lo, hi = 0.0, 1.0
            while (hi - lo) > 0.01:
                mid = (lo + hi) / 2.0
                if hits(along(samples[i - 1], mid)):
                    hi = mid
                else:
                    lo = mid
            chosen = along(samples[i - 1], lo)
            blocked = True
            for x, y in h:
                for z in (x, y):
                    if z not in group and z not in blockers:
                        blockers.append(z)
            if not blockers:
                blockers = [z for pair in h for z in pair if z not in blockers]
            break
        return RigidDragResult(dict(chosen), blocked, blockers, length_limited)
    finally:
        for pid, (edge, off, origin) in saved.items():
            pt = design.points[pid]
            pt.edge, pt.offset, pt.origin = edge, off, origin


# ---------------------------------------------------------------------------
# Stick length editing and duplication
# ---------------------------------------------------------------------------

DUPLICATE_GAP = 1.0     # mm between a stick and its copy (step = width + gap)


@dataclass
class LengthResult:
    sid: str
    point: str              # the end point that now defines the length
    new_point: bool         # True: the old end was shared, so a new point was made
    length: float           # resulting total length (incl. caps)
    changed: bool = True


@dataclass
class DuplicateResult:
    sid: str
    layer_changed: bool     # no free spot on the layer: copy sits on the same spot
    shift: float            # signed mm along the edges (0 when layer_changed)


def _edge_segment(width: float, height: float, edge: str) -> Tuple[Vec, Vec]:
    """Edge as a segment running in the direction of increasing t."""
    W, H = float(width), float(height)
    return {"bottom": ((0.0, 0.0), (W, 0.0)), "right": ((W, 0.0), (W, H)),
            "top": ((0.0, H), (W, H)), "left": ((0.0, 0.0), (0.0, H))}[edge]


def perimeter_points_at_distance(width: float, height: float, centre: Vec,
                                 dist: float) -> List[Tuple[str, float, Vec]]:
    """Frame-perimeter points exactly ``dist`` from ``centre``: (edge, t, xy)."""
    out: List[Tuple[str, float, Vec]] = []
    for edge in EDGES:
        a, b = _edge_segment(width, height, edge)
        d = (b[0] - a[0], b[1] - a[1])
        L = math.hypot(*d)
        f = (a[0] - centre[0], a[1] - centre[1])
        qa = _dot(d, d)
        qb = 2.0 * _dot(f, d)
        qc = _dot(f, f) - dist * dist
        disc = qb * qb - 4.0 * qa * qc
        if disc < 0:
            continue
        r = math.sqrt(disc)
        for u in ((-qb - r) / (2 * qa), (-qb + r) / (2 * qa)):
            if -1e-9 <= u <= 1 + 1e-9:
                u = max(0.0, min(1.0, u))
                xy = (a[0] + d[0] * u, a[1] + d[1] * u)
                if not any(_dist(xy, o[2]) < 1e-6 for o in out):   # corners: keep once
                    out.append((edge, u * L, xy))
    return out


def _snapshot(design: "FrameDesign"):
    return copy.deepcopy(design.points), copy.deepcopy(design.sticks)


def _restore(design: "FrameDesign", snap) -> None:
    design.points, design.sticks = copy.deepcopy(snap[0]), copy.deepcopy(snap[1])


def set_stick_length(design: "FrameDesign", sid: str, length: float,
                     keep: str = "start") -> LengthResult:
    """Give a stick a new total length (axis + 2 caps) by moving ONE end point
    along the frame perimeter. ``keep`` is the end that stays fixed.

    The moving end goes to the perimeter position that is exactly the right
    distance from the fixed end and nearest (shortest way round the frame,
    corners included) to where it is now.

    * If the moving end point is also used by other sticks or by other
      sticks' holes, this stick gets its own new point and the others stay
      where they are; this stick's holes tied to the old point follow.
    * Offset holes: with keep="start" they keep their offset from the start;
      with keep="end" they keep their distance from the fixed end.
    * Errors (ValueError, design left unchanged): length not above the two
      caps, nowhere on the perimeter at that distance, or a NEW same-layer
      overlap (pairs overlapping before the edit are not counted).
    """
    if sid not in design.sticks:
        raise ValueError(f"Unknown stick {sid}")
    if keep not in ("start", "end"):
        raise ValueError("keep must be 'start' or 'end'")
    st = design.sticks[sid]
    try:
        length = float(length)
    except (TypeError, ValueError):
        raise ValueError("Length must be a number")
    if not math.isfinite(length):
        raise ValueError("Length must be a finite number")
    if st.is_piece:
        raise ValueError(f"{sid} is a split piece: its length comes from the split; "
                         f"move the line's end points instead")
    ext = sum(design.end_ext(sid))
    axis_new = length - ext
    if axis_new <= 1e-6:
        raise ValueError(f"Length must be more than {ext:g} mm (the two caps)")
    fixed, move = (st.start, st.end) if keep == "start" else (st.end, st.start)
    axis_old = design.axis(sid)[3]
    if abs(axis_new - axis_old) < 1e-6:
        return LengthResult(sid, move, False, design.stick_length(sid), changed=False)
    W, H = design.width, design.height
    cands = perimeter_points_at_distance(W, H, design.point_xy(fixed), axis_new)
    if not cands:
        raise ValueError(f"No place on the frame edge is {length:g} mm long from {fixed}")
    P = 2.0 * (W + H)
    here = perimeter_param(W, H, *design.point_state(move))
    edge, t, _ = min(cands, key=lambda c: abs(_path_delta(P, here, perimeter_param(W, H, c[0], c[1]))))

    ignore = design.overlapping_pairs([sid])
    snap = _snapshot(design)
    users_sticks, users_holes = design.point_users(move)
    shared = any(x != sid for x in users_sticks) or any(x != sid for x, _ in users_holes)
    new_point = False
    try:
        if shared:
            pid = design.add_point(*design.point_xy(move), edge=edge)
            design._assign_point(pid, edge, t, keep_origin=False)
            if keep == "start":
                st.end = pid
            else:
                st.start = pid
            for h in st.holes:
                if h.point == move:
                    h.point = pid
            new_point = True
        else:
            pid = move
            design._assign_point(pid, edge, t, keep_origin=True)
        if keep == "end":
            for h in st.holes:
                if h.offset is not None:
                    h.offset += axis_new - axis_old
        hits = _stick_hits(design, [sid], ignore)
        if hits:
            others = sorted({o for pair in hits for o in pair if o != sid})
            raise ValueError(f"{length:g} mm would make {sid} overlap {', '.join(others)} "
                             f"on layer {st.layer}")
    except Exception:
        _restore(design, snap)
        raise
    return LengthResult(sid, pid, new_point, design.stick_length(sid))


def duplicate_stick(design: "FrameDesign", sid: str, gap: float = DUPLICATE_GAP) -> DuplicateResult:
    """Copy a stick (layer, size, holes) and place the copy next to it.

    Both end points of the copy are NEW edge points, each moved along its own
    edge (increasing t: +X on bottom/top, +Y on left/right) by the same
    signed distance. Distances are tried in steps of (width + gap) mm,
    +1 step, -1 step, +2, -2, ... and the first position that stays on the
    frame, stays no longer than a stick can be (ends on adjacent edges make
    the copy a little different in length) and does not overlap any stick on
    the same layer wins. If there is
    none, the copy goes on exactly the same spot on the next free layer.
    Raises ValueError (design unchanged) when neither works.

    Holes: offset holes are copied; holes tied to the stick's end points are
    tied to the copy's new points; anything else (holes tied to other
    points, linked holes) becomes an offset hole at the same distance along
    the stick.
    """
    if sid not in design.sticks:
        raise ValueError(f"Unknown stick {sid}")
    src = design.sticks[sid]
    step = src.width + float(gap)
    axis_src = design.axis(sid)[3]
    axis_limit = design.max_span(sid)
    sa, sb = design.point_state(src.start), design.point_state(src.end)

    def free(layer: int, a: Tuple[str, float], b: Tuple[str, float]) -> bool:
        tmp = FrameDesign(design.width, design.height)
        tmp.points["a"] = Point("a", a[0], a[1], default_origin(a[0]))
        tmp.points["b"] = Point("b", b[0], b[1], default_origin(b[0]))
        if tmp.axis_len_between("a", "b") < 1e-6:
            return False
        tmp.sticks["x"] = Stick("x", "a", "b", layer, src.width, src.cap_radius,
                                ends=list(src.ends), span=copy.copy(src.span),
                                line_ext=copy.copy(src.line_ext))
        axis = tmp.axis("x")[3]
        if axis < 1e-6 or axis > max(axis_limit, axis_src + 1e-6):
            return False                  # degenerate, or longer than a stick can be
        poly = tmp.stick_polygon("x")
        for oid, o in design.sticks.items():
            if o.layer != layer:
                continue
            q = design.stick_polygon(oid)
            if _bbox_near(poly, q, 0.0) and convex_overlap_depth(poly, q) > COLLISION_DEPTH:
                return False
        return True

    def moved(state, delta):
        edge, t = state
        t2 = t + delta
        if t2 < -1e-9 or t2 > design.edge_length(edge) + 1e-9:
            return None
        return (edge, max(0.0, min(design.edge_length(edge), t2)))

    plan = None
    longest = max(design.width, design.height)
    for k in range(1, int(longest // step) + 2):
        for sign in (1, -1):
            delta = sign * k * step
            a, b = moved(sa, delta), moved(sb, delta)
            if a and b and free(src.layer, a, b):
                plan = (src.layer, a, b, delta)
                break
        if plan:
            break
    layer_changed = False
    if plan is None:
        order = [l for l in LAYERS if l != src.layer]
        order.sort(key=lambda l: (l < src.layer, l))      # next layer up first
        for layer in order:
            if free(layer, sa, sb):
                plan = (layer, sa, sb, 0.0)
                layer_changed = True
                break
    if plan is None:
        raise ValueError("No free spot for a copy: every nearby position and layer is occupied")
    layer, a, b, delta = plan
    snap = _snapshot(design)
    try:
        pa = design.add_point(0, 0, edge=a[0])
        design._assign_point(pa, a[0], a[1], keep_origin=False)
        pb = design.add_point(0, 0, edge=b[0])
        design._assign_point(pb, b[0], b[1], keep_origin=False)
        label = f"{src.label} copy" if src.label else ""
        new = design.add_stick(pa, pb, layer, src.width, src.cap_radius, label)
        ns = design.sticks[new]
        ns.ends, ns.span, ns.line_ext = list(src.ends), copy.copy(src.span), copy.copy(src.line_ext)
        ns.splice_holes, ns.splice_gap = src.splice_holes, src.splice_gap
        for h in src.holes:
            if h.point is not None and h.point == src.start:
                design.add_hole(new, point=pa, diameter=h.diameter)
            elif h.point is not None and h.point == src.end:
                design.add_hole(new, point=pb, diameter=h.diameter)
            elif h.offset is not None and h.point is None and h.link is None:
                design.add_hole(new, offset=h.offset, diameter=h.diameter)
            else:
                try:
                    along = design.hole_local(sid, h)[0]
                except ValueError:
                    continue
                design.add_hole(new, offset=along, diameter=h.diameter)
    except Exception:
        _restore(design, snap)
        raise
    return DuplicateResult(new, layer_changed, delta)


# ---------------------------------------------------------------------------
# Splitting a long stick into butted pieces + splices
# ---------------------------------------------------------------------------

SPLIT_MAX_LENGTH = 100.0
SPLICE_LENGTH = 40.0
SPLICE_LAYERS = {1: (2,), 2: (3, 1), 3: (2,)}   # adjacent layer(s) to try, in order


@dataclass
class SplitResult:
    pieces: List[str]
    splices: List[str]
    joints: List[float]          # joint positions (mm from the start outer end)
    warnings: List[str] = field(default_factory=list)


def split_joints(total: float, max_length: float, min_piece: float) -> Tuple[List[float], List[str]]:
    """Joint positions for cutting ``total`` into pieces of at most
    ``max_length``: max, 2*max, ...; the last piece takes the rest. A rest
    shorter than ``min_piece`` is lengthened to ``min_piece`` by moving the
    last joint back (the piece before it gets shorter)."""
    notes: List[str] = []
    n = max(1, math.ceil(total / max_length - 1e-9))
    joints = [k * max_length for k in range(1, n)]
    if not joints:
        return [], notes
    rest = total - joints[-1]
    if rest < min_piece - 1e-9:
        moved = total - min_piece
        prev = joints[-2] if len(joints) > 1 else 0.0
        if moved - prev < min_piece - 1e-9:
            raise ValueError(f"Cannot split {total:.1f} mm: the last piece would be shorter "
                             f"than {min_piece:g} mm")
        notes.append(f"Last piece would be only {rest:.1f} mm, so the last joint moved from "
                     f"{joints[-1]:g} to {moved:g} mm (last piece {min_piece:g} mm)")
        joints[-1] = moved
    return joints, notes


HOLE_MODES = ("1-1", "1-2", "2-1", "2-2")
SPLICE_HOLE_GAP = 10.0


def parse_hole_mode(mode) -> Tuple[int, int]:
    """"1-2" -> (1, 2): holes on the left (start) / right (end) side of the
    joint. Plain 1 or 2 (older callers) means the same count on both sides."""
    if isinstance(mode, int) and not isinstance(mode, bool):
        mode = f"{mode}-{mode}"
    text = str(mode).strip()
    if text in ("1", "2"):
        text = f"{text}-{text}"
    if text not in HOLE_MODES:
        raise ValueError(f"Holes must be one of {', '.join(HOLE_MODES)} (left-right of the splice)")
    a, b = text.split("-")
    return int(a), int(b)


def splice_hole_positions(splice_length: float, cap_radius: float, hole_diameter: float,
                          per_side, gap: float = SPLICE_HOLE_GAP) -> List[float]:
    """Distances from the joint of the splice holes on ONE side, outermost
    first. The outer hole sits on the splice's cap centre (the furthest
    place that is still not 'near the end'); with 2 holes the inner one is
    ``gap`` mm closer to the joint. (Old API: no margin checks; see
    splice_side_layout.)"""
    return splice_side_layout(splice_length, cap_radius, hole_diameter, per_side, gap)[0]


def splice_side_layout(splice_length: float, cap_radius: float, hole_diameter: float,
                       count, gap: float = SPLICE_HOLE_GAP) -> Tuple[List[float], List[str]]:
    """(distances from the joint, warnings) for one side of a splice."""
    count = int(count)
    if count not in (1, 2):
        raise ValueError("A side of the splice can have 1 or 2 holes")
    r = hole_diameter / 2.0
    outer = splice_length / 2.0 - cap_radius
    face_min = r + HOLE_WALL                 # wood between the hole and the butt face
    if outer < face_min - 1e-9:
        raise ValueError(f"Splice {splice_length:g} mm is too short for its holes "
                         f"(needs at least {2 * (cap_radius + face_min):g} mm)")
    if count == 1:
        return [outer], []
    gap = float(gap)
    if not math.isfinite(gap) or gap <= 0:
        raise ValueError("Hole gap must be a positive number")
    inner = outer - gap
    if inner <= 0:
        raise ValueError(f"Hole gap {gap:g} mm puts the inner hole on or past the joint "
                         f"(max gap {outer:g} mm)")
    warns: List[str] = []
    if inner - r < HOLE_WALL - 1e-9:
        wood = inner - r
        if wood < -1e-9:
            warns.append(f"inner splice hole crosses the butt face by {-wood:.1f} mm")
        else:
            warns.append(f"inner splice hole is only {wood:.1f} mm from the butt face "
                         f"(min {HOLE_WALL:g} mm)")
    if gap - hole_diameter < HOLE_WALL - 1e-9:
        warns.append(f"the two splice holes on one side are only "
                     f"{max(gap - hole_diameter, 0):.1f} mm apart (min {HOLE_WALL:g} mm)")
    return [outer, inner], warns


def _hole_near(design: "FrameDesign", sid: str, spos: float, r: float) -> Optional[str]:
    """Id of a hole of piece ``sid`` that would clash with a new hole at
    line position ``spos`` (radius r), else None."""
    k0 = design.end_ext(sid)[0]
    s0 = design.piece_range(sid)[0]
    for h in design.sticks[sid].holes:
        try:
            t, off = design.hole_local(sid, h)
        except ValueError:
            continue
        if math.hypot(s0 + k0 + t - spos, off) < r + h.radius + HOLE_WALL:
            return h.id
    return None


def split_stick(design: "FrameDesign", sid: str, max_length: float = SPLIT_MAX_LENGTH,
                splice_length: float = SPLICE_LENGTH, holes_per_side="1-1",
                hole_diameter: float = DEFAULT_HOLE_DIAMETER,
                hole_gap: float = SPLICE_HOLE_GAP) -> SplitResult:
    """Cut a too-long stick into butted pieces with a splice over each joint.

    Coordinates are along the stick on its total length: 0 = start outer
    end, L = end outer end. Joints at max, 2*max, ...; e.g. 200 with max
    100 -> pieces 0-100 and 100-200, splice 80-120 on the next layer.

    * Pieces keep layer, width and cap; labels get " #1", " #2"... The
      first piece keeps the stick id. Ends at joints are flat (butted);
      the outer ends keep their shape. All pieces/splices keep the stick's
      two frame points and store their ``span`` along that line, so no
      interior frame points are made and dragging an end point moves the
      whole group.
    * Splices: round ends, centred on the joint, on the adjacent layer
      (L1->L2, L2->L3 else L1, L3->L2). If every choice overlaps a stick,
      the splice is still made on the first choice and a warning names
      the stick.
    * Splice holes: ``holes_per_side`` = "L-R" (1-1, 1-2, 2-1, 2-2), the
      number of holes on the left (start) / right (end) side of the joint.
      1 hole: on the splice's cap centre; 2 holes: that one plus one
      ``hole_gap`` mm closer to the joint (warnings if too close to the
      butt face or to each other). A side with 1 hole is a hinge;
      each gets a matching linked hole in the piece under it (= a pin);
      where the piece already has a hole that would clash (e.g. a short
      last piece's end hole), the splice hole links to that one instead.
      One hole per side is a hinge; use 2 for a stiff joint.
    * Old holes go to the piece that covers their position (ids kept);
      one too close to a joint is reported (Checks flags it too).

    Raises ValueError, leaving the design unchanged, when the stick
    already fits, is itself a split piece, or the numbers do not work.
    """
    if sid not in design.sticks:
        raise ValueError(f"Unknown stick {sid}")
    st = design.sticks[sid]
    if st.is_piece:
        raise ValueError(f"{sid} is already a split piece")
    try:
        max_length, splice_length = float(max_length), float(splice_length)
        hole_gap = float(hole_gap)
        hole_mode = parse_hole_mode(holes_per_side)
    except (TypeError, ValueError) as e:
        if isinstance(e, ValueError) and "Holes must" in str(e):
            raise
        raise ValueError("Max length, splice length and hole gap must be numbers")
    if not (math.isfinite(max_length) and max_length > 0):
        raise ValueError("Max length must be a positive number")
    if not math.isfinite(splice_length) or splice_length <= 0:
        raise ValueError("Splice length must be a positive number")
    if splice_length > max_length + 1e-9:
        raise ValueError("Splice length must not be more than the max length")
    R = st.cap_radius
    side_offs = [splice_side_layout(splice_length, R, hole_diameter, n, hole_gap) for n in hole_mode]
    total = design.stick_length(sid)
    if total <= max_length + 1e-6:
        raise ValueError(f"{sid} is {total:.1f} mm, already within {max_length:g} mm")
    min_piece = max(2.0 * R, splice_length / 2.0)
    joints, warnings = split_joints(total, max_length, min_piece)
    sides = {name: [x[0].upper() + x[1:] for x in w] for (_, w), name in zip(side_offs, ("left", "right"))}
    seen = []
    for name in ("left", "right"):
        for x in sides[name]:
            if x not in seen:
                seen.append(x)
    for x in seen:
        where = [n for n in ("left", "right") if x in sides[n]]
        warnings.append(x + f" ({' and '.join(where)} side)")
    if max_length > design.usable_length + 1e-6:
        warnings.append(f"Max length {max_length:g} mm is more than the usable stock "
                        f"{design.usable_length:g} mm: pieces will be too long")

    k0, k1 = design.end_ext(sid)
    hole_s = []
    for h in st.holes:
        try:
            hole_s.append((h, design.hole_local(sid, h)[0] + k0))
        except ValueError:
            hole_s.append((h, None))
    snap = _snapshot(design)
    base = st.label or sid
    bounds = [0.0] + joints + [None]
    try:
        old_holes = list(st.holes)
        st.holes = []
        orig_ends = list(st.ends)
        pieces = []
        for i in range(len(bounds) - 1):
            if i == 0:
                pid = sid
            else:
                pid = design.add_stick(st.start, st.end, st.layer, st.width, R, "")
            ps = design.sticks[pid]
            ps.label = f"{base} #{i + 1}"
            ps.span = [bounds[i], bounds[i + 1]]
            ps.line_ext = [k0, k1]
            ps.ends = [orig_ends[0] if i == 0 else "flat",
                       orig_ends[1] if i == len(bounds) - 2 else "flat"]
            pieces.append(pid)

        def piece_at(spos: float) -> int:
            idx = 0
            for i, j in enumerate(joints):
                if spos >= j:
                    idx = i + 1
            return idx

        def start_s(i: int) -> float:       # s of piece i's hole reference (axis start)
            return bounds[i] + (k0 if i == 0 and orig_ends[0] == "round" else 0.0)

        for h, spos in hole_s:
            i = 0 if spos is None else piece_at(spos)
            if h.offset is not None and h.point is None and h.link is None:
                h.offset = spos - start_s(i)
            design.sticks[pieces[i]].holes.append(h)
            if spos is not None:
                for j in joints:
                    if abs(spos - j) < h.radius + HOLE_WALL - 1e-9:
                        warnings.append(f"Hole {h.id} at {spos:.1f} mm is on the joint at {j:g} mm")

        splices = []
        for k, j in enumerate(joints):
            sp = design.add_stick(st.start, st.end, st.layer, st.width, R, f"{base} splice {k + 1}")
            ss = design.sticks[sp]
            ss.span = [j - splice_length / 2.0, j + splice_length / 2.0]
            ss.line_ext = [k0, k1]
            ss.ends = ["round", "round"]
            ss.splice_holes = f"{hole_mode[0]}-{hole_mode[1]}"
            ss.splice_gap = hole_gap if 2 in hole_mode else None
            choices = SPLICE_LAYERS[st.layer]
            chosen, blockers = None, []
            for layer in choices:
                ss.layer = layer
                poly = design.stick_polygon(sp)
                hits = [o for o, os_ in design.sticks.items()
                        if o != sp and os_.layer == layer
                        and _bbox_near(poly, design.stick_polygon(o), 0.0)
                        and convex_overlap_depth(poly, design.stick_polygon(o)) > COLLISION_DEPTH]
                if not hits:
                    chosen = layer
                    break
                blockers.append((layer, hits))
            if chosen is None:
                ss.layer = choices[0]
                what = "; ".join(f"L{l}: {', '.join(h)}" for l, h in blockers)
                warnings.append(f"Splice {sp} at {j:g} mm overlaps {what} (kept on L{choices[0]})")
            a_s = ss.span[0] + R                      # splice axis start (round end)
            for (side, piece), (offs, _) in zip(((-1, pieces[k]), (1, pieces[k + 1])), side_offs):
                for off in offs:
                    spos = j + side * off
                    near = _hole_near(design, piece, spos, hole_diameter / 2.0)
                    if near is not None:     # reuse the piece's hole there as the pin
                        design.add_hole(sp, link=near, diameter=hole_diameter)
                        continue
                    hid = design.add_hole(sp, offset=spos - a_s, diameter=hole_diameter)
                    design.add_hole(piece, link=hid, diameter=hole_diameter)
            splices.append(sp)
    except Exception:
        _restore(design, snap)
        raise
    return SplitResult(pieces, splices, joints, warnings)


# ---------------------------------------------------------------------------
# Sample
# ---------------------------------------------------------------------------

def sample_design(with_collision: bool = True) -> FrameDesign:
    """Small Warren-like frame 90 x 60: chords on L1, verticals and one
    diagonal on L2, the other diagonal on L3 (pins skip L2 -> spacer
    warning). Optionally one brace on L2 that hits the right vertical."""
    d = FrameDesign(90, 60, name="Sample Warren 90x60")
    bl = d.add_point(0, 0)
    br = d.add_point(90, 0, edge="bottom", origin="right")
    tl = d.add_point(0, 60, edge="top", origin="left")
    tr = d.add_point(90, 60, edge="top", origin="right")
    b1 = d.add_point(14, 0)
    t1 = d.add_point(38, 60, edge="top")
    t2 = d.add_point(52, 60, edge="top")
    b2 = d.add_point(76, 0, edge="bottom", origin="right")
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
        # Both ends on the frame: bottom edge and right edge. The stick
        # still crosses the right vertical on layer 2 (a deliberate collision).
        c1 = d.add_point(70, 60)
        c2 = d.add_point(90, 20)
        d.add_stick(c1, c2, 2, label="Brace")
    return d
