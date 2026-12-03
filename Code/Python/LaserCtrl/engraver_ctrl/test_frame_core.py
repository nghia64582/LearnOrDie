"""Tests for the manual stick frame model (engraver_ctrl.frame_core).

Run from LaserCtrl root:
  python -m unittest engraver_ctrl.test_frame_core
(pytest also collects these.)
"""

from __future__ import annotations

import json
import math
import os
import tempfile
import unittest

from engraver_ctrl.frame_core import (
    SCHEMA_NAME,
    SCHEMA_VERSION,
    FrameDesign,
    convex_distance,
    convex_overlap_depth,
    matrix_rank,
    point_in_convex,
    sample_design,
)


def codes(design):
    return sorted(i.code for i in design.validate())


def two_point_stick(d, a, b, layer=1, holes=True):
    p = d.add_point(*a)
    q = d.add_point(*b)
    sid = d.add_stick(p, q, layer)
    if holes:
        d.add_hole(sid, point=p)
        d.add_hole(sid, point=q)
    return sid, p, q


class ModelTests(unittest.TestCase):
    def test_points_follow_their_edge_on_resize(self):
        d = FrameDesign(100, 50)
        a = d.add_point(10, 5)
        b = d.add_point(100, 50, x_ref="right", y_ref="top")
        c = d.add_point(90, 5, x_ref="right")
        d.resize(150, 80)
        self.assertEqual(d.point_xy(a), (10, 5))
        self.assertEqual(d.point_xy(b), (150, 80))
        self.assertEqual(d.point_xy(c), (140, 5))
        self.assertEqual(d.points[c].x, 10)       # stored as offset from the right

    def test_stick_length_and_polygon(self):
        d = FrameDesign()
        sid, p, q = two_point_stick(d, (0, 0), (92, 0))
        self.assertAlmostEqual(d.stick_length(sid), 104.0)
        poly = d.stick_polygon(sid)
        xs = [x for x, _ in poly]
        ys = [y for _, y in poly]
        self.assertAlmostEqual(min(xs), -6.0)
        self.assertAlmostEqual(max(xs), 98.0)
        self.assertAlmostEqual(max(ys), 5.0)
        self.assertAlmostEqual(min(ys), -5.0)
        self.assertTrue(point_in_convex((46, 0), poly))
        self.assertFalse(point_in_convex((46, 5.5), poly))

    def test_holes_by_point_and_offset(self):
        d = FrameDesign()
        sid, p, q = two_point_stick(d, (0, 0), (30, 40), holes=False)
        h1 = d.add_hole(sid, offset=25)
        h2 = d.add_hole(sid, point=q)
        x, y = d.hole_xy(sid, d.get_hole(sid, h1))
        self.assertAlmostEqual(x, 15)
        self.assertAlmostEqual(y, 20)
        self.assertAlmostEqual(d.hole_local(sid, d.get_hole(sid, h2))[0], 50)
        # moving the point moves the hole; offsets stay relative to start
        d.set_point_xy(q, 60, 80)
        self.assertEqual(d.hole_xy(sid, d.get_hole(sid, h2)), (60, 80))
        self.assertAlmostEqual(d.hole_xy(sid, d.get_hole(sid, h1))[0], 15)
        with self.assertRaises(ValueError):
            d.add_hole(sid)
        with self.assertRaises(ValueError):
            d.add_hole(sid, offset=1, point=p)

    def test_remove_point_cascades_and_prunes(self):
        d = FrameDesign()
        s1, p, q = two_point_stick(d, (0, 0), (50, 0))
        s2 = d.add_stick(q, d.add_point(50, 50), 2)
        d.add_hole(s2, point=q)
        d.remove_point(q)
        self.assertEqual(d.sticks, {})
        d2 = FrameDesign()
        s1, p, q = two_point_stick(d2, (0, 0), (50, 0), holes=False)
        d2.remove_stick(s1)
        self.assertEqual(d2.points, {})

    def test_ids_and_bad_input(self):
        d = FrameDesign()
        p = d.add_point(0, 0)
        q = d.add_point(10, 0)
        self.assertEqual((p, q), ("P1", "P2"))
        with self.assertRaises(ValueError):
            d.add_stick(p, p)
        with self.assertRaises(ValueError):
            d.add_stick(p, q, layer=4)
        with self.assertRaises(ValueError):
            d.add_stick(p, "P9")
        with self.assertRaises(ValueError):
            d.set_point_xy(p, 0, 0, x_ref="middle")

    def test_pins_and_rigidity(self):
        d = sample_design(with_collision=False)
        pins = [p for p in d.pins() if len(p.sticks) >= 2]
        self.assertEqual(len(pins), 8)
        self.assertTrue(all(len(p.sticks) == 2 for p in pins))
        rank, need = d.rigidity()
        self.assertEqual((rank, need), (15, 15))
        # one diagonal still braces the box (5 bodies, 6 pins)
        d.remove_stick("S6")
        rank, need = d.rigidity()
        self.assertEqual(rank, need)
        # no diagonal -> four-bar mechanism
        d.remove_stick("S5")
        rank, need = d.rigidity()
        self.assertEqual(need - rank, 1)

    def test_geometry_helpers(self):
        sq = [(0, 0), (2, 0), (2, 2), (0, 2)]
        sq2 = [(x + 1, y + 1) for x, y in sq]
        sq3 = [(x + 3, y) for x, y in sq]
        self.assertAlmostEqual(convex_overlap_depth(sq, sq2), 1.0)
        self.assertLessEqual(convex_overlap_depth(sq, sq3), 0)
        self.assertAlmostEqual(convex_distance(sq, sq3), 1.0)
        self.assertEqual(matrix_rank([[1, 2], [2, 4]]), 1)
        self.assertEqual(matrix_rank([[1, 0], [0, 1], [1, 1]]), 2)

    def test_to_parts(self):
        d = sample_design(with_collision=False)
        parts = d.to_parts()
        self.assertEqual(len(parts), 6)
        bottom = parts[0]
        self.assertEqual(bottom.label, "Bottom")
        self.assertAlmostEqual(bottom.length, 102)
        self.assertEqual(bottom.hole_centers, [6, 20, 82, 96])
        self.assertTrue(bottom.is_cut_down and bottom.is_cut_up)


