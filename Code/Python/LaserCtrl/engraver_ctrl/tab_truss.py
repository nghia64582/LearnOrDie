"""Engraver / Truss: manual popsicle-stick frame designer (phase 1).

Place sticks freely by two points, add holes by hand, give every stick a
layer (1-3), check the design (lengths, holes, same-layer collisions,
pins) and save / load it as JSON. "Send to Small parts" turns every stick
into a Small parts piece.
"""

from __future__ import annotations

import math
import os
import tkinter as tk
from tkinter import filedialog, messagebox, ttk
from typing import List, Optional, Tuple

from common.ui import SIZE_MD, SIZE_SM, canvas_font, make_button, ui_font
from engraver_ctrl.frame_core import (
    DEFAULT_HOLE_DIAMETER,
    EDGE_SNAP,
    HOLE_MODES,
    EDGES,
    LAYERS,
    FrameDesign,
    Issue,
    default_origin,
    duplicate_stick,
    limit_move,
    origins_for,
    point_in_convex,
    project_to_perimeter,
    rigid_stick_drag,
    sample_design,
    stick_group,
    set_stick_length,
    split_stick,
)

LAYER_FILL = {1: "#cfe0f5", 2: "#ffd8a8", 3: "#c8ecc8"}
LAYER_EDGE = {1: "#4a7fb5", 2: "#c27a2c", 3: "#4f9a4f"}
SELECT_COLOR = "#d01818"
HILITE_COLOR = "#ff8c00"
BLOCK_FILL = "#f4a3a3"   # stick that just stopped a drag
POINT_COLOR = "#1f3f8f"
# layer appearance: fill stipple per mode ("" = solid fill, None = no fill).
# A stipple paints only part of the pixels, so lower layers show through.
FADE_MODES = {"Solid": "", "50%": "gray50", "25%": "gray25", "Outline": None}
PIN_COLOR = "#7a1028"
GRID_MINOR = "#f0f0f0"
GRID_MAJOR = "#dcdcdc"
FRAME_COLOR = "#555555"
HELP_POPUP_SIZE = "560x420"
PICK_PX = 8.0
UNDO_LIMIT = 200
END_CHOICES = ("round/round", "round/flat", "flat/round", "flat/flat")
TOOLS = (("select", "Select"), ("point", "Point"), ("stick", "Stick"),
         ("hole", "Hole"), ("delete", "Delete"))
TOOL_HINTS = {
    "select": "Click to select; drag a point along the frame edge, or drag a stick or hole. Same-layer sticks stop at contact. Right-drag pans, wheel zooms.",
    "point": "Click the frame edge to add a point (snaps to the nearest edge and the 1 mm grid).",
    "stick": "Click the start point, then the end point — both must be on the frame edge (Esc cancels).",
    "hole": "Click on a stick to drill a hole (snaps to edge points and other holes).",
    "delete": "Click a hole, point or stick to delete it (deleting a point removes its sticks).",
}
DESIGN_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                          "frame_designs")

HELP_TEXT = """\
Truss — stick frame designer

Coordinates
  mm, origin at the bottom-left frame corner, X right, Y up.
  Every point lies on the frame rectangle (bottom, right, top or
  left). Offset is measured from one end of that edge (left/right
  or bottom/top) and is kept when the frame is resized.

Tools
  Select: click an item to edit it on the left; drag points,
    sticks (moves both end points) or offset holes.
  Point: add a point on the nearest frame edge (1 mm grid).
  Stick: click two points on the frame edge (or the edge itself:
    points are created there).
    The new stick gets the layer chosen in "New layer".
    "End holes" also drills a hole at both ends.
  Hole: click on a stick. Near a frame point the hole is tied to
    it; near another stick's hole they share a pin (linked, not a
    new frame point). Otherwise the hole sits at an offset along
    the stick.
  Delete: click a hole, point or stick. Del key deletes the
    selection. Ctrl+Z / Ctrl+Y undo / redo.

Sticks
  The two placement points are the centres of the rounded caps
  (R 6 on a 10 mm stick), so the cut length is axis + 12 mm and
  must be at most 104 mm (stock 114 minus both factory caps).
  Layers 1-3: sticks that cross must be on different layers.
  Length (Properties): type the total length incl. caps, press Enter.
    The end chosen in Keep stays; the other end slides along the
    frame edge (round corners if needed) to the nearest place that
    gives that length. A shared end gets its own new point. Refused
    with a message if impossible or if it would overlap a stick.
  Duplicate (button, or Ctrl+D on the canvas): copies the selected
    stick with its holes, shifted along the edges in steps of
    width + 1 mm to the nearest free spot, else onto the next layer.
  Split (Properties): cuts a long stick into pieces of at most Max mm
    (0-100, 100-200, ... along the stick; the last piece takes the rest,
    at least Splice/2). Joints are flat butt cuts; a round-ended splice of
    Splice mm sits over each joint on the next layer (L1->L2, L2->L3 or
    L1, L3->L2).
    Holes L-R = holes on the left (start) / right (end) side of the
    splice: 1-1, 1-2, 2-1, 2-2. One hole: on the splice cap centre;
    two holes: that one + one Hole gap (10 mm) nearer the joint.
    A side with 1 hole is a hinge; 2 holes make that side stiff.
    Pieces keep the stick's two frame points, so they move together.
  Ends: round (cap R) or flat (straight cut, adds no length).
  Fade (second toolbar row): L1/L2/L3 Solid, 50%, 25% or Outline.
    A faded layer lets the layers below it show through; their
    outlines are drawn again on top. View only, not saved.
  Dragging: sticks on the same layer cannot pass through each
    other. A dragged stick stops flush against the other (the
    blocker flashes red). Sticks already overlapping when the
    drag starts (e.g. sharing an end point) are not blocked;
    other layers pass freely.
    Dragging a whole stick (or a split group) never changes its
    length: if one end reaches a frame corner and cannot go on,
    the whole stick stops there (it flashes). Dragging a single
    end point can still change the length.

Checks
  Errors: too long, hole outside the stick, holes overlapping,
    same-layer sticks overlapping (collision).
  Warnings: pin with 1 or more than 2 sticks, pin that skips a
    layer (needs a spacer), hole covered by a stick on another
    layer, less than 1 mm between same-layer sticks.
  Click a line to highlight the items on the canvas.

Files
  Designs are JSON (schema laserctrl.stick_frame, version 1).
"""


