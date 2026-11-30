#!/usr/bin/env python3
"""Tests for Machine-tab live G-code preview: parse, classify, map, canvas."""

from __future__ import annotations

import os
import sys
import unittest
from unittest import mock

_HERE = os.path.dirname(os.path.abspath(__file__))
_APP = os.path.dirname(_HERE)
if _APP not in sys.path:
    sys.path.insert(0, _APP)


def _seg(kind, line_index, x1, y1, x2, y2, arc=False):
    from engraver_ctrl.live_preview import MotionSegment

    return MotionSegment(
        kind=kind,
        line_index=line_index,
        x1=x1, y1=y1, x2=x2, y2=y2,
        points=((x1, y1), (x2, y2)),
        arc=arc,
    )


class ParseMotionTests(unittest.TestCase):
    def test_g90_absolute_and_modal(self):
        from engraver_ctrl.live_preview import parse_motion_segments

        segs = parse_motion_segments([
            "G90",
            "G0 X10 Y0",
            "G1 X20 Y0 F600",
            "X20 Y10",
            "G0 X0 Y0",
        ])
        kinds = [s.kind for s in segs]
        self.assertEqual(kinds, ["travel", "cut", "cut", "travel"])
        self.assertEqual(segs[0].line_index, 2)
        self.assertEqual((segs[0].x1, segs[0].y1, segs[0].x2, segs[0].y2), (0, 0, 10, 0))
        self.assertEqual((segs[1].x2, segs[1].y2), (20, 0))
        self.assertEqual((segs[2].x2, segs[2].y2), (20, 10))
        self.assertEqual((segs[3].x2, segs[3].y2), (0, 0))

    def test_g91_relative(self):
        from engraver_ctrl.live_preview import parse_motion_segments

        segs = parse_motion_segments([
            "G91",
            "G0 X10 Y0",
            "G1 X0 Y5",
            "G90",
            "G1 X0 Y0",
        ])
        self.assertEqual(len(segs), 3)
        self.assertEqual((segs[0].x2, segs[0].y2), (10, 0))
        self.assertEqual((segs[1].x1, segs[1].y1, segs[1].x2, segs[1].y2), (10, 0, 10, 5))
        self.assertEqual((segs[2].x2, segs[2].y2), (0, 0))
        self.assertEqual(segs[1].kind, "cut")

    def test_arc_is_one_polyline(self):
        from engraver_ctrl.live_preview import parse_motion_segments

        segs = parse_motion_segments([
            "G90",
            "G0 X0 Y5",
            "G3 X10 Y5 I5 J0",
        ])
        self.assertEqual(len(segs), 2)
        arc = segs[1]
        self.assertTrue(arc.arc)
        self.assertEqual(arc.kind, "cut")
        self.assertGreater(len(arc.points), 8)
        ys = [p[1] for p in arc.points]
        # Semicircle centre (5, 5) bulges down toward Y=0.
        self.assertLess(min(ys), 1.0)
        self.assertAlmostEqual(arc.x2, 10.0)
        self.assertAlmostEqual(arc.y2, 5.0)


class ClassifyProgressTests(unittest.TestCase):
    def setUp(self):
        # 5 segments on lines 1..5: travel, then a square of cuts.
        self.segs = [
            _seg("travel", 1, 0, 0, 10, 0),
            _seg("cut", 2, 10, 0, 20, 0),
            _seg("cut", 3, 20, 0, 20, 10),
            _seg("cut", 4, 20, 10, 10, 10),
            _seg("cut", 5, 10, 10, 10, 0),
        ]

    def test_nothing_sent_is_all_upcoming(self):
        from engraver_ctrl.live_preview import classify_run_progress

        states, head, current = classify_run_progress(self.segs, sent_line=0)
        self.assertEqual(states, ["upcoming"] * 5)
        self.assertIsNone(current)
        self.assertIsNone(head)

    def test_planner_queue_marks_done_before_window(self):
        from engraver_ctrl.live_preview import classify_run_progress

        # sent=4, queued=2 => done_line=2. Without WPos, current is
        # the first segment after done_line (line 3).
        states, head, current = classify_run_progress(
            self.segs, sent_line=4, queued=2,
        )
        self.assertEqual(
            states,
            ["done", "done", "current", "upcoming", "upcoming"],
        )
        self.assertEqual(current, 2)
        self.assertEqual(head, (20.0, 0.0))

    def test_wpos_selects_current_in_window(self):
        from engraver_ctrl.live_preview import classify_run_progress

        # Same window [2, 4]; WPos sits on the middle of line 4.
        states, head, current = classify_run_progress(
            self.segs, sent_line=4, queued=2, wpos=(15.0, 10.0),
        )
        self.assertEqual(
            states,
            ["done", "done", "done", "current", "upcoming"],
        )
        self.assertEqual(current, 3)
        self.assertEqual(head, (15.0, 10.0))

    def test_wpos_is_used_even_when_far_from_path(self):
        from engraver_ctrl.live_preview import classify_run_progress

        # Far from every segment: fall back to the line heuristic,
        # but the head stays at WPos (relative / work position).
        states, head, current = classify_run_progress(
            self.segs, sent_line=4, queued=2, wpos=(1000.0, 1000.0),
        )
        self.assertEqual(
            states,
            ["done", "done", "current", "upcoming", "upcoming"],
        )
        self.assertEqual(current, 2)
        self.assertEqual(head, (1000.0, 1000.0))

    def test_empty_planner_uses_sent_line_as_current(self):
        from engraver_ctrl.live_preview import classify_run_progress

        states, _head, current = classify_run_progress(
            self.segs, sent_line=3, queued=0,
        )
        self.assertEqual(current, 2)
        self.assertEqual(states[2], "current")
        self.assertEqual(states[:2], ["done", "done"])
        self.assertEqual(states[3:], ["upcoming", "upcoming"])


class CoordinateMappingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import tkinter as tk

        try:
            cls.root = tk.Tk()
            cls.root.withdraw()
        except tk.TclError as e:
            raise unittest.SkipTest(f"Tk not available: {e}")

    @classmethod
    def tearDownClass(cls):
        try:
            cls.root.destroy()
        except Exception:
            pass

    def test_transform_is_x_right_y_up(self):
        from engraver_ctrl.live_preview import LiveGcodePreview, parse_motion_segments

        canvas = self.root
        # Use a real Canvas with a known size.
        import tkinter as tk

        cv = tk.Canvas(self.root, width=200, height=200)
        cv.pack()
        self.root.update_idletasks()
        preview = LiveGcodePreview(cv)
        preview.load_lines(["G90", "G0 X0 Y0", "G1 X10 Y10"])
        preview.recompute_transform()
        sx0, sy0 = preview.transform(0, 0)
        sx1, sy1 = preview.transform(10, 10)
        sx_right, _ = preview.transform(10, 0)
        # X right, Y up (smaller canvas y is higher machine Y).
        self.assertGreater(sx_right, sx0)
        self.assertGreater(sx1, sx0)
        self.assertLess(sy1, sy0)
        cv.destroy()


class LivePreviewUiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import tkinter as tk
        from common.ui import enable_dpi_awareness, init_fonts

        enable_dpi_awareness()
        try:
            cls.root = tk.Tk()
            cls.root.withdraw()
        except tk.TclError as e:
            raise unittest.SkipTest(f"Tk not available: {e}")
        init_fonts(cls.root, size=10)

    @classmethod
    def tearDownClass(cls):
        try:
            cls.root.destroy()
        except Exception:
            pass

    def setUp(self):
        from engraver_ctrl.tab_machine import MachineTab

        self.mb_patch = mock.patch("engraver_ctrl.tab_machine.messagebox")
        self.log_patch = mock.patch("engraver_ctrl.tab_machine.LOG_FILE", os.devnull)
        self.mb_patch.start()
        self.log_patch.start()

        class Host:
            font = ("Segoe UI", 10)
            ser = None

        self.host = Host()
        self.tab = MachineTab(self.root, self.host)
        try:
            self.root.update()
        except Exception:
            pass
        self.addCleanup(self._cleanup)

    def _cleanup(self):
        try:
            self.root.update()
        except Exception:
            pass
        try:
            self.tab.destroy()
        except Exception:
            pass
        self.mb_patch.stop()
        self.log_patch.stop()

    def test_status_and_accepted_line_update_preview_states(self):
        from engraver_ctrl.live_preview import CUT_CURRENT, CUT_DONE, CUT_UPCOMING

        lines = [
            "G90",
            "G0 X10 Y0",
            "G1 X20 Y0 F600",
            "G1 X20 Y10",
            "G1 X10 Y10",
            "G1 X10 Y0",
        ]
        self.tab.preview.load_lines(lines)
        self.root.update()
        self.assertGreater(len(self.tab.preview.segments), 0)
        # Static: no current, no head.
        self.assertFalse(self.tab.preview.running)
        self.assertIsNone(self.tab.preview.head_xy)

        # Line numbers in `lines`: 2 travel, 3-6 cuts. WPos (15,10) lies
        # on line 5 (20,10)->(10,10). sent=5, queued=2 => done_line=3,
        # window [3, 5]; current snaps to line 5.
        self.tab.is_running = True
        self.tab._run_accepted_index = 5
        self.tab._live_status = {
            "state": "Run",
            "wpos": (15.0, 10.0),
            "buf_queued": 2,
        }
        self.tab._refresh_live_preview(force=True)
        self.root.update()

        by_line = {s.line_index: st for s, st in zip(self.tab.preview.segments, self.tab.preview.states)}
        self.assertEqual(by_line[2], "done")
        self.assertEqual(by_line[3], "done")
        self.assertEqual(by_line[4], "done")
        self.assertEqual(by_line[5], "current")
        self.assertEqual(by_line[6], "upcoming")
        self.assertEqual(self.tab.preview.head_xy, (15.0, 10.0))
        current_seg = next(s for s, st in zip(self.tab.preview.segments, self.tab.preview.states) if st == "current")
        fill = self.tab.preview.canvas.itemcget(current_seg.item, "fill")
        self.assertEqual(str(fill).lower(), CUT_CURRENT.lower())
        upcoming_seg = next(s for s, st in zip(self.tab.preview.segments, self.tab.preview.states) if st == "upcoming")
        self.assertEqual(str(self.tab.preview.canvas.itemcget(upcoming_seg.item, "fill")).lower(), CUT_UPCOMING.lower())
        done_cut = next(
            s for s, st in zip(self.tab.preview.segments, self.tab.preview.states)
            if st == "done" and s.kind == "cut"
        )
        self.assertEqual(str(self.tab.preview.canvas.itemcget(done_cut.item, "fill")).lower(), CUT_DONE.lower())

        self.tab.is_running = False
        self.tab.preview.reset_to_static()
        self.assertFalse(self.tab.preview.running)
        self.assertIsNone(self.tab.preview.head_xy)


if __name__ == "__main__":
    unittest.main()