class ValidationTests(unittest.TestCase):
    def test_sample_without_collision_has_only_spacer_warnings(self):
        d = sample_design(with_collision=False)
        self.assertEqual(codes(d), ["pin_gap", "pin_gap"])

    def test_sample_collision_reported(self):
        d = sample_design()
        issues = d.validate()
        col = [i for i in issues if i.code == "collision"]
        self.assertEqual(len(col), 1)
        self.assertEqual(sorted(r[1] for r in col[0].refs), ["S4", "S7"])
        self.assertEqual(col[0].level, "error")

    def test_too_long_and_span(self):
        d = FrameDesign()
        sid, _, _ = two_point_stick(d, (0, 0), (92, 0))
        self.assertNotIn("too_long", codes(d))
        d2 = FrameDesign()
        two_point_stick(d2, (0, 0), (93, 0))
        self.assertIn("too_long", codes(d2))
        self.assertIn("hole_span", codes(d2))

    def test_hole_rules(self):
        d = FrameDesign()
        sid, p, q = two_point_stick(d, (0, 0), (50, 0), holes=False)
        d.add_hole(sid, offset=10)
        self.assertEqual([i.code for i in d.validate() if i.code.startswith("hole")], [])
        d.add_hole(sid, offset=-2)          # 4 mm from the end: warning
        self.assertIn("hole_near_end", codes(d))
        d.add_hole(sid, offset=54)          # 2 mm from the end: breaks out
        self.assertIn("hole_outside", codes(d))
        d.add_hole(sid, offset=12)          # 2 mm centre distance -> overlap
        self.assertIn("holes_overlap", codes(d))
        d3 = FrameDesign()
        sid3, _, _ = two_point_stick(d3, (0, 0), (50, 0), holes=False)
        d3.add_hole(sid3, point=d3.add_point(25, 4))   # 4 + 1.5 > 5
        self.assertIn("hole_outside", codes(d3))
        d4 = FrameDesign()
        sid4, _, _ = two_point_stick(d4, (0, 0), (50, 0), holes=False)
        d4.add_hole(sid4, point=d4.add_point(25, 3))   # wall 0.5 mm, off axis
        self.assertIn("hole_off_axis", codes(d4))

    def test_same_layer_overlap_vs_other_layer(self):
        d = FrameDesign()
        a, p, q = two_point_stick(d, (0, 0), (80, 0), layer=1)
        b, r, s = two_point_stick(d, (40, -30), (40, 30), layer=1)
        self.assertIn("collision", codes(d))
        d.sticks[b].layer = 2
        self.assertNotIn("collision", codes(d))
        # stick b crosses a; a has no hole there -> fine, nothing blocked
        self.assertNotIn("hole_blocked", codes(d))

    def test_clearance_warning(self):
        d = FrameDesign()
        two_point_stick(d, (0, 0), (60, 0), layer=1)
        two_point_stick(d, (0, 10.5), (60, 10.5), layer=1)   # 0.5 mm gap
        self.assertIn("clearance", codes(d))
        self.assertNotIn("collision", codes(d))

    def test_pin_member_counts(self):
        d = FrameDesign()
        p = d.add_point(0, 0)
        q = d.add_point(50, 0)
        r = d.add_point(0, 50)
        t = d.add_point(-50, 0)
        s1 = d.add_stick(p, q, 1)
        s2 = d.add_stick(p, r, 2)
        s3 = d.add_stick(p, t, 3)
        for s in (s1, s2, s3):
            d.add_hole(s, point=p)
        c = codes(d)
        self.assertIn("pin_many", c)
        d.add_hole(s1, offset=40)
        self.assertIn("pin_single", codes(d))

    def test_pin_same_layer_and_gap(self):
        d = FrameDesign()
        p = d.add_point(0, 0)
        s1 = d.add_stick(p, d.add_point(50, 0), 1)
        s2 = d.add_stick(p, d.add_point(0, 50), 3)
        d.add_hole(s1, point=p)
        d.add_hole(s2, point=p)
        self.assertIn("pin_gap", codes(d))
        d.sticks[s2].layer = 1
        self.assertIn("pin_same_layer", codes(d))

    def test_hole_blocked_by_other_layer(self):
        d = FrameDesign()
        a, p, q = two_point_stick(d, (0, 0), (80, 0), layer=1, holes=False)
        d.add_hole(a, offset=40)
        b, r, s = two_point_stick(d, (40, -30), (40, 30), layer=2, holes=False)
        self.assertIn("hole_blocked", codes(d))
        # a matching hole in b turns it into a pin
        d.sticks[a].holes[0].offset = None
        d.sticks[a].holes[0].point = d.add_point(40, 0)
        d.add_hole(b, point=d.sticks[a].holes[0].point)
        self.assertNotIn("hole_blocked", codes(d))


