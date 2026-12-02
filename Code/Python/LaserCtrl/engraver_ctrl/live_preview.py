"""Live Machine-tab G-code preview: parse, classify progress, draw on a Canvas.

Progress heuristic (current = real execution, not buffered 'ok')
----------------------------------------------------------------
GRBL 'ok' only means a line entered the planner, so the sent-line index
runs ahead of the head. Classification therefore uses:

1. sent_line: 1-based index of the last line accepted ('ok') by GRBL.
2. queued: planner blocks still queued (Bf capacity minus free). 0 if unknown.
3. done_line = max(0, sent_line - queued).
   Segments with line_index < done_line are tentatively done; segments
   with line_index > sent_line are upcoming. The closed window
   [done_line, sent_line] is "executed-ish .. last sent".
4. When a work position (WPos) is available, the current segment is the
   nearest window segment to that point (projection onto the segment or
   tessellated arc), provided the distance is within SNAP_TOL_MM (then a
   looser fallback). Window segments before it become done, those after
   become upcoming. The head marker is always drawn at WPos (work /
   relative coordinates).
5. If WPos is missing or not near any window segment, fall back to the
   line heuristic: current is the first segment of line done_line + 1
   (or of sent_line when the planner appears empty). The head is then
   placed at the start of the current segment, or the end of the last
   done segment.

Static preview (file loaded, not running) shows the whole path in the
default cut/travel colours with no current highlight and no head.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from typing import Iterable, List, Optional, Sequence, Tuple

from common.ui import canvas_font
from engraver_ctrl.gcode_arcs import interpolate_g2g3

Point = Tuple[float, float]

# Canvas styling
CUT_UPCOMING = "#c4c4c4"
CUT_DONE = "#1e4e8c"
CUT_CURRENT = "#e67a00"
CUT_STATIC = "#333333"
TRAVEL_UPCOMING = "#d2d2d2"
TRAVEL_DONE = "#8aa8c8"
TRAVEL_CURRENT = "#e67a00"
TRAVEL_STATIC = "#4a86c8"
HEAD_FILL = "#e01818"
HEAD_OUTLINE = "#7a0000"
GRID_LINE = "#e6e6e6"
GRID_TEXT = "#888888"
ORIGIN_COLOR = "#999999"

CUT_WIDTH = 2
CUT_CURRENT_WIDTH = 3
TRAVEL_WIDTH = 1
TRAVEL_DASH = (5, 4)

# WPos must be this close (mm) to a window segment to snap "current".
SNAP_TOL_MM = 2.0
SNAP_TOL_LOOSE_MM = 8.0

TOKEN_RE = re.compile(r"([A-Za-z])\s*(-?\d+\.?\d*)")
COMMENT_PAREN_RE = re.compile(r"\(.*?\)")


@dataclass
class MotionSegment:
    """One motion command: a straight move or a tessellated arc polyline."""

    kind: str  # "cut" or "travel"
    line_index: int
    x1: float
    y1: float
    x2: float
    y2: float
    points: Tuple[Point, ...]
    arc: bool = False
    command: str = ""
    item: Optional[int] = field(default=None, compare=False)


def strip_gcode_line(raw: str) -> str:
    line = (raw or "").split(";")[0]
    line = COMMENT_PAREN_RE.sub("", line)
    return line.strip()


def _axis_target(current: float, params: dict, axis: str, absolute: bool) -> float:
    if axis not in params:
        return current
    return params[axis] if absolute else current + params[axis]


def parse_motion_segments(lines: Sequence[str]) -> List[MotionSegment]:
    """Parse G0/G1/G2/G3 moves, honouring G90/G91 and modal motion.

    `line_index` is 1-based in *lines* (the same list Run GCODE sends,
    empty lines already removed). Each G2/G3 becomes one polyline
    segment, not one item per tessellation step.
    """
    segments: List[MotionSegment] = []
    x = y = 0.0
    absolute = True
    motion: Optional[int] = None

    for idx, raw in enumerate(lines, start=1):
        line = strip_gcode_line(raw)
        if not line:
            continue

        g_codes: List[int] = []
        params = {}
        for letter, value in TOKEN_RE.findall(line):
            key = letter.upper()
            number = float(value)
            if key == "G":
                g_codes.append(int(number))
            else:
                params[key] = number

        for g in g_codes:
            if g == 90:
                absolute = True
            elif g == 91:
                absolute = False
            elif g in (0, 1, 2, 3):
                motion = g

        if motion is None:
            continue

        tx = _axis_target(x, params, "X", absolute)
        ty = _axis_target(y, params, "Y", absolute)
        has_xy = "X" in params or "Y" in params
        if not has_xy and motion in (0, 1):
            continue

        if motion in (2, 3):
            try:
                pts = interpolate_g2g3(
                    x, y, tx, ty,
                    clockwise=(motion == 2),
                    i=params.get("I"),
                    j=params.get("J"),
                    r=params.get("R"),
                )
            except ValueError:
                pts = []
            if not pts:
                if abs(tx - x) <= 1e-12 and abs(ty - y) <= 1e-12:
                    x, y = tx, ty
                    continue
                pts = [(tx, ty)]
            points = ((x, y),) + tuple((float(px), float(py)) for px, py in pts)
            segments.append(MotionSegment(
                kind="cut",
                line_index=idx,
                x1=x, y1=y, x2=tx, y2=ty,
                points=points,
                arc=True,
                command=line,
            ))
            x, y = tx, ty
            continue

        if abs(tx - x) <= 1e-12 and abs(ty - y) <= 1e-12:
            continue
        segments.append(MotionSegment(
            kind="travel" if motion == 0 else "cut",
            line_index=idx,
            x1=x, y1=y, x2=tx, y2=ty,
            points=((x, y), (tx, ty)),
            arc=False,
            command=line,
        ))
        x, y = tx, ty

    return segments


def _point_segment_distance(
    px: float, py: float, x1: float, y1: float, x2: float, y2: float
) -> Tuple[float, float, Point]:
    """Return (distance, unclamped t, clamped projection)."""
    dx, dy = x2 - x1, y2 - y1
    length2 = dx * dx + dy * dy
    if length2 <= 1e-18:
        return math.hypot(px - x1, py - y1), 0.0, (x1, y1)
    t = ((px - x1) * dx + (py - y1) * dy) / length2
    t_clamp = 0.0 if t < 0.0 else 1.0 if t > 1.0 else t
    proj = (x1 + t_clamp * dx, y1 + t_clamp * dy)
    return math.hypot(px - proj[0], py - proj[1]), t, proj


def segment_distance(
    segment: MotionSegment, wpos: Sequence[float]
) -> Tuple[float, float, Point]:
    """Distance from WPos to a (poly)line, plus t in [~0, ~1] along it."""
    px, py = float(wpos[0]), float(wpos[1])
    points = segment.points or ((segment.x1, segment.y1), (segment.x2, segment.y2))
    if len(points) < 2:
        return math.hypot(px - points[0][0], py - points[0][1]), 0.0, points[0]

    lengths = [
        math.hypot(x2 - x1, y2 - y1)
        for (x1, y1), (x2, y2) in zip(points, points[1:])
    ]
    total = sum(lengths) or 0.0
    best_d = float("inf")
    best_t = 0.0
    best_proj = points[0]
    acc = 0.0
    last = len(lengths) - 1
    for i, ((x1, y1), (x2, y2)) in enumerate(zip(points, points[1:])):
        dist, t, proj = _point_segment_distance(px, py, x1, y1, x2, y2)
        if dist < best_d:
            if total <= 0:
                gt = 0.0
            else:
                t_clamped = 0.0 if t < 0.0 else 1.0 if t > 1.0 else t
                gt = (acc + t_clamped * lengths[i]) / total
                if i == last and t > 1.0:
                    gt = 1.0 + (t - 1.0) * (lengths[i] / total)
                elif i == 0 and t < 0.0:
                    gt = t * (lengths[i] / total)
            best_d, best_t, best_proj = dist, gt, proj
        acc += lengths[i]
    return best_d, best_t, best_proj


def classify_run_progress(
    segments: Sequence[MotionSegment],
    sent_line: int = 0,
    queued: int = 0,
    wpos: Optional[Sequence[float]] = None,
    snap_tol: float = SNAP_TOL_MM,
    snap_tol_loose: float = SNAP_TOL_LOOSE_MM,
) -> Tuple[List[str], Optional[Point], Optional[int]]:
    """Classify each segment as 'done', 'current', or 'upcoming'.

    Returns (states, head_xy, current_index). See the module docstring
    for the planner-window + WPos heuristic.
    """
    n = len(segments)
    states = ["upcoming"] * n
    if n == 0 or not sent_line or sent_line <= 0:
        head = (float(wpos[0]), float(wpos[1])) if wpos is not None else None
        return states, head, None

    sent_line = int(sent_line)
    queued = max(0, int(queued or 0))
    done_line = max(0, sent_line - queued)

    window = [
        i for i, seg in enumerate(segments)
        if done_line <= seg.line_index <= sent_line
    ]
    for i, seg in enumerate(segments):
        if seg.line_index < done_line:
            states[i] = "done"
        elif seg.line_index > sent_line:
            states[i] = "upcoming"

    current_idx: Optional[int] = None
    if wpos is not None and window:
        best = None  # (dist, t, index)
        for i in window:
            dist, t, _proj = segment_distance(segments[i], wpos)
            if best is None or dist < best[0] - 1e-9:
                best = (dist, t, i)
            elif abs(dist - best[0]) <= 1e-9:
                # Prefer a hit in the interior, then a later t (moving on).
                if 0.0 <= t <= 1.0 and not (0.0 <= best[1] <= 1.0):
                    best = (dist, t, i)
        if best is not None and best[0] <= max(snap_tol, snap_tol_loose):
            dist, t, idx = best
            if t >= 0.999 and idx != window[-1]:
                # Head is essentially at this segment's end: the next
                # window segment (same joint) is the one being cut.
                nxt = window[window.index(idx) + 1]
                if best[0] <= snap_tol or segment_distance(segments[nxt], wpos)[0] <= snap_tol_loose:
                    idx = nxt
            if best[0] <= snap_tol or (best[0] <= snap_tol_loose and 0.0 <= t <= 1.05):
                current_idx = idx

    if current_idx is None and window:
        if done_line >= sent_line:
            current_idx = window[0]
        else:
            after = [i for i in window if segments[i].line_index > done_line]
            current_idx = after[0] if after else window[0]

    for i in window:
        if current_idx is None:
            states[i] = "done" if segments[i].line_index <= done_line else "upcoming"
        elif i < current_idx:
            states[i] = "done"
        elif i > current_idx:
            states[i] = "upcoming"
        else:
            states[i] = "current"

    if wpos is not None:
        head: Optional[Point] = (float(wpos[0]), float(wpos[1]))
    elif current_idx is not None:
        seg = segments[current_idx]
        head = (seg.x1, seg.y1)
    else:
        done_idxs = [i for i, st in enumerate(states) if st == "done"]
        if done_idxs:
            seg = segments[done_idxs[-1]]
            head = (seg.x2, seg.y2)
        else:
            head = None

    return states, head, current_idx


def _style_for(kind: str, state: str, running: bool) -> dict:
    if not running:
        if kind == "travel":
            return {"fill": TRAVEL_STATIC, "width": TRAVEL_WIDTH, "dash": TRAVEL_DASH}
        return {"fill": CUT_STATIC, "width": CUT_WIDTH, "dash": ()}
    if kind == "travel":
        fill = {
            "done": TRAVEL_DONE,
            "current": TRAVEL_CURRENT,
            "upcoming": TRAVEL_UPCOMING,
        }.get(state, TRAVEL_UPCOMING)
        width = CUT_CURRENT_WIDTH if state == "current" else TRAVEL_WIDTH
        return {"fill": fill, "width": width, "dash": TRAVEL_DASH}
    fill = {
        "done": CUT_DONE,
        "current": CUT_CURRENT,
        "upcoming": CUT_UPCOMING,
    }.get(state, CUT_UPCOMING)
    width = CUT_CURRENT_WIDTH if state == "current" else CUT_WIDTH
    return {"fill": fill, "width": width, "dash": ()}


class LiveGcodePreview:
    """Canvas renderer: create path items once, restyle with itemconfig."""

    def __init__(self, canvas):
        self.canvas = canvas
        self.segments: List[MotionSegment] = []
        self.states: List[str] = []
        self.running = False
        self.head_xy: Optional[Point] = None
        self.min_x = 0.0
        self.max_x = 100.0
        self.min_y = 0.0
        self.max_y = 100.0
        self.scale = 1.0
        self.offset_x = 0.0
        self.offset_y = 0.0
        self._head_items: List[int] = []
        self._message_item = None
        self._last_states: List[str] = []
        self._last_running = False

    # Compatibility with the previous GcodePreviewRenderer / arc tests.
    @property
    def steps(self):
        return self.segments

    @property
    def current_step(self):
        return len(self.segments)

    def load(self, content: str) -> None:
        lines = [ln.strip() for ln in (content or "").splitlines() if ln.strip()]
        self.load_lines(lines)

    def load_lines(self, lines: Sequence[str]) -> None:
        self.segments = parse_motion_segments(lines)
        self.states = ["upcoming"] * len(self.segments)
        self.running = False
        self.head_xy = None
        self._last_states = []
        self._last_running = False
        self.calculate_bounds()
        self.rebuild()

    def clear(self) -> None:
        self.segments = []
        self.states = []
        self.head_xy = None
        self.running = False
        self.canvas.delete("all")
        self._head_items = []
        self._message_item = None
        self._last_states = []

    def show_message(self, message: str) -> None:
        self.clear()
        canvas = self.canvas
        width = max(canvas.winfo_width(), 1)
        height = max(canvas.winfo_height(), 1)
        self._message_item = canvas.create_text(
            width / 2, height / 2,
            text=message,
            fill="red",
            justify="center",
        )

    def calculate_bounds(self) -> None:
        if not self.segments:
            self.min_x, self.max_x = 0.0, 100.0
            self.min_y, self.max_y = 0.0, 100.0
            return
        xs: List[float] = []
        ys: List[float] = []
        for seg in self.segments:
            for px, py in seg.points:
                xs.append(px)
                ys.append(py)
        self.min_x, self.max_x = min(xs), max(xs)
        self.min_y, self.max_y = min(ys), max(ys)
        if self.min_x == self.max_x:
            self.min_x -= 10
            self.max_x += 10
        if self.min_y == self.max_y:
            self.min_y -= 10
            self.max_y += 10
        # A little padding so strokes are not clipped at the edge.
        pad_x = 0.05 * (self.max_x - self.min_x) or 1.0
        pad_y = 0.05 * (self.max_y - self.min_y) or 1.0
        self.min_x -= pad_x
        self.max_x += pad_x
        self.min_y -= pad_y
        self.max_y += pad_y

    def recompute_transform(self) -> None:
        width = self.canvas.winfo_width()
        height = self.canvas.winfo_height()
        if width <= 1:
            width = 800
        if height <= 1:
            height = 600
        margin = 36
        data_width = self.max_x - self.min_x
        data_height = self.max_y - self.min_y
        scale_x = (width - margin * 2) / data_width
        scale_y = (height - margin * 2) / data_height
        self.scale = min(scale_x, scale_y)
        drawing_width = data_width * self.scale
        drawing_height = data_height * self.scale
        self.offset_x = (width - drawing_width) / 2
        self.offset_y = (height - drawing_height) / 2

    def transform(self, x: float, y: float) -> Point:
        """Map machine (X right, Y up) onto the canvas (Y down)."""
        sx = self.offset_x + (x - self.min_x) * self.scale
        sy = self.offset_y + (self.max_y - y) * self.scale
        return sx, sy

    def choose_grid_step(self, span: float) -> float:
        if span <= 0:
            return 10
        raw_step = span / 10
        magnitude = 10 ** math.floor(math.log10(raw_step))
        for mult in (1, 2, 5, 10):
            step = magnitude * mult
            if step >= raw_step:
                return step
        return magnitude * 10

    def _draw_grid(self) -> None:
        canvas = self.canvas
        step_x = self.choose_grid_step(self.max_x - self.min_x)
        step_y = self.choose_grid_step(self.max_y - self.min_y)
        font = canvas_font()
        x = math.floor(self.min_x / step_x) * step_x
        while x <= self.max_x + 1e-9:
            px1, py1 = self.transform(x, self.min_y)
            px2, py2 = self.transform(x, self.max_y)
            canvas.create_line(px1, py1, px2, py2, fill=GRID_LINE, tags=("grid",))
            canvas.create_text(
                px1 + 2, py1 - 2, text=f"{x:g}", font=font,
                anchor="sw", fill=GRID_TEXT, tags=("grid",),
            )
            x += step_x
        y = math.floor(self.min_y / step_y) * step_y
        while y <= self.max_y + 1e-9:
            px1, py1 = self.transform(self.min_x, y)
            px2, py2 = self.transform(self.max_x, y)
            canvas.create_line(px1, py1, px2, py2, fill=GRID_LINE, tags=("grid",))
            canvas.create_text(
                px1 + 2, py1 + 2, text=f"{y:g}", font=font,
                anchor="nw", fill=GRID_TEXT, tags=("grid",),
            )
            y += step_y
        # Origin marker when (0, 0) is in view.
        if self.min_x <= 0 <= self.max_x and self.min_y <= 0 <= self.max_y:
            ox, oy = self.transform(0, 0)
            canvas.create_line(ox - 6, oy, ox + 6, oy, fill=ORIGIN_COLOR, tags=("grid",))
            canvas.create_line(ox, oy - 6, ox, oy + 6, fill=ORIGIN_COLOR, tags=("grid",))

    def _draw_legend(self) -> None:
        canvas = self.canvas
        width = max(canvas.winfo_width(), 1)
        x = width - 12
        y = 12
        font = canvas_font()
        rows = (
            (CUT_DONE, "Done", False, CUT_WIDTH),
            (CUT_CURRENT, "Current", False, CUT_CURRENT_WIDTH),
            (CUT_UPCOMING, "Upcoming", False, CUT_WIDTH),
            (TRAVEL_STATIC, "Travel", True, TRAVEL_WIDTH),
            (HEAD_FILL, "Head", False, 0),
        )
        for color, label, dashed, width_px in rows:
            if width_px == 0:
                canvas.create_oval(
                    x - 86, y, x - 76, y + 10,
                    fill=color, outline=HEAD_OUTLINE, tags=("legend",),
                )
            else:
                opts = {"fill": color, "width": width_px, "tags": ("legend",)}
                if dashed:
                    opts["dash"] = TRAVEL_DASH
                canvas.create_line(x - 86, y + 5, x - 54, y + 5, **opts)
            canvas.create_text(
                x - 48, y + 5, text=label, font=font,
                anchor="w", fill="#444444", tags=("legend",),
            )
            y += 14

    def _screen_xy(self, points: Sequence[Point]) -> List[float]:
        coords: List[float] = []
        for x, y in points:
            sx, sy = self.transform(x, y)
            coords.extend((sx, sy))
        return coords

    def _apply_item_style(self, segment: MotionSegment, state: str, running: bool) -> None:
        if segment.item is None:
            return
        style = _style_for(segment.kind, state, running)
        # Tk does not accept dash=() to clear a dash on all builds;
        # use a very large gap-free dash via state if needed.
        kwargs = {"fill": style["fill"], "width": style["width"]}
        if style["dash"]:
            kwargs["dash"] = style["dash"]
        else:
            kwargs["dash"] = ()
        try:
            self.canvas.itemconfig(segment.item, **kwargs)
        except Exception:
            # Some Tk builds reject dash=(); redraw the item style without it.
            kwargs.pop("dash", None)
            try:
                self.canvas.itemconfig(segment.item, **kwargs)
                # Recreate undashed travel/cut if a previous dash sticks.
                if not style["dash"]:
                    self.canvas.itemconfig(segment.item, dash=())
            except Exception:
                pass

    def _create_head(self) -> None:
        canvas = self.canvas
        r = 5
        # Placeholder at (0, 0) canvas; hidden until a head position exists.
        oval = canvas.create_oval(
            -20, -20, -10, -10,
            fill=HEAD_FILL, outline=HEAD_OUTLINE, width=1,
            tags=("head",), state="hidden",
        )
        h1 = canvas.create_line(
            0, 0, 0, 0, fill=HEAD_OUTLINE, width=1, tags=("head",), state="hidden",
        )
        h2 = canvas.create_line(
            0, 0, 0, 0, fill=HEAD_OUTLINE, width=1, tags=("head",), state="hidden",
        )
        self._head_items = [oval, h1, h2]

    def _move_head(self, head_xy: Optional[Point], visible: bool) -> None:
        if not self._head_items:
            return
        state = "normal" if visible and head_xy is not None else "hidden"
        for item in self._head_items:
            self.canvas.itemconfig(item, state=state)
        if state == "hidden" or head_xy is None:
            return
        sx, sy = self.transform(head_xy[0], head_xy[1])
        r = 5
        c = 8
        self.canvas.coords(self._head_items[0], sx - r, sy - r, sx + r, sy + r)
        self.canvas.coords(self._head_items[1], sx - c, sy, sx + c, sy)
        self.canvas.coords(self._head_items[2], sx, sy - c, sx, sy + c)
        self.canvas.tag_raise("head")

    def rebuild(self) -> None:
        canvas = self.canvas
        canvas.delete("all")
        self._head_items = []
        self._message_item = None
        if not self.segments:
            return
        self.recompute_transform()
        self._draw_grid()
        for seg in self.segments:
            coords = self._screen_xy(seg.points)
            if len(coords) < 4:
                seg.item = None
                continue
            style = _style_for(
                seg.kind,
                "upcoming",
                running=False,
            )
            # Temporary; set_progress / reset will restyle immediately.
            kwargs = {
                "fill": style["fill"],
                "width": style["width"],
                "tags": ("path", seg.kind),
            }
            if style["dash"]:
                kwargs["dash"] = style["dash"]
            seg.item = canvas.create_line(*coords, **kwargs)
        self._draw_legend()
        self._create_head()
        # Re-apply the last known progress after a resize.
        if self._last_states and len(self._last_states) == len(self.segments):
            self.states = list(self._last_states)
            running = self._last_running
            self._last_states = []
            self.set_progress(self.states, self.head_xy, running=running)
        else:
            self.reset_to_static()

    def set_progress(
        self,
        states: Sequence[str],
        head_xy: Optional[Point],
        running: bool = True,
    ) -> None:
        self.states = list(states)
        self.head_xy = head_xy
        self.running = running
        if len(self.states) != len(self.segments):
            self.states = ["upcoming"] * len(self.segments)
        same_mode = running == self._last_running
        for i, seg in enumerate(self.segments):
            state = self.states[i] if i < len(self.states) else "upcoming"
            if (
                same_mode
                and i < len(self._last_states)
                and self._last_states[i] == state
            ):
                continue
            self._apply_item_style(seg, state, running)
        self._last_states = list(self.states)
        self._last_running = running
        self._move_head(head_xy, visible=running and head_xy is not None)

    def reset_to_static(self) -> None:
        self.running = False
        self.head_xy = None
        self.states = ["upcoming"] * len(self.segments)
        self.set_progress(self.states, None, running=False)

    def mark_all_done(self, head_xy: Optional[Point] = None) -> None:
        if not self.segments:
            return
        if head_xy is None:
            last = self.segments[-1]
            head_xy = (last.x2, last.y2)
        states = ["done"] * len(self.segments)
        self.set_progress(states, head_xy, running=True)

    def redraw(self) -> None:
        self.rebuild()


# Backward-compatible name used by older tests.
GcodePreviewRenderer = LiveGcodePreview
