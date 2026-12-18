"""Tk tests for the Truss tab (manual stick frame designer).

Run from LaserCtrl root (needs a display, e.g. xvfb-run):
  python -m unittest engraver_ctrl.test_frame_tab
"""

from __future__ import annotations

import os
import tempfile
import unittest
from unittest import mock


class FrameTabTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import tkinter as tk
        try:
            cls.root = tk.Tk()
            cls.root.geometry("1280x760")
        except tk.TclError as e:
            raise unittest.SkipTest(f"Tk not available: {e}")

    @classmethod
    def tearDownClass(cls):
        try:
            cls.root.destroy()
        except Exception:
            pass

    def make_tab(self, host=None):
        from engraver_ctrl.tab_truss import TrussTab

        class Host:
            font = None
            small_parts_tab = None
            show_engraver_tab = None

        tab = TrussTab(self.root, host or Host())
        tab.pack(fill="both", expand=True)
        self.root.update()
        self.addCleanup(tab.destroy)
        return tab

    def test_draw_points_stick_holes_undo_redo(self):
        tab = self.make_tab()
        d = tab.design
        tab.tool_var.set("point")
        tab._on_tool_change()
        pid = tab.click_point(10.3, 0.4)
        self.assertEqual(d.point_xy(pid), (10, 0))
        self.assertEqual(d.points[pid].edge, "bottom")
        # a click near the top-right corner lands on the corner
        tol = tab._tol() / 2
        pid2 = tab.click_point(305, 40)
        self.assertEqual(d.point_xy(pid2), (300, 40))
        self.assertEqual(d.points[pid2].edge, "right")
        self.assertEqual(tab.click_point(10.2, 0.3), pid)   # existing point reused
        tab.tool_var.set("stick")
        tab.new_layer_var.set("2")
        tab.end_holes_var.set(True)
        self.assertIsNone(tab.click_stick(10, 0))
        sid = tab.click_stick(80, 0.2)
        self.assertEqual(d.sticks[sid].layer, 2)
        self.assertEqual(len(d.sticks[sid].holes), 2)
        self.assertEqual(len(d.points), 3)
        tab.tool_var.set("hole")
        hid = tab.click_hole(45.4, 0.2)
        h = d.get_hole(sid, hid)
        self.assertEqual((h.offset, h.point, h.link), (35, None, None))
        n_undo = len(tab._undo)
        tab.undo()
        self.assertEqual(len(tab.design.sticks[sid].holes), 2)
        tab.redo()
        self.assertEqual(len(tab.design.sticks[sid].holes), 3)
        self.assertEqual(len(tab._undo), n_undo)
        tab.delete(("stick", sid))
        self.assertEqual(tab.design.sticks, {})
        tab.undo()
        self.assertIn(sid, tab.design.sticks)

    def test_hole_snaps_to_other_stick_hole_and_makes_pin(self):
        tab = self.make_tab()
        from engraver_ctrl.frame_core import FrameDesign
        tab.set_design(FrameDesign(80, 60))
        d = tab.design
        a = d.add_stick(d.add_point(0, 30), d.add_point(80, 30), 1)
        b = d.add_stick(d.add_point(40, 0), d.add_point(40, 60), 2)
        h1 = d.add_hole(a, offset=40)
        tab.refresh()
        tab.tool_var.set("hole")
        tab.layer_vis[1].set(False)          # click lands on b (layer 1 hidden)
        hid = tab.click_hole(40.5, 30.4)
        tab.layer_vis[1].set(True)
        h = d.get_hole(b, hid)
        self.assertEqual(h.link, h1)
        self.assertIsNone(h.point)
        # the pin is inside the frame, but no frame point was created there
        self.assertFalse(any(abs(d.point_xy(p)[0] - 40) < 1e-6 and abs(d.point_xy(p)[1] - 30) < 1e-6
                             for p in d.points))
        pins = [p for p in d.pins() if len(p.sticks) == 2]
        self.assertEqual(len(pins), 1)
        self.assertNotIn("hole_blocked", [i.code for i in tab.issues])

    def test_select_drag_and_properties(self):
        tab = self.make_tab()
        from engraver_ctrl.frame_core import sample_design
        tab.set_design(sample_design())
        d = tab.design
        tab.tool_var.set("select")
        tab.click_select(14, 0)                       # bottom diagonal point
        self.assertEqual(tab.selection, ("point", "P5"))
        tab.drag_to(18.2, 0.3)
        tab._on_release(None)
        self.assertEqual(d.point_xy("P5"), (18, 0))
        tab.undo()
        self.assertEqual(tab.design.point_xy("P5"), (14, 0))
        # stick properties: change layer + label
        tab.select(("stick", "S7"))
        f = tab.prop_fields
        f["layer"].var.set("3")
        f["label"].delete(0, "end")
        f["label"].insert(0, "Brace3")
        tab.apply_props()
        self.assertEqual(tab.design.sticks["S7"].layer, 3)
        self.assertEqual(tab.design.sticks["S7"].label, "Brace3")
        self.assertNotIn("collision", [i.code for i in tab.issues])
        # point properties: edge + offset
        tab.select(("point", "P1"))
        tab.prop_fields["offset"].delete(0, "end")
        tab.prop_fields["offset"].insert(0, "abc")
        with mock.patch("engraver_ctrl.tab_truss.messagebox.showerror") as err:
            tab.apply_props()
            err.assert_called_once()
        tab.prop_fields["offset"].delete(0, "end")
        tab.prop_fields["offset"].insert(0, "20")
        tab.prop_fields["edge"].var.set("bottom")
        tab.prop_fields["origin"].var.set("left")
        tab.apply_props()
        self.assertEqual(tab.design.point_xy("P1"), (20, 0))
        tab.select(("hole", "S1", "H2"))
        self.assertEqual(tab.prop_fields["mode"].var.get(), "point")
        tab.prop_fields["mode"].var.set("offset")
        tab.prop_fields["offset"].delete(0, "end")
        tab.prop_fields["offset"].insert(0, "20")
        tab.apply_props()
        h = tab.design.get_hole("S1", "H2")
        self.assertEqual((h.offset, h.point), (20, None))

    def test_issue_click_highlights_and_frame_resize(self):
        tab = self.make_tab()
        tab.on_sample()
        codes = [i.code for i in tab.issues]
        self.assertIn("collision", codes)
        idx = codes.index("collision")
        tab.issue_list.selection_set(idx)
        tab._on_issue_select()
        self.assertEqual(sorted(r[1] for r in tab.highlight), ["S4", "S7"])
        self.assertTrue(tab.canvas.find_withtag("stick:S7"))
        tab.layer_vis[2].set(False)
        tab.redraw()
        self.assertFalse(tab.canvas.find_withtag("stick:S7"))
        tab.layer_vis[2].set(True)
        tab.e_width.delete(0, "end")
        tab.e_width.insert(0, "100")
        tab.on_frame_apply()
        self.assertEqual(tab.design.width, 100)
        self.assertEqual(tab.design.point_xy("P2"), (100, 0))   # right-anchored corner
        self.assertIn("too_long", [i.code for i in tab.issues])  # chords now 112

    def test_save_load_new(self):
        tab = self.make_tab()
        tab.on_sample()
        before = tab.design.to_dict()
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "x.json")
            self.assertTrue(tab.on_save(path=path))
            with mock.patch("engraver_ctrl.tab_truss.messagebox.askyesno", return_value=True):
                tab.on_new()
            self.assertEqual(tab.design.sticks, {})
            self.assertTrue(tab.on_load(path))
            self.assertEqual(tab.design.to_dict(), before)
            bad = os.path.join(tmp, "bad.json")
            with open(bad, "w") as f:
                f.write('{"version": 99}')
            with mock.patch("engraver_ctrl.tab_truss.messagebox.showerror") as err:
                self.assertFalse(tab.on_load(bad))
                err.assert_called_once()
            with mock.patch("engraver_ctrl.tab_truss.filedialog.asksaveasfilename",
                            return_value=os.path.join(tmp, "y.json")):
                self.assertTrue(tab.on_save(ask=True))
            self.assertTrue(os.path.exists(os.path.join(tmp, "y.json")))

    def test_send_to_small_parts(self):
        from engraver_ctrl.frame_core import sample_design
        from engraver_ctrl.tab_small_parts import SmallPartsTab
        shown = []

        class Host:
            font = None
            small_parts_tab = None

            def show_engraver_tab(self, title):
                shown.append(title)

        host = Host()
        small = SmallPartsTab(self.root, host)
        self.addCleanup(small.destroy)
        host.small_parts_tab = small
        tab = self.make_tab(host)
        tab.on_sample()
        with mock.patch("engraver_ctrl.tab_truss.messagebox.showerror") as err:
            tab.on_send()                    # collision error blocks sending
            err.assert_called_once()
        tab.set_design(sample_design(with_collision=False))
        tab.on_send()
        self.assertEqual(shown, ["Small parts"])
        parts = small.get_parts() if hasattr(small, "get_parts") else None
        if parts is not None:
            self.assertEqual(len(parts), 6)

    def test_delete_tool_and_help(self):
        tab = self.make_tab()
        tab.on_sample()
        tab.tool_var.set("delete")
        sel = tab.click_delete(45, 0.2)       # body of the bottom chord
        self.assertEqual(sel, ("stick", "S1"))
        self.assertNotIn("S1", tab.design.sticks)
        win = tab.show_help()
        self.assertEqual(win.title(), "Truss Help")
        win.event_generate("<Escape>")
        self.root.update()

    def test_drag_point_around_corner_and_legacy_load(self):
        tab = self.make_tab()
        tab.tool_var.set("point")
        pid = tab.click_point(10, 0)
        tab.tool_var.set("select")
        tab.click_select(10, 0)
        tab.drag_to(-2, 18.2)
        tab._on_release(None)
        self.assertEqual(tab.design.points[pid].edge, "left")
        self.assertEqual(tab.design.point_xy(pid), (0, 18))
        # v1 file with an interior point: projected, warning in Checks
        import json, os, tempfile
        from engraver_ctrl.frame_core import SCHEMA_NAME
        data = {
            "schema": SCHEMA_NAME, "version": 1,
            "frame": {"width": 90, "height": 60},
            "points": [
                {"id": "A", "x": 0, "y": 0, "x_ref": "left", "y_ref": "bottom"},
                {"id": "B", "x": 40, "y": 0, "x_ref": "left", "y_ref": "bottom"},
                {"id": "IN", "x": 20, "y": 5, "x_ref": "left", "y_ref": "bottom"},
            ],
            "sticks": [{"id": "S", "start": "A", "end": "B", "label": "Bottom"}],
        }
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "old.json")
            with open(path, "w") as f:
                json.dump(data, f)
            self.assertTrue(tab.on_load(path))
        self.assertEqual(tab.design.point_xy("IN")[1], 0)   # moved onto the bottom edge
        self.assertIn("projected_point", [i.code for i in tab.issues])


    def test_drag_stops_flush_against_same_layer_stick(self):
        from engraver_ctrl.frame_core import FrameDesign
        tab = self.make_tab()
        tab.set_design(FrameDesign(200, 100))
        d = tab.design
        p = d.add_point(60, 0)
        q = d.add_point(60, 100)
        sx = d.add_stick(p, q, 1)
        sy = d.add_stick(d.add_point(150, 0), d.add_point(150, 100), 1)
        tab.refresh()
        tab.tool_var.set("select")
        # drag the whole stick X to the right, well past stick Y
        tab.click_select(60, 50)
        self.assertEqual(tab.selection, ("stick", sx))
        n_undo = len(tab._undo)
        tab.drag_to(100, 50)
        self.assertAlmostEqual(d.point_xy(p)[0], 100, delta=0.1)
        tab.drag_to(190, 50)
        self.assertAlmostEqual(d.point_xy(p)[0], 140, delta=0.1)   # flush, 10 mm wide
        self.assertEqual(tab._blocked_ids, {sy})                   # blocker is tinted
        tab.drag_to(195, 50)                                       # stays put while pushing
        self.assertAlmostEqual(d.point_xy(p)[0], 140, delta=0.1)
        tab.drag_to(120, 50)                                       # and can move back
        self.assertAlmostEqual(d.point_xy(p)[0], 120, delta=0.1)
        tab._on_release(None)
        self.assertEqual(len(tab._undo), n_undo + 1)               # one snapshot per drag
        self.assertEqual([i.code for i in tab.issues if i.code == "collision"], [])
        tab.undo()
        self.assertEqual(tab.design.point_xy(p), (60, 0))
        tab._blocked_ids = set()

    def test_drag_point_blocked_and_other_layer_passes(self):
        from engraver_ctrl.frame_core import FrameDesign
        tab = self.make_tab()
        tab.set_design(FrameDesign(200, 100))
        d = tab.design
        p = d.add_point(60, 0)
        d.add_stick(p, d.add_point(60, 100), 1)
        sy = d.add_stick(d.add_point(150, 0), d.add_point(150, 100), 1)
        tab.refresh()
        tab.click_select(60, 0)
        self.assertEqual(tab.selection, ("point", p))
        tab.drag_to(195, 0)
        x = d.point_xy(p)[0]
        self.assertTrue(60 < x < 150)
        self.assertEqual(tab._blocked_ids, {sy})
        tab._on_release(None)
        d.sticks[sy].layer = 2
        tab.refresh()
        tab.click_select(x, 0)
        tab.drag_to(195, 0)
        self.assertAlmostEqual(d.point_xy(p)[0], 195, delta=0.1)   # other layer: passes
        tab._on_release(None)
        tab._blocked_ids = set()

    def test_pre_existing_overlap_not_frozen_in_tab(self):
        tab = self.make_tab()
        tab.on_sample()                       # Brace overlaps the Right stick on L2
        d = tab.design
        s7 = d.sticks["S7"]
        tab.click_select(80, 38)              # on the brace, away from other sticks
        self.assertEqual(tab.selection, ("stick", "S7"))
        before = d.point_state(s7.start)
        tab.drag_to(75, 38)
        self.assertNotEqual(d.point_state(s7.start), before)
        self.assertEqual(tab._blocked_ids, set())
        tab._on_release(None)

    def _edge_stick(self, tab, a, b, layer=1):
        d = tab.design
        ids = []
        for edge, t in (a, b):
            pid = d.add_point(0, 0, edge=edge)
            d._assign_point(pid, edge, t, keep_origin=False)
            ids.append(pid)
        sid = d.add_stick(ids[0], ids[1], layer)
        tab.selection = ("stick", sid)
        tab.refresh()
        return sid, ids

    def test_length_field_changes_stick_one_undo_step(self):
        tab = self.make_tab()
        d = tab.design
        sid, (a, b) = self._edge_stick(tab, ("bottom", 20), ("bottom", 120))
        entry = tab.prop_fields["length"]
        self.assertEqual(entry.get(), "112")
        n_undo = len(tab._undo)
        entry.delete(0, "end")
        entry.insert(0, "62")
        tab.apply_length()
        self.assertAlmostEqual(d.stick_length(sid), 62)
        self.assertEqual(d.point_xy(a), (20, 0))
        self.assertEqual(len(tab._undo), n_undo + 1)
        self.assertEqual(tab.prop_fields["length"].get(), "62")
        tab.undo()
        self.assertAlmostEqual(tab.design.stick_length(sid), 112)

    def test_length_field_keep_end(self):
        tab = self.make_tab()
        sid, (a, b) = self._edge_stick(tab, ("bottom", 20), ("bottom", 120))
        tab.keep_var.set("End")
        e = tab.prop_fields["length"]
        e.delete(0, "end")
        e.insert(0, "62")
        tab.apply_length()
        self.assertEqual(tab.design.point_xy(b), (120, 0))
        self.assertAlmostEqual(tab.design.point_xy(a)[0], 70)

    def test_length_field_error_keeps_geometry(self):
        tab = self.make_tab()
        sid, (a, b) = self._edge_stick(tab, ("bottom", 20), ("bottom", 120))
        before = tab.design.to_dict()
        n_undo = len(tab._undo)
        for bad in ("9999", "abc", "5"):
            e = tab.prop_fields["length"]
            e.delete(0, "end")
            e.insert(0, bad)
            with mock.patch("engraver_ctrl.tab_truss.messagebox.showerror") as err:
                tab.apply_length()
            self.assertTrue(err.called, bad)
            self.assertEqual(tab.design.to_dict(), before)
            self.assertEqual(tab.prop_fields["length"].get(), "112")   # old value restored
        self.assertEqual(len(tab._undo), n_undo)
        self.assertIn("not changed", tab.status_var.get())

    def test_duplicate_button_and_ctrl_d(self):
        tab = self.make_tab()
        sid, (a, b) = self._edge_stick(tab, ("bottom", 100), ("top", 100))
        d = tab.design
        n = len(d.sticks)
        n_undo = len(tab._undo)
        tab.btn_duplicate.invoke()
        self.assertEqual(len(d.sticks), n + 1)
        self.assertEqual(len(tab._undo), n_undo + 1)
        new = tab.selection
        self.assertEqual(new[0], "stick")
        self.assertNotEqual(new[1], sid)
        # Ctrl+D on the canvas duplicates the (now selected) copy again
        tab.canvas.focus_force()
        tab.canvas.event_generate("<Control-d>")
        self.root.update()
        self.assertEqual(len(tab.design.sticks), n + 2)
        self.assertEqual(len(tab._undo), n_undo + 2)
        tab.undo()
        self.assertEqual(len(tab.design.sticks), n + 1)

    def test_duplicate_failure_reports(self):
        tab = self.make_tab()
        tab.design.width = 20
        sid, _ = self._edge_stick(tab, ("bottom", 10), ("top", 10))
        for _i in range(2):
            tab.selection = ("stick", sid)
            tab.duplicate_selection()
        tab.selection = ("stick", sid)
        before = tab.design.to_dict()
        with mock.patch("engraver_ctrl.tab_truss.messagebox.showerror") as err:
            self.assertIsNone(tab.duplicate_selection())
        self.assertTrue(err.called)
        self.assertEqual(tab.design.to_dict(), before)

    def _long_stick(self, tab, length=200):
        d = tab.design
        d.resize(max(d.width, length + 40), max(d.height, 60))
        a = d.add_point(16, 0)
        b = d.add_point(10 + length - 6, 0)
        sid = d.add_stick(a, b, 1)
        tab.selection = ("stick", sid)
        tab.refresh()
        return sid

    def test_split_button_one_undo_step(self):
        tab = self.make_tab()
        sid = self._long_stick(tab)
        n_undo = len(tab._undo)
        self.assertEqual(tab.split_max_var.get(), "100")
        tab.btn_split.invoke()
        d = tab.design
        self.assertEqual(len(d.sticks), 3)
        self.assertEqual(len(tab._undo), n_undo + 1)
        self.assertEqual(tab.selection, ("stick", sid))
        self.assertEqual(str(tab.prop_fields["length"].cget("state")), "disabled")
        self.assertIn("Split", tab.status_var.get())
        splice = [s for s in d.sticks.values() if s.label.endswith("splice 1")][0]
        self.assertEqual((splice.layer, d.piece_range(splice.id)[:2]), (2, (80.0, 120.0)))
        tab.undo()
        self.assertEqual(len(tab.design.sticks), 1)

    def test_split_errors_and_warning(self):
        tab = self.make_tab()
        sid = self._long_stick(tab, 90)
        before = tab.design.to_dict()
        with mock.patch("engraver_ctrl.tab_truss.messagebox.showerror") as err:
            self.assertIsNone(tab.split_selection())
        self.assertTrue(err.called)
        self.assertEqual(tab.design.to_dict(), before)
        tab2 = self.make_tab()
        self._long_stick(tab2, 205)
        tab2.splice_holes_var.set("2-2")
        with mock.patch("engraver_ctrl.tab_truss.messagebox.showwarning") as warn:
            res = tab2.split_selection()
        self.assertTrue(warn.called)                      # last joint moved
        self.assertEqual(len(tab2.design.sticks[res.splices[0]].holes), 4)

    def test_ends_combo(self):
        tab = self.make_tab()
        sid = self._long_stick(tab, 80)
        tab.prop_fields["ends"].var.set("flat/round")
        tab.apply_props()
        self.assertEqual(tab.design.sticks[sid].ends, ["flat", "round"])
        self.assertAlmostEqual(tab.design.stick_length(sid), 74)

    def _fade_design(self, tab):
        d = tab.design
        d.resize(160, 70)
        d.add_stick(d.add_point(0, 0), d.add_point(160, 0, edge="bottom", origin="right"), 1)
        d.add_stick(d.add_point(0, 35, edge="left"), d.add_point(160, 35, edge="right"), 2)
        d.add_stick(d.add_point(80, 0), d.add_point(120, 70, edge="top"), 3)
        tab.refresh()
        return d

    def _stick_items(self, tab, sid):
        out = []
        for it in tab.canvas.find_withtag(f"stick:{sid}"):
            c = tab.canvas
            out.append((c.itemcget(it, "fill"), c.itemcget(it, "stipple"),
                        c.itemcget(it, "outline"), float(c.itemcget(it, "width"))))
        return out

    def test_fade_modes_render(self):
        tab = self.make_tab()
        self._fade_design(tab)
        self.assertEqual([v.get() for v in tab.layer_fade.values()], ["Solid"] * 3)
        base = self._stick_items(tab, "S1")
        self.assertEqual(len(base), 2)                       # fill + outline, as before
        for mode, stipple in (("50%", "gray50"), ("25%", "gray25")):
            tab.layer_fade[2].set(mode)
            tab.layer_fade[3].set(mode)
            tab.redraw()
            self.root.update()
            l2 = self._stick_items(tab, "S2")
            self.assertTrue(any(st == stipple for _f, st, _o, _w in l2), mode)
            l1 = self._stick_items(tab, "S1")
            # L1 outline is redrawn on top of the faded layers, a bit thicker
            self.assertGreaterEqual(len(l1), 3, mode)   # once more per faded layer above
            self.assertTrue(any(w == 2.0 for _f, _st, o, w in l1 if o), mode)
        tab.layer_fade[2].set("Outline")
        tab.redraw()
        l2 = self._stick_items(tab, "S2")
        self.assertFalse(any(f for f, _st, _o, _w in l2))     # no fill at all
        self.assertTrue(any(o for _f, _st, o, _w in l2))
        for l in (2, 3):
            tab.layer_fade[l].set("Solid")
        tab.redraw()
        self.assertEqual(self._stick_items(tab, "S1"), base)  # back to normal

    def test_faded_selected_stick_stays_highlighted(self):
        tab = self.make_tab()
        self._fade_design(tab)
        tab.layer_fade[3].set("Outline")
        tab.selection = ("stick", "S3")
        tab.refresh()
        from engraver_ctrl.tab_truss import SELECT_COLOR
        items = tab.canvas.find_withtag("stick:S3")
        self.assertEqual(tab.canvas.gettags(items[-1])[1], "stick:S3")
        self.assertTrue(any(tab.canvas.itemcget(i, "outline") == SELECT_COLOR for i in items))

    def test_split_holes_combo_modes(self):
        tab = self.make_tab()
        sid = self._long_stick(tab, 200)
        self.assertEqual(tab.splice_holes_var.get(), "1-1")
        self.assertEqual(tab.splice_gap_var.get(), "10")
        tab.splice_holes_var.set("1-2")
        res = tab.split_selection()
        sp = tab.design.sticks[res.splices[0]]
        self.assertEqual(sp.splice_holes, "1-2")
        self.assertEqual(len(sp.holes), 3)
        tab2 = self.make_tab()
        self._long_stick(tab2, 200)
        tab2.splice_holes_var.set("2-2")
        tab2.splice_gap_var.set("13")
        with mock.patch("engraver_ctrl.tab_truss.messagebox.showwarning") as warn:
            res = tab2.split_selection()
        self.assertTrue(warn.called)
        self.assertEqual(tab2.design.sticks[res.splices[0]].splice_gap, 13.0)

    def test_stick_drag_into_corner_keeps_length_one_undo(self):
        tab = self.make_tab()
        d = tab.design
        d.resize(160, 60)
        a = d.add_point(20, 0)
        b = d.add_point(100, 0)
        sid = d.add_stick(a, b, 1)
        tab.refresh()
        L = d.stick_length(sid)
        n_undo = len(tab._undo)
        tab.click_select(60, 0)
        self.assertEqual(tab._drag["sel"], ("stick", sid))
        for x in (90, 120, 150, 190):
            tab.drag_to(x, 0)
            self.assertAlmostEqual(d.stick_length(sid), L, places=6)
        self.assertEqual(d.point_xy(b), (160, 0))
        self.assertIn("corner", tab.status_var.get())
        tab._on_release(None)
        self.assertEqual(len(tab._undo), n_undo + 1)
        tab.undo()
        self.assertEqual(tab.design.point_xy(b), (100, 0))

    def test_point_drag_may_change_length(self):
        tab = self.make_tab()
        d = tab.design
        d.resize(160, 60)
        a = d.add_point(20, 0)
        b = d.add_point(100, 0)
        sid = d.add_stick(a, b, 1)
        tab.refresh()
        tab.click_select(100, 0)
        self.assertEqual(tab._drag["sel"], ("point", b))
        tab.drag_to(130, 0)
        self.assertAlmostEqual(d.stick_length(sid), 122.0)
        tab._on_release(None)


if __name__ == "__main__":
    unittest.main()