class JsonTests(unittest.TestCase):
    def test_round_trip(self):
        d = sample_design()
        d.sticks["S5"].holes.append(type(d.sticks["S5"].holes[0])("H99", offset=30.0))
        text = d.to_json()
        data = json.loads(text)
        self.assertEqual(data["schema"], SCHEMA_NAME)
        self.assertEqual(data["version"], SCHEMA_VERSION)
        d2 = FrameDesign.from_json(text)
        self.assertEqual(d2.to_dict(), d.to_dict())
        self.assertEqual([str(i) for i in d2.validate()], [str(i) for i in d.validate()])

    def test_save_load_file(self):
        d = sample_design(with_collision=False)
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "f.json")
            d.save(path)
            self.assertEqual(FrameDesign.load(path).to_dict(), d.to_dict())

    def test_defaults_and_errors(self):
        d = FrameDesign.from_dict({
            "version": 1, "frame": {"width": 50, "height": 20},
            "points": [{"id": "A", "x": 0, "y": 0}, {"id": "B", "x": 40, "y": 0}],
            "sticks": [{"id": "S", "start": "A", "end": "B", "holes": [{"id": "h", "offset": 5}]}],
        })
        s = d.sticks["S"]
        self.assertEqual((s.layer, s.width, s.cap_radius), (1, 10.0, 6.0))
        self.assertEqual(s.holes[0].diameter, 3.0)
        bad = [
            {"version": SCHEMA_VERSION + 1},
            {"schema": "other"},
            {"points": [{"id": "A", "x": 0, "y": 0}],
             "sticks": [{"id": "S", "start": "A", "end": "Z"}]},
            {"points": [{"id": "A", "x": 0, "y": 0}, {"id": "A", "x": 1, "y": 0}]},
            {"points": [{"id": "A", "x": 0, "y": 0}, {"id": "B", "x": 9, "y": 0}],
             "sticks": [{"id": "S", "start": "A", "end": "B", "holes": [{"id": "h"}]}]},
        ]
        for data in bad:
            with self.assertRaises(ValueError, msg=str(data)):
                FrameDesign.from_dict(data)
        with self.assertRaises(ValueError):
            FrameDesign.from_json("{not json")

    def test_sample_file_in_repo_loads(self):
        here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        path = os.path.join(here, "frame_designs", "sample_warren_90x60.json")
        d = FrameDesign.load(path)
        self.assertEqual(d.to_dict(), sample_design().to_dict())


if __name__ == "__main__":
    unittest.main()