class TrussTab(tk.Frame):
    def __init__(self, parent, app):
        super().__init__(parent)
        self.app = app
        self.design = FrameDesign(300, 60)
        self.path: Optional[str] = None
        self.selection: Optional[Tuple] = None
        self.highlight: List[Tuple] = []
        self.issues: List[Issue] = []
        self._undo: List[dict] = []
        self._redo: List[dict] = []
        self._pending: Optional[Tuple[float, float, Optional[str]]] = None
        self._drag = None
        self._blocked_ids: set = set()
        self._length_busy = False
        self._blocked_job = None
        self._pan = None
        self._scale = 2.0
        self._ox = 40.0
        self._oy = 300.0
        self._user_view = False
        self._help_win = None
        self.build_ui()
        self.refresh()

    # ================================================================= UI
    def build_ui(self):
        self.columnconfigure(0, weight=0, minsize=360)
        self.columnconfigure(1, weight=1)
        self.rowconfigure(0, weight=1)

        left = ttk.Frame(self, padding=(8, 8, 4, 8))
        left.grid(row=0, column=0, sticky="nsew")
        left.columnconfigure(0, weight=1)

        head = ttk.Frame(left)
        head.grid(row=0, column=0, sticky="ew", pady=(0, 4))
        ttk.Label(head, text="Stick frame", font=ui_font(SIZE_MD, bold=True)).pack(side="left")
        self.help_btn = make_button(head, "Help", command=self.show_help)
        self.help_btn.pack(side="right")

        files = ttk.Frame(left)
        files.grid(row=1, column=0, sticky="ew", pady=(0, 4))
        self.btn_new = make_button(files, "New", command=self.on_new)
        self.btn_load = make_button(files, "Load", command=self.on_load)
        self.btn_save = make_button(files, "Save", command=self.on_save)
        self.btn_save_as = make_button(files, "Save as", command=lambda: self.on_save(ask=True))
        self.btn_sample = make_button(files, "Sample", command=self.on_sample)
        for b in (self.btn_new, self.btn_load, self.btn_save, self.btn_save_as, self.btn_sample):
            b.pack(side="left", padx=(0, 4))

        fr = ttk.LabelFrame(left, text="Frame", padding=(6, 4))
        fr.grid(row=2, column=0, sticky="ew", pady=(0, 4))
        ttk.Label(fr, text="W:").grid(row=0, column=0, sticky="e")
        self.e_width = ttk.Entry(fr, width=7)
        self.e_width.grid(row=0, column=1, padx=(2, 6))
        ttk.Label(fr, text="H:").grid(row=0, column=2, sticky="e")
        self.e_height = ttk.Entry(fr, width=7)
        self.e_height.grid(row=0, column=3, padx=(2, 6))
        ttk.Label(fr, text="Stock L:").grid(row=0, column=4, sticky="e")
        self.e_stock = ttk.Entry(fr, width=6)
        self.e_stock.grid(row=0, column=5, padx=(2, 6))
        self.btn_frame_apply = make_button(fr, "Apply", command=self.on_frame_apply)
        self.btn_frame_apply.grid(row=0, column=6)
        for e in (self.e_width, self.e_height, self.e_stock):
            e.bind("<Return>", lambda _e: self.on_frame_apply())

        edit = ttk.Frame(left)
        edit.grid(row=3, column=0, sticky="ew", pady=(0, 4))
        self.btn_undo = make_button(edit, "Undo", command=self.undo)
        self.btn_undo.pack(side="left", padx=(0, 4))
        self.btn_redo = make_button(edit, "Redo", command=self.redo)
        self.btn_redo.pack(side="left", padx=(0, 4))
        self.btn_send = make_button(edit, "Send to Small parts", command=self.on_send)
        self.btn_send.pack(side="right")

        self.prop_box = ttk.LabelFrame(left, text="Properties", padding=(6, 4))
        self.prop_box.grid(row=4, column=0, sticky="ew", pady=(0, 4))
        self.prop_box.columnconfigure(1, weight=1)
        self.prop_fields = {}

        val = ttk.LabelFrame(left, text="Checks", padding=(6, 4))
        val.grid(row=5, column=0, sticky="nsew")
        left.rowconfigure(5, weight=1)
        val.columnconfigure(0, weight=1)
        val.rowconfigure(0, weight=1)
        self.issue_list = tk.Listbox(val, height=8, font=ui_font(SIZE_SM), activestyle="none",
                                     exportselection=False)
        sb = ttk.Scrollbar(val, orient="vertical", command=self.issue_list.yview)
        sbx = ttk.Scrollbar(val, orient="horizontal", command=self.issue_list.xview)
        self.issue_list.configure(yscrollcommand=sb.set, xscrollcommand=sbx.set)
        self.issue_list.grid(row=0, column=0, sticky="nsew")
        sb.grid(row=0, column=1, sticky="ns")
        sbx.grid(row=1, column=0, sticky="ew")
        self.issue_list.bind("<<ListboxSelect>>", self._on_issue_select)
        self.summary_var = tk.StringVar()
        ttk.Label(val, textvariable=self.summary_var, wraplength=340, justify="left").grid(
            row=2, column=0, columnspan=2, sticky="ew", pady=(4, 0))

        # ---- right: toolbar + canvas + status
        right = ttk.Frame(self, padding=(4, 8, 8, 8))
        right.grid(row=0, column=1, sticky="nsew")
        right.columnconfigure(0, weight=1)
        right.rowconfigure(2, weight=1)
        bar = ttk.Frame(right)
        bar.grid(row=0, column=0, sticky="ew", pady=(0, 4))
        self.keep_var = tk.StringVar(value="Start")
        self.split_max_var = tk.StringVar(value="100")
        self.splice_len_var = tk.StringVar(value="40")
        self.splice_holes_var = tk.StringVar(value="1-1")
        self.splice_gap_var = tk.StringVar(value="10")
        self.tool_var = tk.StringVar(value="select")
        self.tool_buttons = {}
        for key, text in TOOLS:
            rb = ttk.Radiobutton(bar, text=text, value=key, variable=self.tool_var,
                                 command=self._on_tool_change)
            rb.pack(side="left", padx=(0, 6))
            self.tool_buttons[key] = rb
        ttk.Separator(bar, orient="vertical").pack(side="left", fill="y", padx=6)
        ttk.Label(bar, text="New layer:").pack(side="left")
        self.new_layer_var = tk.StringVar(value="1")
        ttk.Combobox(bar, textvariable=self.new_layer_var, values=[str(l) for l in LAYERS],
                     width=3, state="readonly").pack(side="left", padx=(2, 6))
        self.end_holes_var = tk.BooleanVar(value=False)
        ttk.Checkbutton(bar, text="End holes", variable=self.end_holes_var).pack(side="left")
        ttk.Separator(bar, orient="vertical").pack(side="left", fill="y", padx=6)
        lbar = ttk.Frame(right)          # second row: layer show/hide + fade
        lbar.grid(row=1, column=0, sticky="ew", pady=(0, 4))
        ttk.Label(lbar, text="Layers:").pack(side="left")
        self.layer_vis = {}
        for l in LAYERS:
            v = tk.BooleanVar(value=True)
            self.layer_vis[l] = v
            sw = tk.Label(lbar, text="  ", bg=LAYER_FILL[l], relief="solid", borderwidth=1)
            sw.pack(side="left", padx=(4, 1))
            ttk.Checkbutton(lbar, text=f"L{l}", variable=v, command=self.redraw).pack(side="left")
        ttk.Label(lbar, text="Fade:").pack(side="left", padx=(8, 1))
        self.layer_fade = {}
        for l in LAYERS:
            v = tk.StringVar(value="Solid")
            self.layer_fade[l] = v
            cb = ttk.Combobox(lbar, textvariable=v, values=list(FADE_MODES), width=6,
                              state="readonly")
            cb.pack(side="left", padx=(1, 1))
            cb.bind("<<ComboboxSelected>>", lambda _e: self.redraw())
            setattr(self, f"fade_combo_{l}", cb)
        self.labels_var = tk.BooleanVar(value=True)
        ttk.Checkbutton(lbar, text="Labels", variable=self.labels_var,
                        command=self.redraw).pack(side="left", padx=(8, 0))
        make_button(lbar, "Fit", command=self.fit_view).pack(side="right")

        self.canvas = tk.Canvas(right, bg="white", highlightthickness=1,
                                highlightbackground="#bbbbbb")
        self.canvas.grid(row=2, column=0, sticky="nsew")
        self.status_var = tk.StringVar()
        ttk.Label(right, textvariable=self.status_var, anchor="w").grid(
            row=3, column=0, sticky="ew", pady=(4, 0))

        c = self.canvas
        c.bind("<Configure>", self._on_configure)
        c.bind("<ButtonPress-1>", self._on_press)
        c.bind("<B1-Motion>", self._on_drag)
        c.bind("<ButtonRelease-1>", self._on_release)
        c.bind("<Motion>", self._on_motion)
        c.bind("<ButtonPress-3>", self._on_pan_start)
        c.bind("<B3-Motion>", self._on_pan)
        c.bind("<MouseWheel>", self._on_wheel)
        c.bind("<Button-4>", lambda e: self._zoom(e.x, e.y, 1.2))
        c.bind("<Button-5>", lambda e: self._zoom(e.x, e.y, 1 / 1.2))
        for seq, fn in (("<Control-z>", self.undo), ("<Control-Z>", self.redo),
                        ("<Control-y>", self.redo), ("<Delete>", self.delete_selection),
                        ("<Control-d>", self.duplicate_selection),
                        ("<Control-D>", self.duplicate_selection),
                        ("<Escape>", self._cancel_pending)):
            c.bind(seq, lambda _e, f=fn: (f(), "break")[1])
        self._on_tool_change()

    # ================================================================ state
    def push_undo(self):
        self._undo.append(self.design.to_dict())
        if len(self._undo) > UNDO_LIMIT:
            self._undo.pop(0)
        self._redo.clear()

    def undo(self):
        if not self._undo:
            return
        self._redo.append(self.design.to_dict())
        self.design = FrameDesign.from_dict(self._undo.pop())
        self._after_model_swap()

    def redo(self):
        if not self._redo:
            return
        self._undo.append(self.design.to_dict())
        self.design = FrameDesign.from_dict(self._redo.pop())
        self._after_model_swap()

    def _after_model_swap(self):
        if not self._selection_valid(self.selection):
            self.selection = None
        self.highlight = [r for r in self.highlight if self._selection_valid(r)]
        self.refresh()

    def _selection_valid(self, sel) -> bool:
        if not sel:
            return False
        d = self.design
        if sel[0] == "point":
            return sel[1] in d.points
        if sel[0] == "stick":
            return sel[1] in d.sticks
        if sel[0] == "hole":
            return sel[1] in d.sticks and any(h.id == sel[2] for h in d.sticks[sel[1]].holes)
        return False

    def set_design(self, design: FrameDesign, path: Optional[str] = None, keep_undo=False):
        if not keep_undo:
            self._undo.clear()
            self._redo.clear()
        self.design = design
        self.path = path
        self.selection = None
        self.highlight = []
        self._pending = None
        self._user_view = False
        self.refresh()
        self.fit_view()

    def refresh(self):
        """Re-validate, refill side panels and redraw."""
        d = self.design
        for e, v in ((self.e_width, d.width), (self.e_height, d.height), (self.e_stock, d.stock_length)):
            e.delete(0, "end")
            e.insert(0, f"{v:g}")
        self.issues = d.validate()
        self.issue_list.delete(0, "end")
        for i, iss in enumerate(self.issues):
            self.issue_list.insert("end", str(iss))
            self.issue_list.itemconfig(i, foreground="#b00000" if iss.level == "error" else "#a05a00")
        if not self.issues:
            self.issue_list.insert("end", "No problems found")
            self.issue_list.itemconfig(0, foreground="#2a7a2a")
        s = d.summary()
        n_err = sum(1 for i in self.issues if i.level == "error")
        n_warn = sum(1 for i in self.issues if i.level == "warning")
        rig = ""
        if s["sticks"] >= 2:
            rig = " · rigid" if s["rigid"] else f" · not rigid ({s['dof']} free DOF)"
        layers = ",".join(str(l) for l in s["layers"]) or "-"
        name = os.path.basename(self.path) if self.path else (d.name or "untitled")
        self.summary_var.set(
            f"{name}: {s['sticks']} sticks · {s['holes']} holes · {s['pins']} pins · layers {layers}"
            f" · {n_err} errors, {n_warn} warnings{rig}")
        self.btn_undo.configure(state="normal" if self._undo else "disabled")
        self.btn_redo.configure(state="normal" if self._redo else "disabled")
        self.btn_send.configure(state="normal" if d.sticks else "disabled")
        self._build_props()
        self.redraw()

    # ============================================================ view math
    def w2s(self, x, y):
        return self._ox + x * self._scale, self._oy - y * self._scale

    def s2w(self, sx, sy):
        return (sx - self._ox) / self._scale, (self._oy - sy) / self._scale

    def fit_view(self):
        d = self.design
        cw = max(self.canvas.winfo_width(), 200)
        ch = max(self.canvas.winfo_height(), 150)
        xs = [0, d.width] + [d.point_xy(p)[0] for p in d.points]
        ys = [0, d.height] + [d.point_xy(p)[1] for p in d.points]
        x0, x1, y0, y1 = min(xs) - 15, max(xs) + 15, min(ys) - 15, max(ys) + 15
        self._scale = max(0.2, min((cw - 20) / (x1 - x0), (ch - 20) / (y1 - y0)))
        self._ox = (cw - (x1 - x0) * self._scale) / 2 - x0 * self._scale
        self._oy = ch - (ch - (y1 - y0) * self._scale) / 2 + y0 * self._scale
        self._user_view = False
        self.redraw()

    def _on_configure(self, _e):
        if not self._user_view:
            self.fit_view()
        else:
            self.redraw()

    def _zoom(self, sx, sy, f):
        wx, wy = self.s2w(sx, sy)
        self._scale = max(0.2, min(80.0, self._scale * f))
        self._ox = sx - wx * self._scale
        self._oy = sy + wy * self._scale
        self._user_view = True
        self.redraw()

    def _on_wheel(self, e):
        self._zoom(e.x, e.y, 1.2 if e.delta > 0 else 1 / 1.2)

    def _on_pan_start(self, e):
        self._pan = (e.x, e.y, self._ox, self._oy)

    def _on_pan(self, e):
        if self._pan:
            x, y, ox, oy = self._pan
            self._ox, self._oy = ox + e.x - x, oy + e.y - y
            self._user_view = True
            self.redraw()

    # ============================================================== drawing
    def redraw(self):
        c = self.canvas
        c.delete("all")
        d = self.design
        sc = self._scale
        cw, ch = max(c.winfo_width(), 1), max(c.winfo_height(), 1)
        wx0, wy1 = self.s2w(0, 0)
        wx1, wy0 = self.s2w(cw, ch)
        # grid: 1 mm when zoomed in, 10 mm always
        for step, color in ((1, GRID_MINOR), (10, GRID_MAJOR)):
            if step * sc < 6:
                continue
            gx = math.floor(wx0 / step) * step
            while gx <= wx1:
                sx, _ = self.w2s(gx, 0)
                c.create_line(sx, 0, sx, ch, fill=color)
                gx += step
            gy = math.floor(wy0 / step) * step
            while gy <= wy1:
                _, sy = self.w2s(0, gy)
                c.create_line(0, sy, cw, sy, fill=color)
                gy += step
        x0, y0 = self.w2s(0, 0)
        x1, y1 = self.w2s(d.width, d.height)
        c.create_rectangle(x0, y1, x1, y0, outline=FRAME_COLOR, width=2, dash=(6, 3), tags=("frame",))
        c.create_text(x0, y0 + 4, text="0,0", anchor="ne", font=canvas_font(), fill="#777")
        c.create_text(x1, y1 - 4, text=f"{d.width:g} x {d.height:g}", anchor="se",
                      font=canvas_font(), fill="#777")

        sel = self.selection
        hl_sticks = {r[1] for r in self.highlight if r[0] == "stick"}
        hl_holes = {(r[1], r[2]) for r in self.highlight if r[0] == "hole"}
        visible = [s for s in d.sticks.values() if self.layer_vis[s.layer].get()] \
            if all(s.layer in self.layer_vis for s in d.sticks.values()) else list(d.sticks.values())
        style = {}
        for s in visible:
            try:
                poly = d.stick_polygon(s.id)
            except Exception:
                continue
            pts = [v for p in poly for v in self.w2s(*p)]
            outline, width = LAYER_EDGE[s.layer], 1
            if s.id in hl_sticks:
                outline, width = HILITE_COLOR, 3
            fill = LAYER_FILL[s.layer]
            if s.id in self._blocked_ids:
                fill, outline, width = BLOCK_FILL, SELECT_COLOR, 4
            if sel and sel[0] == "stick" and sel[1] == s.id:
                outline, width = SELECT_COLOR, 3
            style[s.id] = (pts, fill, outline, width)

        def draw_fill(s):
            pts, fill, _o, _w = style[s.id]
            stipple = FADE_MODES.get(self.layer_fade[s.layer].get(), "")
            if stipple is None:                       # Outline mode
                return
            try:
                c.create_polygon(*pts, fill=fill, outline="", stipple=stipple,
                                 tags=("stick", f"stick:{s.id}"))
            except tk.TclError:                       # no stipple support: blend toward white
                c.create_polygon(*pts, fill=_blend(fill, "#ffffff", 0.5 if stipple == "gray50" else 0.75),
                                 outline="", tags=("stick", f"stick:{s.id}"))

        def draw_outline(s, emph=False):
            pts, _f, outline, width = style[s.id]
            if emph and outline == LAYER_EDGE[s.layer]:
                outline, width = LAYER_EDGE[s.layer], 2
            c.create_polygon(*pts, fill="", outline=outline, width=width,
                             tags=("stick", f"stick:{s.id}"))

        vis_ids = [s for s in visible if s.id in style]
        any_faded = False
        for layer in LAYERS:
            for s in vis_ids:
                if s.layer == layer:
                    draw_fill(s)
                    draw_outline(s)
            if FADE_MODES.get(self.layer_fade[layer].get(), "") != "":
                any_faded = True
                # lower layers' outlines again, on top of this faded fill; a
                # solid layer drawn later still covers them
                for s in vis_ids:
                    if s.layer < layer:
                        draw_outline(s, emph=True)
        if any_faded:     # selected / highlighted / blocked sticks always on top
            for s in vis_ids:
                if s.id in hl_sticks or s.id in self._blocked_ids \
                        or (sel and sel[0] == "stick" and sel[1] == s.id):
                    draw_outline(s)

        if self.labels_var.get():
            for s in visible:
                a, b, u, L = d.axis(s.id)
                mx, my = self.w2s((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
                ang = math.degrees(math.atan2(u[1], u[0]))
                if ang > 90:
                    ang -= 180
                if ang <= -90:
                    ang += 180
                txt = f"{s.label or s.id} L{s.layer} {d.stick_length(s.id):.1f}"
                try:
                    c.create_text(mx, my, text=txt, angle=ang, font=canvas_font(), fill="#333",
                                  tags=("label",))
                except tk.TclError:
                    c.create_text(mx, my, text=txt, font=canvas_font(), fill="#333", tags=("label",))
        # holes
        pins = {}
        for pin in d.pins():
            for key in pin.holes:
                pins[key] = len(pin.sticks)
        for s in visible:
            for h in s.holes:
                if h.point is not None and h.point not in d.points:
                    continue
                hx, hy = self.w2s(*d.hole_xy(s.id, h))
                r = max(h.radius * self._scale, 2.5)
                outline = PIN_COLOR if pins.get((s.id, h.id), 1) >= 2 else "#666666"
                width = 1
                if (s.id, h.id) in hl_holes:
                    outline, width = HILITE_COLOR, 3
                if sel and sel[0] == "hole" and sel[1:] == (s.id, h.id):
                    outline, width = SELECT_COLOR, 3
                c.create_oval(hx - r, hy - r, hx + r, hy + r, fill="white", outline=outline,
                              width=width, tags=("hole", f"hole:{s.id}:{h.id}"))
        # points
        for pid, p in d.points.items():
            px, py = self.w2s(*d.point_xy(pid))
            col = SELECT_COLOR if sel and sel[0] == "point" and sel[1] == pid else POINT_COLOR
            k = 4
            if p.origin in ("right", "top"):
                c.create_polygon(px, py - k - 1, px + k + 1, py, px, py + k + 1, px - k - 1, py,
                                 outline=col, fill="", width=1.5, tags=("point", f"point:{pid}"))
            c.create_line(px - k, py, px + k, py, fill=col, width=1.5, tags=("point", f"point:{pid}"))
            c.create_line(px, py - k, px, py + k, fill=col, width=1.5, tags=("point", f"point:{pid}"))
        if self._pending:
            px, py = self.w2s(self._pending[0], self._pending[1])
            c.create_oval(px - 6, py - 6, px + 6, py + 6, outline="#2a8a2a", width=2, tags=("pending",))

    # ============================================================ hit tests
    def _tol(self) -> float:
        return PICK_PX / self._scale

    def _visible(self, sid) -> bool:
        s = self.design.sticks[sid]
        v = self.layer_vis.get(s.layer)
        return v.get() if v is not None else True

    def pick(self, wx, wy, order=("point", "hole", "stick")):
        d = self.design
        tol = self._tol()
        found = {}
        best = None
        for pid in d.points:
            dd = math.dist(d.point_xy(pid), (wx, wy))
            if dd <= tol and (best is None or dd < best[0]):
                best = (dd, ("point", pid))
        if best:
            found["point"] = best[1]
        best = None
        for s in d.sticks.values():
            if not self._visible(s.id):
                continue
            for h in s.holes:
                if h.point is not None and h.point not in d.points:
                    continue
                dd = math.dist(d.hole_xy(s.id, h), (wx, wy))
                if dd <= max(tol, h.radius) and (best is None or (dd, -s.layer) < best[0]):
                    best = ((dd, -s.layer), ("hole", s.id, h.id))
        if best:
            found["hole"] = best[1]
        st = self.stick_at(wx, wy)
        if st:
            found["stick"] = ("stick", st)
        for k in order:
            if k in found:
                return found[k]
        return None

    def stick_at(self, wx, wy) -> Optional[str]:
        d = self.design
        for s in sorted(d.sticks.values(), key=lambda s: -s.layer):
            if not self._visible(s.id) or d.axis(s.id)[3] < 1e-9:
                continue
            if point_in_convex((wx, wy), d.stick_polygon(s.id)):
                return s.id
        return None

    def snap(self, wx, wy, exclude: Optional[str] = None):
        """-> (x, y, existing point id or None, edge, origin). Always on an edge."""
        d = self.design
        tol = self._tol()
        best = None
        for pid in d.points:
            if pid == exclude:
                continue
            dd = math.dist(d.point_xy(pid), (wx, wy))
            if dd <= tol and (best is None or dd < best[0]):
                best = (dd, pid)
        if best:
            x, y = d.point_xy(best[1])
            p = d.points[best[1]]
            return x, y, best[1], p.edge, p.origin
        edge, t, x, y = project_to_perimeter(d.width, d.height, wx, wy, snap=EDGE_SNAP)
        return x, y, None, edge, default_origin(edge)

    # ============================================================== events
    def _on_tool_change(self):
        self._pending = None
        self.status_var.set(TOOL_HINTS.get(self.tool_var.get(), ""))
        self.redraw()

    def _cancel_pending(self):
        self._pending = None
        self.redraw()

    def _on_motion(self, e):
        wx, wy = self.s2w(e.x, e.y)
        x, y, pid, _, _ = self.snap(wx, wy)
        extra = f"  [{pid}]" if pid else ""
        self.status_var.set(f"X {x:g}  Y {y:g}{extra}   —   {TOOL_HINTS.get(self.tool_var.get(), '')}")
        self.canvas.delete("rubber")
        if self._pending and self.tool_var.get() == "stick":
            a = self.w2s(self._pending[0], self._pending[1])
            b = self.w2s(x, y)
            self.canvas.create_line(*a, *b, fill="#2a8a2a", dash=(4, 3), width=2, tags=("rubber",))
            L = math.dist(self._pending[:2], (x, y)) + 12
            self.canvas.create_text(b[0] + 8, b[1] - 8, text=f"L {L:.1f}", anchor="sw",
                                    font=canvas_font(), fill="#2a8a2a" if L <= 104 else "#b00000",
                                    tags=("rubber",))

    def _on_press(self, e):
        self.canvas.focus_set()
        wx, wy = self.s2w(e.x, e.y)
        tool = self.tool_var.get()
        if tool == "select":
            self.click_select(wx, wy)
        elif tool == "point":
            self.click_point(wx, wy)
        elif tool == "stick":
            self.click_stick(wx, wy)
        elif tool == "hole":
            self.click_hole(wx, wy)
        elif tool == "delete":
            self.click_delete(wx, wy)

    def _on_drag(self, e):
        if not self._drag:
            return
        wx, wy = self.s2w(e.x, e.y)
        self.drag_to(wx, wy)

    def _on_release(self, _e):
        dr = self._drag
        self._drag = None
        if dr and dr.get("moved"):
            if self.design.to_dict() != dr["before"]:   # one undo step per drag
                self._undo.append(dr["before"])
                if len(self._undo) > UNDO_LIMIT:
                    self._undo.pop(0)
                self._redo.clear()
            self.refresh()

    # ---- tool actions (also used by tests) --------------------------------
    def select(self, sel):
        self.selection = sel if self._selection_valid(sel) else None
        self._build_props()
        self.redraw()

    def click_select(self, wx, wy):
        sel = self.pick(wx, wy)
        self.highlight = []
        self.select(sel)
        d = self.design
        if not sel:
            return
        drag = {"sel": sel, "start": (wx, wy), "before": d.to_dict(), "moved": False,
                # pairs already overlapping now never block this drag
                "ignore": d.overlapping_pairs()}
        if sel[0] == "point":
            drag["orig"] = {sel[1]: d.point_xy(sel[1])}
        elif sel[0] == "stick":
            s = d.sticks[sel[1]]
            drag["orig"] = {p: d.point_xy(p) for p in (s.start, s.end)}
            drag["orig_state"] = {p: d.point_state(p) for p in (s.start, s.end)}
        elif sel[0] == "hole":
            h = d.get_hole(sel[1], sel[2])
            if h.point is not None:
                drag["sel"] = ("point", h.point)
                drag["orig"] = {h.point: d.point_xy(h.point)}
            elif h.link is not None:
                return      # a linked pin follows its target hole: not draggable
        self._drag = drag

    def drag_to(self, wx, wy):
        d = self.design
        dr = self._drag
        sel = dr["sel"]
        target = None
        if sel[0] == "point":
            pid = sel[1]
            x, y, _, _, _ = self.snap(wx, wy, exclude=pid)
            e, t, _, _ = project_to_perimeter(d.width, d.height, x, y, snap=EDGE_SNAP)
            target = {pid: (e, t)}
        elif sel[0] == "stick":
            # rigid drag from the positions at drag start: length stays the same
            dx = round(wx - dr["start"][0])
            dy = round(wy - dr["start"][1])
            rr = rigid_stick_drag(d, sel[1], dr["orig_state"], (dx, dy),
                                  dr.get("ignore", frozenset()))
            d.apply_positions(rr.positions)
            if rr.blocked:
                self._flash_blockers(rr.blockers)
            elif rr.length_limited:
                self._flash_blockers(stick_group(d, sel[1]))
                self.status_var.set("Stopped at the frame corner: the stick keeps its length.")
        elif sel[0] == "hole":
            # offset holes slide along their stick (no stick moves, nothing to block)
            sid, hid = sel[1], sel[2]
            a, _, u, L = d.axis(sid)
            t = (wx - a[0]) * u[0] + (wy - a[1]) * u[1]
            d.get_hole(sid, hid).offset = round(max(0.0, min(L, t)) * 2) / 2
        if target is not None:
            # Same-layer sticks may not pass through each other: stop flush.
            res = limit_move(d, target, dr.get("ignore", frozenset()))
            d.apply_positions(res.positions)
            if res.blocked:
                self._flash_blockers(res.blockers)
        dr["moved"] = True
        self.redraw()

    def _flash_blockers(self, ids, ms: int = 700):
        """Tint the sticks that stopped a drag, briefly."""
        self._blocked_ids = set(ids)
        if self._blocked_job is not None:
            try:
                self.after_cancel(self._blocked_job)
            except (tk.TclError, ValueError):
                pass

        def clear():
            self._blocked_job = None
            self._blocked_ids = set()
            try:
                self.redraw()
            except tk.TclError:
                pass

        self._blocked_job = self.after(ms, clear)

    def click_point(self, wx, wy):
        x, y, pid, edge, origin = self.snap(wx, wy)
        if pid is None:
            self.push_undo()
            pid = self.design.add_point(x, y, edge=edge, origin=origin)
        self.selection = ("point", pid)
        self.refresh()
        return pid

    def _ensure_point(self, x, y, pid, edge, origin):
        if pid is not None:
            return pid
        return self.design.add_point(x, y, edge=edge, origin=origin or default_origin(edge or "bottom"))

    def click_stick(self, wx, wy):
        x, y, pid, edge, origin = self.snap(wx, wy)
        if self._pending is None:
            self._pending = (x, y, pid, edge, origin)
            self.status_var.set("Stick: click the end point (Esc cancels).")
            self.redraw()
            return None
        sx, sy, spid, sedge, sorigin = self._pending
        if math.dist((sx, sy), (x, y)) < 1e-9:
            return None
        self.push_undo()
        d = self.design
        a = self._ensure_point(sx, sy, spid, sedge, sorigin)
        b = self._ensure_point(x, y, pid, edge, origin)
        layer = int(self.new_layer_var.get() or 1)
        sid = d.add_stick(a, b, layer)
        if self.end_holes_var.get():
            d.add_hole(sid, point=a)
            d.add_hole(sid, point=b)
        self._pending = None
        self.selection = ("stick", sid)
        self.refresh()
        return sid

    def click_hole(self, wx, wy):
        d = self.design
        sid = self.stick_at(wx, wy)
        if sid is None:
            self.status_var.set("Hole: click on a stick.")
            return None
        s = d.sticks[sid]
        tol = self._tol()
        a, _, u, L = d.axis(sid)

        def local(p):
            q = (p[0] - a[0], p[1] - a[1])
            return q[0] * u[0] + q[1] * u[1], -q[0] * u[1] + q[1] * u[0]

        # 1) an existing point near the click that lies on this stick
        cand = None
        for pid in d.points:
            p = d.point_xy(pid)
            dd = math.dist(p, (wx, wy))
            t, off = local(p)
            if dd <= tol and abs(off) <= s.width / 2 and (cand is None or dd < cand[0]):
                cand = (dd, pid)
        point_id = cand[1] if cand else None
        # 2) a hole of another stick: share one pin through a point
        if point_id is None:
            best = None
            for o in d.sticks.values():
                if o.id == sid:
                    continue
                for h in o.holes:
                    p = d.hole_xy(o.id, h)
                    dd = math.dist(p, (wx, wy))
                    t, off = local(p)
                    if dd <= tol and abs(off) <= s.width / 2 and (best is None or dd < best[0]):
                        best = (dd, o.id, h)
            if best:
                self.push_undo()
                _, oid, oh = best
                if oh.point is not None:
                    hid = d.add_hole(sid, point=oh.point)
                else:
                    root = oh.link or oh.id
                    hid = d.add_hole(sid, link=root)
                self.selection = ("hole", sid, hid)
                self.refresh()
                return hid
        if point_id is not None:
            if any(h.point == point_id for h in s.holes):
                self.status_var.set("This stick already has a hole there.")
                return None
            self.push_undo()
            hid = d.add_hole(sid, point=point_id)
        else:
            t, _ = local((wx, wy))
            t = max(0.0, min(L, round(t)))
            for h in s.holes:
                if abs(d.hole_local(sid, h)[0] - t) < 1e-6:
                    self.status_var.set("This stick already has a hole there.")
                    return None
            self.push_undo()
            hid = d.add_hole(sid, offset=t)
        self.selection = ("hole", sid, hid)
        self.refresh()
        return hid

    def click_delete(self, wx, wy):
        sel = self.pick(wx, wy, order=("hole", "point", "stick"))
        if sel:
            self.delete(sel)
        return sel

    def delete(self, sel):
        d = self.design
        if not self._selection_valid(sel):
            return
        self.push_undo()
        if sel[0] == "point":
            d.remove_point(sel[1])
        elif sel[0] == "stick":
            d.remove_stick(sel[1])
        elif sel[0] == "hole":
            d.remove_hole(sel[1], sel[2])
        if self.selection == sel or not self._selection_valid(self.selection):
            self.selection = None
        self.highlight = []
        self.refresh()

    def delete_selection(self):
        if self.selection:
            self.delete(self.selection)

    # ========================================================== properties
    def _build_props(self):
        box = self.prop_box
        for w in box.winfo_children():
            w.destroy()
        self.prop_fields = {}
        sel = self.selection
        d = self.design
        if not self._selection_valid(sel):
            ttk.Label(box, text="Nothing selected. Use Select and click an item.").grid(
                row=0, column=0, columnspan=4, sticky="w")
            return
        row = 0

        def entry(label, value, r, col=0, width=9):
            ttk.Label(box, text=label).grid(row=r, column=col, sticky="e", padx=(0, 4), pady=1)
            e = ttk.Entry(box, width=width)
            e.insert(0, value)
            e.grid(row=r, column=col + 1, sticky="w", pady=1)
            e.bind("<Return>", lambda _e: self.apply_props())
            return e

        def combo(label, value, values, r, col=0, width=8):
            ttk.Label(box, text=label).grid(row=r, column=col, sticky="e", padx=(0, 4), pady=1)
            v = tk.StringVar(value=value)
            cb = ttk.Combobox(box, textvariable=v, values=list(values), width=width, state="readonly")
            cb.grid(row=r, column=col + 1, sticky="w", pady=1)
            cb.var = v
            return cb

        f = self.prop_fields
        if sel[0] == "point":
            p = d.points[sel[1]]
            x, y = d.point_xy(p.id)
            ttk.Label(box, text=f"Point {p.id}", font=ui_font(SIZE_SM, bold=True)).grid(
                row=0, column=0, columnspan=4, sticky="w")
            f["edge"] = combo("Edge:", p.edge, EDGES, 1, 0)
            f["origin"] = combo("From:", p.origin, origins_for(p.edge), 1, 2)
            f["offset"] = entry("Offset (mm):", f"{p.offset:g}", 2, 0)
            ttk.Label(box, text=f"X {x:g}, Y {y:g}  (on the frame edge)").grid(
                row=2, column=2, columnspan=2, sticky="w")
            sticks, holes = d.point_users(p.id)
            used = ", ".join(sticks + [h for _, h in holes]) or "nothing"
            ttk.Label(box, text=f"Used by: {used}", wraplength=330).grid(
                row=3, column=0, columnspan=4, sticky="w")
            row = 4
        elif sel[0] == "stick":
            s = d.sticks[sel[1]]
            a, b, u, L = d.axis(s.id)
            ttk.Label(box, text=f"Stick {s.id}", font=ui_font(SIZE_SM, bold=True)).grid(
                row=0, column=0, columnspan=4, sticky="w")
            f["label"] = entry("Label:", s.label, 1, 0, width=12)
            f["layer"] = combo("Layer:", str(s.layer), [str(l) for l in LAYERS], 1, 2, width=4)
            pts = list(d.points)
            f["start"] = combo("Start:", s.start, pts, 2, 0)
            f["end"] = combo("End:", s.end, pts, 2, 2)
            f["width"] = entry("Width:", f"{s.width:g}", 3, 0)
            f["cap"] = entry("Cap R:", f"{s.cap_radius:g}", 3, 2)
            ang = math.degrees(math.atan2(u[1], u[0]))
            f["length"] = entry("Length:", f"{d.stick_length(s.id):.2f}".rstrip("0").rstrip("."),
                                4, 0, width=9)
            f["length"].bind("<Return>", lambda _e: self.apply_length())
            f["length"].bind("<FocusOut>", lambda _e: self.apply_length())
            ttk.Label(box, text="Keep:").grid(row=4, column=2, sticky="e", padx=(0, 4))
            keep = ttk.Combobox(box, textvariable=self.keep_var, values=("Start", "End"),
                                width=6, state="readonly")
            keep.grid(row=4, column=3, sticky="w")
            f["keep"] = keep
            info = (f"mm incl. caps (max {d.usable_length:g}) · axis {L:.1f} · "
                    f"angle {ang:.1f}°")
            pr = d.piece_range(s.id)
            if pr is not None:
                f["length"].configure(state="disabled")
                info += f" · piece {pr[0]:g} to {pr[1]:g} of {pr[2]:.1f} mm ({s.start}→{s.end})"
                if s.splice_holes:
                    info += f"\nSplice holes {s.splice_holes} (left-right)" + (
                        f", gap {s.splice_gap:g} mm" if s.splice_gap is not None else "")
            ttk.Label(box, text=info, wraplength=330).grid(row=5, column=0, columnspan=4, sticky="w")
            f["ends"] = combo("Ends:", "/".join(s.ends), END_CHOICES, 6, 0, width=11)
            split = ttk.Frame(box)
            split.grid(row=7, column=0, columnspan=4, sticky="w", pady=(2, 0))
            for text, var, w in (("Max", self.split_max_var, 4), ("Splice", self.splice_len_var, 3)):
                ttk.Label(split, text=f"{text}:").pack(side="left", padx=(0, 2))
                e = ttk.Entry(split, textvariable=var, width=w)
                e.pack(side="left", padx=(0, 4))
                f["split_" + text.lower()] = e
            ttk.Label(split, text="Holes:").pack(side="left", padx=(0, 2))
            hs = ttk.Combobox(split, textvariable=self.splice_holes_var, values=HOLE_MODES,
                              width=3, state="readonly")
            hs.pack(side="left", padx=(0, 4))
            f["split_holes"] = hs
            ttk.Label(split, text="Hole gap:").pack(side="left", padx=(0, 2))
            hg = ttk.Entry(split, textvariable=self.splice_gap_var, width=3)
            hg.pack(side="left", padx=(0, 4))
            f["split_gap"] = hg
            self.btn_split = make_button(split, "Split", command=self.split_selection)
            self.btn_split.pack(side="left")
            holes = ttk.Frame(box)
            holes.grid(row=8, column=0, columnspan=4, sticky="ew", pady=(2, 0))
            lb = tk.Listbox(holes, height=min(4, max(1, len(s.holes))), font=ui_font(SIZE_SM),
                            exportselection=False, activestyle="none")
            for h in s.holes:
                t, _ = d.hole_local(s.id, h)
                where = f"at {h.point}" if h.point else (f"link {h.link}" if h.link else "offset")
                lb.insert("end", f"{h.id}: {t:.1f} mm from start ({where}), Ø{h.diameter:g}")
            lb.pack(side="left", fill="x", expand=True)
            lb.bind("<<ListboxSelect>>", lambda _e, lb=lb, s=s: self._select_hole_from_list(lb, s))
            self.hole_listbox = lb
            make_button(holes, "End holes", command=self.add_end_holes).pack(side="left", padx=(4, 0))
            row = 9
        elif sel[0] == "hole":
            s = d.sticks[sel[1]]
            h = d.get_hole(sel[1], sel[2])
            t, off = d.hole_local(s.id, h)
            ttk.Label(box, text=f"Hole {h.id} on {s.label or s.id}",
                      font=ui_font(SIZE_SM, bold=True)).grid(row=0, column=0, columnspan=4, sticky="w")
            mode = "point" if h.point else ("link" if h.link else "offset")
            f["mode"] = combo("Mode:", mode, ("offset", "point", "link"), 1, 0)
            f["diameter"] = entry("Ø (mm):", f"{h.diameter:g}", 1, 2)
            f["offset"] = entry("Offset:", f"{t:g}", 2, 0)
            f["point"] = combo("Point:", h.point or "", list(d.points), 2, 2)
            links = [hh.id for ss in d.sticks.values() for hh in ss.holes if hh.id != h.id]
            f["link"] = combo("Link:", h.link or "", links, 3, 0)
            hx, hy = d.hole_xy(s.id, h)
            members = []
            for pin in d.pins():
                if (s.id, h.id) in pin.holes:
                    members = pin.sticks
            ttk.Label(box, text=f"At X {hx:.1f}, Y {hy:.1f} · pin: {', '.join(members)}",
                      wraplength=330).grid(row=4, column=0, columnspan=4, sticky="w")
            row = 5
        btns = ttk.Frame(box)
        btns.grid(row=row, column=0, columnspan=4, sticky="w", pady=(4, 0))
        self.btn_apply = make_button(btns, "Apply", command=self.apply_props)
        self.btn_apply.pack(side="left", padx=(0, 4))
        make_button(btns, "Delete", command=self.delete_selection).pack(side="left", padx=(0, 4))
        if sel[0] == "stick":
            self.btn_duplicate = make_button(btns, "Duplicate", command=self.duplicate_selection)
            self.btn_duplicate.pack(side="left")

    def _select_hole_from_list(self, lb, s):
        idx = lb.curselection()
        if idx:
            self.select(("hole", s.id, s.holes[idx[0]].id))

    def apply_length(self):
        """Length field (Enter / focus-out): move one end along the frame edge."""
        sel = self.selection
        entry = self.prop_fields.get("length")
        if self._length_busy or entry is None or not sel or sel[0] != "stick" \
                or not self._selection_valid(sel):
            return
        d = self.design
        text = entry.get().strip()
        try:
            if text and abs(float(text) - d.stick_length(sel[1])) < 0.005:
                return
        except ValueError:
            pass
        before = d.to_dict()
        keep = "end" if self.keep_var.get() == "End" else "start"
        self._length_busy = True
        try:
            res = set_stick_length(d, sel[1], _num(text, "Length"), keep)
        except ValueError as e:
            self.status_var.set(f"Length not changed: {e}")
            messagebox.showerror("Truss", f"Length not changed:\n{e}")
            self.refresh()          # restore the old number in the field
            return
        finally:
            self._length_busy = False
        if res.changed:
            self._undo.append(before)
            if len(self._undo) > UNDO_LIMIT:
                self._undo.pop(0)
            self._redo.clear()
            extra = " (own new end point)" if res.new_point else ""
            self.status_var.set(f"{sel[1]} is now {res.length:.2f} mm{extra}.")
        self.refresh()

    def split_selection(self):
        """Split button: cut the selected stick into pieces + splices."""
        sel = self.selection
        if not sel or sel[0] != "stick" or not self._selection_valid(sel):
            return None
        d = self.design
        before = d.to_dict()
        try:
            res = split_stick(d, sel[1], _num(self.split_max_var.get(), "Max length"),
                              _num(self.splice_len_var.get(), "Splice length"),
                              self.splice_holes_var.get() or "1-1",
                              hole_gap=_num(self.splice_gap_var.get(), "Hole gap"))
        except ValueError as e:
            self.status_var.set(f"Not split: {e}")
            messagebox.showerror("Truss", f"Not split:\n{e}")
            return None
        self._undo.append(before)
        if len(self._undo) > UNDO_LIMIT:
            self._undo.pop(0)
        self._redo.clear()
        self.selection = ("stick", res.pieces[0])
        msg = (f"Split {sel[1]} into {', '.join(res.pieces)} + splice "
               f"{', '.join(res.splices)} (joints at {', '.join(f'{j:g}' for j in res.joints)} mm).")
        self.status_var.set(msg + (" " + res.warnings[0] if res.warnings else ""))
        self.refresh()
        if res.warnings:
            messagebox.showwarning("Truss", "Split done, but:\n" + "\n".join(res.warnings))
        return res

    def duplicate_selection(self):
        """Duplicate the selected stick next to itself (button / Ctrl+D)."""
        sel = self.selection
        if not sel or sel[0] != "stick" or not self._selection_valid(sel):
            return None
        d = self.design
        before = d.to_dict()
        try:
            res = duplicate_stick(d, sel[1])
        except ValueError as e:
            self.status_var.set(f"Not duplicated: {e}")
            messagebox.showerror("Truss", f"Not duplicated:\n{e}")
            return None
        self._undo.append(before)
        if len(self._undo) > UNDO_LIMIT:
            self._undo.pop(0)
        self._redo.clear()
        self.selection = ("stick", res.sid)
        where = (f"layer {d.sticks[res.sid].layer}, same spot" if res.layer_changed
                 else f"shifted {res.shift:+g} mm")
        self.status_var.set(f"Duplicated {sel[1]} as {res.sid} ({where}).")
        self.refresh()
        return res.sid

    def add_end_holes(self):
        sel = self.selection
        if not sel or sel[0] != "stick":
            return
        d = self.design
        s = d.sticks[sel[1]]
        todo = [p for p in (s.start, s.end) if not any(h.point == p for h in s.holes)]
        if not todo:
            return
        self.push_undo()
        for p in todo:
            d.add_hole(s.id, point=p)
        self.refresh()

    def apply_props(self):
        sel = self.selection
        if not self._selection_valid(sel):
            return
        d = self.design
        f = self.prop_fields
        before = d.to_dict()
        try:
            if sel[0] == "point":
                d.set_point_edge(sel[1], f["edge"].var.get(), _num(f["offset"].get(), "Offset"),
                                 f["origin"].var.get())
            elif sel[0] == "stick":
                s = d.sticks[sel[1]]
                start, end = f["start"].var.get(), f["end"].var.get()
                if start == end:
                    raise ValueError("Start and end must be different points")
                width = _num(f["width"].get(), "Width")
                cap = _num(f["cap"].get(), "Cap R")
                if width <= 0 or cap <= 0:
                    raise ValueError("Width and cap radius must be positive")
                ends = f["ends"].var.get().split("/")
                if len(ends) != 2 or any(e not in ("round", "flat") for e in ends):
                    raise ValueError("Ends must be round or flat")
                s.ends = ends
                s.label = f["label"].get().strip()
                s.layer = int(f["layer"].var.get())
                s.start, s.end, s.width, s.cap_radius = start, end, width, cap
            elif sel[0] == "hole":
                h = d.get_hole(sel[1], sel[2])
                dia = _num(f["diameter"].get(), "Diameter")
                if dia <= 0:
                    raise ValueError("Diameter must be positive")
                h.diameter = dia
                mode = f["mode"].var.get()
                if mode == "point":
                    pid = f["point"].var.get()
                    if pid not in d.points:
                        raise ValueError("Choose a point for a point hole")
                    h.point, h.offset, h.link = pid, None, None
                elif mode == "link":
                    lid = f["link"].var.get()
                    if not lid or d.find_hole(lid) is None:
                        raise ValueError("Choose a hole to link to")
                    if lid == h.id:
                        raise ValueError("A hole cannot link to itself")
                    h.link, h.point, h.offset = lid, None, None
                    d.hole_xy(sel[1], h)  # raise on cycle / missing
                else:
                    h.offset, h.point, h.link = _num(f["offset"].get(), "Offset"), None, None
                d.prune_points()
        except ValueError as e:
            self.design = FrameDesign.from_dict(before)
            messagebox.showerror("Truss", str(e))
            return
        if d.to_dict() != before:
            self._undo.append(before)
            self._redo.clear()
        self.refresh()

    # ============================================================== checks
    def _on_issue_select(self, _e=None):
        idx = self.issue_list.curselection()
        if not idx or idx[0] >= len(self.issues):
            return
        iss = self.issues[idx[0]]
        self.highlight = [r for r in iss.refs if self._selection_valid(r)]
        self.selection = self.highlight[0] if self.highlight else None
        self._build_props()
        self.redraw()

    # =============================================================== frame
    def on_frame_apply(self):
        try:
            w = _num(self.e_width.get(), "W")
            h = _num(self.e_height.get(), "H")
            st = _num(self.e_stock.get(), "Stock L")
            if w <= 0 or h <= 0 or st <= 10:
                raise ValueError("Frame size and stock length must be positive")
        except ValueError as e:
            messagebox.showerror("Truss", str(e))
            return
        d = self.design
        if (w, h, st) == (d.width, d.height, d.stock_length):
            return
        self.push_undo()
        d.resize(w, h)
        d.stock_length = st
        self.refresh()
        if not self._user_view:
            self.fit_view()

    # =============================================================== files
    def _confirm_discard(self) -> bool:
        if not self.design.sticks and not self.design.points:
            return True
        return messagebox.askyesno("Truss", "Discard the current design?")

    def on_new(self):
        if not self._confirm_discard():
            return
        try:
            w = _num(self.e_width.get(), "W")
            h = _num(self.e_height.get(), "H")
        except ValueError:
            w, h = 300.0, 60.0
        self.set_design(FrameDesign(w, h))

    def on_sample(self):
        if not self._confirm_discard():
            return
        self.set_design(sample_design())

    def on_load(self, path: Optional[str] = None):
        if path is None:
            path = filedialog.askopenfilename(
                title="Load stick frame", initialdir=DESIGN_DIR if os.path.isdir(DESIGN_DIR) else None,
                filetypes=[("Stick frame JSON", "*.json"), ("All files", "*.*")])
        if not path:
            return False
        try:
            design = FrameDesign.load(path)
        except (OSError, ValueError, KeyError, TypeError) as e:
            messagebox.showerror("Truss", f"Could not load {os.path.basename(path)}:\n{e}")
            return False
        self.set_design(design, path)
        return True

    def on_save(self, ask: bool = False, path: Optional[str] = None):
        if path is None:
            path = self.path
        if path is None or ask:
            path = filedialog.asksaveasfilename(
                title="Save stick frame", defaultextension=".json",
                initialdir=DESIGN_DIR if os.path.isdir(DESIGN_DIR) else None,
                initialfile=os.path.basename(self.path) if self.path else "frame.json",
                filetypes=[("Stick frame JSON", "*.json")])
        if not path:
            return False
        try:
            self.design.save(path)
        except OSError as e:
            messagebox.showerror("Truss", f"Could not save:\n{e}")
            return False
        self.path = path
        self.refresh()
        return True

    # ======================================================== small parts
    def on_send(self):
        d = self.design
        if not d.sticks:
            return
        errors = [i for i in self.issues if i.level == "error"]
        if errors:
            messagebox.showerror("Truss", f"Fix the {len(errors)} error(s) first:\n{errors[0].message}")
            return
        small = getattr(self.app, "small_parts_tab", None)
        if small is None:
            messagebox.showerror("Truss", "The Small parts tab is not available.")
            return
        widths = {s.width for s in d.sticks.values()}
        holes = {h.diameter for s in d.sticks.values() for h in s.holes} or {DEFAULT_HOLE_DIAMETER}
        small.load_parts(d.to_parts(), stock_length=d.stock_length,
                         width=max(widths), hole_radius=max(holes) / 2)
        show = getattr(self.app, "show_engraver_tab", None)
        if callable(show):
            show("Small parts")

    # ================================================================ help
    def show_help(self):
        existing = self._help_win
        if existing is not None:
            try:
                if existing.winfo_exists():
                    existing.deiconify()
                    existing.lift()
                    return existing
            except tk.TclError:
                pass
        parent = self.winfo_toplevel()
        win = tk.Toplevel(parent)
        self._help_win = win
        win.title("Truss Help")
        win.geometry(HELP_POPUP_SIZE)
        win.minsize(360, 240)
        try:
            win.transient(parent)
        except tk.TclError:
            pass
        body = ttk.Frame(win)
        body.pack(fill="both", expand=True, padx=8, pady=(8, 4))
        body.columnconfigure(0, weight=1)
        body.rowconfigure(0, weight=1)
        text = tk.Text(body, wrap="word", font=ui_font(SIZE_SM), width=48, height=16,
                       relief="solid", borderwidth=1)
        scroll = ttk.Scrollbar(body, orient="vertical", command=text.yview)
        text.configure(yscrollcommand=scroll.set)
        text.grid(row=0, column=0, sticky="nsew")
        scroll.grid(row=0, column=1, sticky="ns")
        text.insert("1.0", HELP_TEXT)
        text.configure(state="disabled")
        row = ttk.Frame(win)
        row.pack(fill="x", padx=8, pady=(0, 8))

        def close():
            if self._help_win is win:
                self._help_win = None
            try:
                win.destroy()
            except tk.TclError:
                pass

        close_btn = make_button(row, "Close", command=close)
        close_btn.pack(side="right")
        win.protocol("WM_DELETE_WINDOW", close)
        win.bind("<Escape>", lambda _e: close())
        win.help_text = text
        win.close_btn = close_btn
        return win


def _blend(colour: str, toward: str, amount: float) -> str:
    a = [int(colour[i:i + 2], 16) for i in (1, 3, 5)]
    b = [int(toward[i:i + 2], 16) for i in (1, 3, 5)]
    return "#" + "".join(f"{round(x + (y - x) * amount):02x}" for x, y in zip(a, b))


def _num(text: str, name: str) -> float:
    try:
        v = float(str(text).strip())
    except ValueError:
        raise ValueError(f"{name}: '{text}' is not a number")
    if not math.isfinite(v):
        raise ValueError(f"{name}: must be a finite number")
    return v
