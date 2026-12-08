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
    duplicate_stick,
    limit_move,
    perimeter_points_at_distance,
    matrix_rank,
    perimeter_from_param,
    perimeter_param,
    rigid_stick_drag,
    point_in_convex,
    project_to_perimeter,
    parse_hole_mode,
    sample_design,
    set_stick_length,
    stick_group,
    split_joints,
    split_stick,
)


def codes(design):
    return sorted(i.code for i in design.validate())


def errors(design):
    return sorted(i.code for i in design.validate() if i.level == "error")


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
        a = d.add_point(10, 0)  # 10 from the left, bottom
        b = d.add_point(100, 50, edge="top", origin="right")
        c = d.add_point(90, 0, edge="bottom", origin="right")  # 10 from the right
        d.resize(150, 80)
        self.assertEqual(d.point_xy(a), (10, 0))
        self.assertEqual(d.point_xy(b), (150, 80))
        self.assertEqual(d.point_xy(c), (140, 0))
        self.assertEqual(d.points[c].offset, 10)
        # a point past the new length is clamped to the corner
        d2 = FrameDesign(100, 50)
        p = d2.add_point(90, 0)
        d2.resize(50, 50)
        self.assertEqual(d2.point_xy(p), (50, 0))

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
        d = FrameDesign(80, 60)
        sid, p, q = two_point_stick(d, (0, 0), (0, 50), holes=False)
        h1 = d.add_hole(sid, offset=25)
        h2 = d.add_hole(sid, point=q)
        self.assertEqual(d.hole_xy(sid, d.get_hole(sid, h1)), (0.0, 25.0))
        self.assertAlmostEqual(d.hole_local(sid, d.get_hole(sid, h2))[0], 50)
        # moving the point moves the hole; offsets stay relative to start
        d.set_point_xy(q, 0, 40)
        self.assertEqual(d.hole_xy(sid, d.get_hole(sid, h2)), (0.0, 40.0))
        self.assertEqual(d.hole_xy(sid, d.get_hole(sid, h1)), (0.0, 25.0))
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
            d.set_point_edge(p, "middle", 0)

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
        d3 = FrameDesign(80, 60)
        sid3, _, _ = two_point_stick(d3, (0, 0), (50, 0), holes=False)
        d3.add_hole(sid3, point=d3.add_point(0, 4))    # 4 mm up the left edge, 4 + 1.5 > 5
        self.assertIn("hole_outside", codes(d3))
        d4 = FrameDesign(80, 60)
        sid4, _, _ = two_point_stick(d4, (0, 0), (50, 0), holes=False)
        d4.add_hole(sid4, point=d4.add_point(0, 3))    # wall 0.5 mm, off axis
        self.assertIn("hole_off_axis", codes(d4))

    def test_same_layer_overlap_vs_other_layer(self):
        d = FrameDesign(80, 60)
        a, p, q = two_point_stick(d, (0, 30), (80, 30), layer=1)
        b, r, s = two_point_stick(d, (40, 0), (40, 60), layer=1)
        self.assertIn("collision", codes(d))
        d.sticks[b].layer = 2
        self.assertNotIn("collision", codes(d))
        self.assertNotIn("hole_blocked", codes(d))

    def test_clearance_warning(self):
        d = FrameDesign(80, 60)
        two_point_stick(d, (0, 0), (80, 0), layer=1)
        two_point_stick(d, (0, 10.5), (80, 10.5), layer=1)   # 0.5 mm gap
        self.assertIn("clearance", codes(d))
        self.assertNotIn("collision", codes(d))

    def test_pin_member_counts(self):
        d = FrameDesign(80, 60)
        p = d.add_point(0, 0)
        q = d.add_point(50, 0)
        r = d.add_point(0, 50)
        t = d.add_point(80, 30)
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
        d = FrameDesign(80, 60)
        a, p, q = two_point_stick(d, (0, 30), (80, 30), layer=1, holes=False)
        d.add_hole(a, offset=40)
        b, r, s = two_point_stick(d, (40, 0), (40, 60), layer=2, holes=False)
        self.assertIn("hole_blocked", codes(d))
        # a matching hole in b, linked (not a new interior frame point)
        d.add_hole(b, link=d.sticks[a].holes[0].id)
        self.assertNotIn("hole_blocked", codes(d))
        self.assertEqual(len([pin for pin in d.pins() if len(pin.sticks) == 2]), 1)
        self.assertTrue(all(d.points[pid].edge in ("bottom", "right", "top", "left")
                            for pid in d.points))
        self.assertNotEqual(d.point_xy(p), (40, 30))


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


class EdgePointTests(unittest.TestCase):
    def test_add_point_projects_to_nearest_edge(self):
        d = FrameDesign(90, 60)
        p = d.add_point(20, 5)
        self.assertEqual(d.points[p].edge, "bottom")
        self.assertEqual(d.point_xy(p), (20, 0))
        q = d.add_point(88, 40)          # closer to the right edge
        self.assertEqual(d.points[q].edge, "right")
        self.assertEqual(d.point_xy(q), (90, 40))
        # outside the frame still lands on the perimeter
        r = d.add_point(-4, 25)
        self.assertEqual(d.point_xy(r), (0, 25))
        self.assertEqual(d.points[r].edge, "left")
        # a corner click is stored once
        c = d.add_point(0, 0)
        self.assertEqual(d.point_xy(c), (0, 0))
        e, t, x, y = project_to_perimeter(90, 60, 1, 1)
        self.assertEqual((e, x, y), ("bottom", 1, 0))

    def test_drag_around_a_corner(self):
        d = FrameDesign(90, 60)
        pid = d.add_point(10, 0)
        d.set_point_xy(pid, -2, 15, snap=1)
        self.assertEqual(d.points[pid].edge, "left")
        self.assertEqual(d.point_xy(pid), (0, 15))
        d.set_point_xy(pid, 12, 62, snap=1)
        self.assertEqual(d.points[pid].edge, "top")
        self.assertEqual(d.point_xy(pid), (12, 60))

    def test_off_edge_point_is_an_error(self):
        d = FrameDesign(90, 60)
        pid = d.add_point(10, 0)
        d.points[pid].offset = 200
        self.assertIn("point_off_edge", codes(d))

    def test_legacy_v1_load_projects_interior_points(self):
        data = {
            "schema": SCHEMA_NAME, "version": 1,
            "frame": {"width": 90, "height": 60},
            "points": [
                {"id": "P1", "x": 0, "y": 0, "x_ref": "left", "y_ref": "bottom"},
                {"id": "P2", "x": 0, "y": 0, "x_ref": "right", "y_ref": "bottom"},
                {"id": "P3", "x": 14, "y": 0, "x_ref": "right", "y_ref": "bottom"},
                {"id": "IN", "x": 66, "y": 12, "x_ref": "left", "y_ref": "bottom"},
                {"id": "OUT", "x": 92, "y": 40, "x_ref": "left", "y_ref": "bottom"},
            ],
            "sticks": [{"id": "S", "start": "P1", "end": "P2"}],
        }
        d = FrameDesign.from_dict(data)
        self.assertEqual(d.point_xy("P1"), (0, 0))
        self.assertEqual(d.point_xy("P2"), (90, 0))
        self.assertEqual(d.points["P2"].origin, "right")
        self.assertEqual(d.point_xy("P3"), (76, 0))          # 14 from the right
        self.assertEqual(d.point_xy("IN"), (66, 0))
        self.assertEqual(d.points["IN"].edge, "bottom")
        self.assertEqual(d.point_xy("OUT"), (90, 40))
        self.assertEqual(d.points["OUT"].edge, "right")
        moved = [i for i in d.load_warnings if i.code == "projected_point"]
        self.assertEqual({i.refs[0][1] for i in moved}, {"IN", "OUT"})
        self.assertIn("projected_point", codes(d))
        # saving as v2 and reloading does not warn again
        d2 = FrameDesign.from_dict(d.to_dict())
        self.assertEqual(d2.to_dict()["version"], SCHEMA_VERSION)
        self.assertEqual(d2.load_warnings, [])
        self.assertEqual(d2.point_xy("P3"), (76, 0))


class DragLimitTests(unittest.TestCase):
    """limit_move: same-layer sticks stop flush instead of passing through."""

    def setUp(self):
        self.d = FrameDesign(200, 100)
        d = self.d
        self.p = d.add_point(60, 0)                      # X: vertical at x=60
        self.q = d.add_point(60, 100)
        self.x = d.add_stick(self.p, self.q, 1)
        a = d.add_point(150, 0)                          # Y: vertical at x=150
        b = d.add_point(150, 100)
        self.y = d.add_stick(a, b, 1)

    def collisions(self):
        return [i for i in self.d.validate() if i.code == "collision"]

    def test_perimeter_param_round_trip(self):
        for edge, t in (("bottom", 30), ("right", 20), ("top", 55), ("left", 70)):
            s = perimeter_param(200, 100, edge, t)
            e2, t2 = perimeter_from_param(200, 100, s)
            self.assertEqual(e2, edge)
            self.assertAlmostEqual(t2, t)

    def test_free_move_is_unchanged(self):
        d = self.d
        before = d.to_dict()
        r = limit_move(d, {self.p: ("bottom", 40.0)}, d.overlapping_pairs())
        self.assertFalse(r.blocked)
        self.assertEqual(r.positions, {self.p: ("bottom", 40.0)})
        self.assertEqual(d.to_dict(), before)          # design is not modified

    def test_point_drag_stops_at_contact(self):
        d = self.d
        r = limit_move(d, {self.p: ("bottom", 190.0)}, d.overlapping_pairs())
        self.assertTrue(r.blocked)
        self.assertEqual(r.blockers, [self.y])
        self.assertLess(r.fraction, 1.0)
        d.apply_positions(r.positions)
        edge, t = d.point_state(self.p)
        self.assertEqual(edge, "bottom")
        self.assertGreater(t, 60)
        self.assertLess(t, 150)
        self.assertEqual(self.collisions(), [])
        # flush: 0.3 mm further would collide (precision is 0.05 mm)
        d.apply_positions({self.p: ("bottom", t + 0.3)})
        self.assertEqual(len(self.collisions()), 1)

    def test_stick_drag_stops_at_contact(self):
        d = self.d
        r = limit_move(d, {self.p: ("bottom", 170.0), self.q: ("top", 170.0)},
                       d.overlapping_pairs())
        self.assertTrue(r.blocked)
        d.apply_positions(r.positions)
        # parallel sticks, width 10: they stop 10 mm apart (x = 140)
        self.assertAlmostEqual(d.point_xy(self.p)[0], 140.0, delta=0.06)
        self.assertAlmostEqual(d.point_xy(self.q)[0], 140.0, delta=0.06)
        self.assertEqual(self.collisions(), [])
        # dragging back the other way is free
        r2 = limit_move(d, {self.p: ("bottom", 20.0), self.q: ("top", 20.0)})
        self.assertFalse(r2.blocked)

    def test_big_jump_does_not_tunnel(self):
        d = self.d
        # one huge step from x=60 to x=199 would jump over stick Y
        r = limit_move(d, {self.p: ("bottom", 199.0), self.q: ("top", 199.0)})
        self.assertTrue(r.blocked)
        d.apply_positions(r.positions)
        self.assertLess(d.point_xy(self.p)[0], 150)

    def test_other_layer_passes_freely(self):
        d = self.d
        d.sticks[self.y].layer = 2
        r = limit_move(d, {self.p: ("bottom", 190.0), self.q: ("top", 190.0)},
                       d.overlapping_pairs())
        self.assertFalse(r.blocked)
        self.assertEqual(r.fraction, 1.0)
        self.assertEqual(r.positions[self.p], ("bottom", 190.0))

    def test_clearance_is_only_a_warning(self):
        d = self.d
        # stop 10.5 mm from Y (0.5 mm clearance) is allowed and only warns
        r = limit_move(d, {self.p: ("bottom", 139.5), self.q: ("top", 139.5)})
        self.assertFalse(r.blocked)
        d.apply_positions(r.positions)
        self.assertIn("clearance", codes(d))
        self.assertNotIn("collision", codes(d))

    def test_pre_existing_overlap_is_not_frozen(self):
        d = sample_design()                     # S4 (Right) and S7 (Brace) overlap on L2
        self.assertEqual(d.overlapping_pairs(), frozenset({("S4", "S7")}))
        s7 = d.sticks["S7"]
        t0 = d.point_state(s7.start)
        # slide the brace's top end along the top edge, across the overlap
        r = limit_move(d, {s7.start: ("top", 62.0), s7.end: ("right", 30.0)},
                       d.overlapping_pairs())
        self.assertFalse(r.blocked)
        d.apply_positions(r.positions)
        self.assertNotEqual(d.point_state(s7.start), t0)
        # Not ignoring the pair would have blocked at the very start
        d2 = sample_design()
        s7b = d2.sticks["S7"]
        r2 = limit_move(d2, {s7b.start: ("top", 62.0), s7b.end: ("right", 30.0)})
        self.assertTrue(r2.blocked)

    def test_shared_end_point_same_layer_moves(self):
        d = FrameDesign(200, 100)
        a = d.add_point(0, 0)
        b = d.add_point(100, 0)
        c = d.add_point(200, 100)
        d.add_stick(a, b, 1)
        d.add_stick(a, c, 1)       # share point a, same layer: overlap at start
        self.assertEqual(len(d.overlapping_pairs()), 1)
        r = limit_move(d, {a: ("left", 40.0)}, d.overlapping_pairs())
        self.assertFalse(r.blocked)

    def test_path_turns_corners_and_still_blocks(self):
        d = FrameDesign(100, 100)
        m = d.add_point(50, 0)
        n = d.add_point(0, 50)
        d.add_stick(m, n, 1)                       # diagonal
        # free: m slides along the bottom, round the corner and up the right edge
        r = limit_move(d, {m: ("right", 40.0)}, d.overlapping_pairs())
        self.assertFalse(r.blocked)
        self.assertEqual(r.positions[m], ("right", 40.0))
        # a stick in the top-right corner stops it on the right edge
        d.add_stick(d.add_point(100, 70), d.add_point(70, 100), 1)
        r = limit_move(d, {m: ("right", 90.0)}, d.overlapping_pairs())
        self.assertTrue(r.blocked)
        d.apply_positions(r.positions)
        edge, t = d.point_state(m)
        self.assertEqual(edge, "right")                       # turned the corner first
        self.assertTrue(40 < t < 70)
        self.assertEqual([i for i in d.validate() if i.code == "collision"], [])


class HoleLinkTests(unittest.TestCase):
    def test_link_follows_and_survives_delete(self):
        d = FrameDesign(80, 60)
        a, _, _ = two_point_stick(d, (0, 30), (80, 30), layer=1, holes=False)
        b, _, _ = two_point_stick(d, (40, 0), (40, 60), layer=2, holes=False)
        h1 = d.add_hole(a, offset=40)
        h2 = d.add_hole(b, link=h1)
        self.assertEqual(d.hole_xy(b, d.get_hole(b, h2)), (40.0, 30.0))
        pins = [p for p in d.pins() if len(p.sticks) == 2]
        self.assertEqual(len(pins), 1)
        # no interior frame point was created
        self.assertTrue(all(abs(d.point_xy(p)[0]) < 1e-9 or abs(d.point_xy(p)[0] - 80) < 1e-9
                            or abs(d.point_xy(p)[1]) < 1e-9 or abs(d.point_xy(p)[1] - 60) < 1e-9
                            for p in d.points))
        d.remove_hole(a, h1)
        # h2 is now the root (offset on b) at the same place
        h = d.get_hole(b, h2)
        self.assertIsNone(h.link)
        self.assertAlmostEqual(h.offset, 30)
        self.assertEqual(d.hole_xy(b, h), (40.0, 30.0))

    def test_cycle_and_missing_link(self):
        d = FrameDesign(80, 60)
        a, _, _ = two_point_stick(d, (0, 30), (80, 30), holes=False)
        h1 = d.add_hole(a, offset=20)
        with self.assertRaises(ValueError):
            d.add_hole(a, link="Hmissing")
        b, _, _ = two_point_stick(d, (40, 0), (40, 60), layer=2, holes=False)
        h2 = d.add_hole(b, link=h1)
        d.get_hole(a, h1).link = h2
        d.get_hole(a, h1).offset = None
        self.assertIn("hole_link", codes(d))



def edge_stick(d, a, b, layer=1, holes=False):
    """Stick between two edge points given as (edge, distance-from-edge-start)."""
    ids = []
    for edge, t in (a, b):
        pid = d.add_point(0, 0, edge=edge)
        d._assign_point(pid, edge, t, keep_origin=False)
        ids.append(pid)
    sid = d.add_stick(ids[0], ids[1], layer)
    if holes:
        d.add_hole(sid, point=ids[0])
        d.add_hole(sid, point=ids[1])
    return sid, ids[0], ids[1]


class LengthTests(unittest.TestCase):
    def test_points_at_distance_on_perimeter(self):
        pts = perimeter_points_at_distance(200, 100, (50, 0), 40)
        self.assertEqual(sorted(round(xy[0]) for _e, _t, xy in pts), [10, 90])
        corner = perimeter_points_at_distance(100, 100, (0, 0), 100)
        xy = sorted(c[2] for c in corner)
        self.assertEqual(xy, [(0.0, 100.0), (100.0, 0.0)])     # corners (0,100)/(100,0) once each
        self.assertEqual(perimeter_points_at_distance(100, 100, (50, 50), 500), [])

    def test_same_edge_keep_start(self):
        d = FrameDesign(200, 100)
        sid, a, b = edge_stick(d, ("bottom", 20), ("bottom", 120))
        self.assertAlmostEqual(d.stick_length(sid), 112)
        res = set_stick_length(d, sid, 62)
        self.assertAlmostEqual(d.stick_length(sid), 62)
        self.assertEqual(d.point_xy(a), (20, 0))               # start stays
        self.assertAlmostEqual(d.point_xy(b)[0], 70)
        self.assertEqual((res.point, res.new_point), (b, False))

    def test_keep_end(self):
        d = FrameDesign(200, 100)
        sid, a, b = edge_stick(d, ("bottom", 20), ("bottom", 120))
        d.add_hole(sid, offset=30)
        set_stick_length(d, sid, 62, keep="end")
        self.assertEqual(d.point_xy(b), (120, 0))
        self.assertAlmostEqual(d.point_xy(a)[0], 70)
        # offset hole keeps its distance from the fixed end (axis was 100 -> 50)
        self.assertAlmostEqual(d.sticks[sid].holes[0].offset, -20)
        self.assertIn("hole_outside", codes(d))                # flagged as usual

    def test_goes_round_a_corner_to_nearest_solution(self):
        d = FrameDesign(200, 100)
        sid, a, b = edge_stick(d, ("bottom", 50), ("right", 60))
        set_stick_length(d, sid, 152)                          # axis 140
        self.assertEqual(d.points[b].edge, "bottom")           # 70 mm round the corner, not the top
        self.assertAlmostEqual(d.point_xy(b)[0], 190)
        self.assertAlmostEqual(d.stick_length(sid), 152)

    def test_errors_leave_design_untouched(self):
        d = FrameDesign(200, 100)
        sid, a, b = edge_stick(d, ("bottom", 20), ("bottom", 120))
        before = d.to_dict()
        for bad, text in ((500, "No place"), (12, "more than"), (5, "more than"),
                          (float("nan"), "finite"), ("abc", "number")):
            with self.assertRaises(ValueError) as cm:
                set_stick_length(d, sid, bad)
            self.assertIn(text, str(cm.exception))
            self.assertEqual(d.to_dict(), before)
        self.assertEqual(set_stick_length(d, sid, 112.0).changed, False)
        self.assertEqual(d.to_dict(), before)

    def test_new_same_layer_collision_rejected(self):
        d = FrameDesign(200, 100)
        sid, a, b = edge_stick(d, ("bottom", 20), ("bottom", 60))
        other, _, _ = edge_stick(d, ("bottom", 100), ("top", 100), layer=1)
        before = d.to_dict()
        with self.assertRaises(ValueError) as cm:
            set_stick_length(d, sid, 150)                      # runs into the other stick
        self.assertIn(other, str(cm.exception))
        self.assertEqual(d.to_dict(), before)
        d.sticks[other].layer = 2                              # other layer: fine
        set_stick_length(d, sid, 150)
        self.assertAlmostEqual(d.stick_length(sid), 150)

    def test_pre_existing_overlap_does_not_block(self):
        d = sample_design()
        s7 = d.sticks["S7"]                                    # overlaps S4 on layer 2 already
        self.assertTrue(d.overlapping_pairs())
        L = d.stick_length("S7")
        try:
            set_stick_length(d, "S7", L - 3)
        except ValueError as e:
            self.assertNotIn("overlap", str(e))
        else:
            self.assertAlmostEqual(d.stick_length("S7"), L - 3)

    def test_shared_end_point_gets_its_own_new_point(self):
        d = FrameDesign(200, 100)
        sid, a, b = edge_stick(d, ("bottom", 20), ("bottom", 120), holes=True)
        other = d.add_stick(d.add_point(190, 0), b, 2)         # shares point b
        d.add_hole(other, point=b)
        n_points = len(d.points)
        res = set_stick_length(d, sid, 62)
        self.assertTrue(res.new_point)
        self.assertEqual(len(d.points), n_points + 1)
        self.assertEqual(d.point_xy(b), (120, 0))              # others not dragged along
        self.assertEqual(d.sticks[sid].end, res.point)
        self.assertEqual(d.sticks[other].end, b)
        self.assertEqual([h.point for h in d.sticks[sid].holes], [a, res.point])
        self.assertAlmostEqual(d.stick_length(sid), 62)

    def test_point_tied_holes_follow(self):
        d = FrameDesign(200, 100)
        sid, a, b = edge_stick(d, ("bottom", 20), ("bottom", 120), holes=True)
        set_stick_length(d, sid, 82)
        self.assertEqual(errors(d), [])
        self.assertAlmostEqual(d.hole_xy(sid, d.sticks[sid].holes[1])[0], 90)


class DuplicateTests(unittest.TestCase):
    def test_shifted_copy_with_new_points(self):
        d = FrameDesign(200, 100)
        d = FrameDesign(200, 80)
        sid, a, b = edge_stick(d, ("bottom", 20), ("top", 20), holes=True)
        n = len(d.points)
        step = d.sticks[sid].width + 1
        res = duplicate_stick(d, sid)
        new = d.sticks[res.sid]
        self.assertFalse(res.layer_changed)
        self.assertEqual(len(d.points), n + 2)                 # always NEW points
        self.assertNotIn(new.start, (a, b))
        self.assertNotIn(new.end, (a, b))
        self.assertAlmostEqual(abs(res.shift), step)
        self.assertEqual(new.layer, d.sticks[sid].layer)
        dx = d.point_xy(new.start)[0] - d.point_xy(a)[0]
        self.assertAlmostEqual(abs(dx), step)
        self.assertEqual([h.point for h in new.holes], [new.start, new.end])
        self.assertEqual(errors(d), [])

    def test_copy_holes_offset_and_link_become_offset(self):
        d = FrameDesign(200, 100)
        sid, a, b = edge_stick(d, ("bottom", 100), ("top", 100))
        h_off = d.add_hole(sid, offset=30)
        other = d.sticks[d.add_stick(d.add_point(0, 50, edge="left"), d.add_point(200, 50, edge="right"), 2)]
        d.add_hole(other.id, offset=100)
        hl = d.add_hole(sid, link=other.holes[0].id)
        res = duplicate_stick(d, sid)
        new = d.sticks[res.sid]
        self.assertEqual(len(new.holes), 2)
        self.assertTrue(all(h.point is None and h.link is None for h in new.holes))
        self.assertAlmostEqual(sorted(h.offset for h in new.holes)[0], 30)
        self.assertEqual(len(d.sticks[sid].holes), 2)          # source untouched
        self.assertNotIn("duplicate_hole", codes(d))

    def test_label_and_properties_copied(self):
        d = FrameDesign(200, 100)
        sid, a, b = edge_stick(d, ("bottom", 100), ("top", 100), layer=2)
        d.sticks[sid].label = "Post"
        d.sticks[sid].width = 8
        res = duplicate_stick(d, sid)
        new = d.sticks[res.sid]
        self.assertEqual((new.layer, new.width, new.cap_radius), (2, 8, d.sticks[sid].cap_radius))
        self.assertEqual(new.label, "Post copy")

    def test_avoids_same_layer_neighbour_and_goes_other_direction(self):
        d = FrameDesign(200, 100)
        sid, a, b = edge_stick(d, ("bottom", 100), ("top", 100))
        edge_stick(d, ("bottom", 111), ("top", 111))           # occupies the +1 step
        res = duplicate_stick(d, sid)
        self.assertFalse(res.layer_changed)
        self.assertAlmostEqual(res.shift, -11.0)
        res2 = duplicate_stick(d, sid)                         # now -11 taken: next free spot is -22 or +22
        self.assertAlmostEqual(abs(res2.shift), 22.0)

    def test_falls_back_to_next_layer_then_fails(self):
        d = FrameDesign(20, 100)                               # too narrow for any shift
        sid, a, b = edge_stick(d, ("bottom", 10), ("top", 10))
        res = duplicate_stick(d, sid)
        self.assertTrue(res.layer_changed)
        self.assertEqual(d.sticks[res.sid].layer, 2)
        self.assertEqual(d.point_xy(d.sticks[res.sid].start), (10, 0))
        res = duplicate_stick(d, sid)                          # layer 2 taken -> 3
        self.assertEqual(d.sticks[res.sid].layer, 3)
        before = d.to_dict()
        with self.assertRaises(ValueError):
            duplicate_stick(d, sid)
        self.assertEqual(d.to_dict(), before)

    def test_diagonal_stays_inside_frame(self):
        d = sample_design()
        done = 0
        for sid in list(d.sticks):
            dd = copy_design(d)
            try:
                res = duplicate_stick(dd, sid)
            except ValueError:
                continue                                       # nothing free: allowed
            done += 1
            for pid in (dd.sticks[res.sid].start, dd.sticks[res.sid].end):
                x, y = dd.point_xy(pid)
                self.assertTrue(-1e-6 <= x <= dd.width + 1e-6 and -1e-6 <= y <= dd.height + 1e-6)
            self.assertEqual(dd.points[dd.sticks[res.sid].start].edge in ("bottom", "right", "top", "left"), True)
            self.assertEqual(len([c for c in codes(dd) if c == "collision"]),
                             len([c for c in codes(d) if c == "collision"]))
        self.assertGreater(done, 0)

    def test_copy_never_longer_than_a_stick_can_be(self):
        d = FrameDesign(120, 100)
        sid, a, b = edge_stick(d, ("bottom", 60), ("left", 60))        # axis ~85, adjacent edges
        res = duplicate_stick(d, sid)
        self.assertLessEqual(d.axis(res.sid)[3], d.max_span(res.sid) + 1e-6)
        self.assertEqual([c for c in errors(d) if c == "too_long"], [])

    def test_unknown_stick(self):
        with self.assertRaises(ValueError):
            duplicate_stick(FrameDesign(100, 100), "S9")


def copy_design(d):
    return FrameDesign.from_dict(d.to_dict())


def long_stick(d, length, layer=1, x0=10.0, holes=True):
    """Bottom-edge stick of total length ``length`` starting at x0 (outer end)."""
    a = d.add_point(x0 + 6, 0)
    b = d.add_point(x0 + length - 6, 0)
    sid = d.add_stick(a, b, layer)
    if holes:
        d.add_hole(sid, point=a)
        d.add_hole(sid, point=b)
    return sid, a, b


def ranges(d, ids):
    return [tuple(round(v, 6) for v in d.piece_range(i)[:2]) for i in ids]


class SplitTests(unittest.TestCase):
    def test_200_into_two_pieces_and_splice_on_l2(self):
        d = FrameDesign(240, 60)
        sid, a, b = long_stick(d, 200)
        res = split_stick(d, sid)
        self.assertEqual(res.joints, [100.0])
        self.assertEqual(res.pieces[0], sid)                    # first piece keeps the id
        self.assertEqual(ranges(d, res.pieces), [(0, 100), (100, 200)])
        self.assertEqual(ranges(d, res.splices), [(80, 120)])
        sp = d.sticks[res.splices[0]]
        self.assertEqual(sp.layer, 2)
        self.assertEqual(sp.ends, ["round", "round"])
        p1, p2 = (d.sticks[i] for i in res.pieces)
        self.assertEqual((p1.ends, p2.ends), (["round", "flat"], ["flat", "round"]))
        self.assertEqual([p1.layer, p2.layer], [1, 1])
        self.assertEqual([round(d.stick_length(i), 6) for i in res.pieces + res.splices], [100, 100, 40])
        self.assertEqual((p1.label, p2.label, sp.label), ("S1 #1", "S1 #2", "S1 splice 1"))
        # no new frame points; every piece uses the line's two points
        self.assertEqual(len(d.points), 2)
        self.assertTrue(all((d.sticks[i].start, d.sticks[i].end) == (a, b) for i in d.sticks))
        # splice holes at 86 and 114 (cap centres), pinned to the pieces
        pins = [p for p in d.pins() if len(p.sticks) == 2]
        self.assertEqual(sorted(round(p.pos[0] - 10, 6) for p in pins), [86, 114])
        self.assertEqual(errors(d), [])
        self.assertNotIn("clearance", codes(d))                 # butted pieces touch: fine
        self.assertEqual(res.warnings, [])

    def test_250_and_350(self):
        d = FrameDesign(400, 60)
        sid, _, _ = long_stick(d, 250)
        res = split_stick(d, sid)
        self.assertEqual(ranges(d, res.pieces), [(0, 100), (100, 200), (200, 250)])
        self.assertEqual(ranges(d, res.splices), [(80, 120), (180, 220)])
        d = FrameDesign(400, 60)
        sid, _, _ = long_stick(d, 350)
        res = split_stick(d, sid)
        self.assertEqual(res.joints, [100, 200, 300])
        self.assertEqual([round(d.stick_length(i), 6) for i in res.pieces], [100, 100, 100, 50])
        self.assertEqual(len(res.splices), 3)
        self.assertTrue(all(d.sticks[i].layer == 2 for i in res.splices))
        self.assertEqual(errors(d), [])

    def test_short_remainder_moves_last_joint(self):
        joints, notes = split_joints(205, 100, 20)
        self.assertEqual(joints, [100, 185])
        self.assertTrue(notes)
        self.assertEqual(split_joints(200, 100, 20), ([100], []))
        with self.assertRaises(ValueError):
            split_joints(110, 100, 60)
        d = FrameDesign(240, 60)
        sid, _, _ = long_stick(d, 205)
        res = split_stick(d, sid)
        self.assertEqual([round(d.stick_length(i), 6) for i in res.pieces], [100, 85, 20])
        self.assertTrue(any("last joint" in w for w in res.warnings))
        self.assertEqual(errors(d), [])

    def test_layer_choice(self):
        d = FrameDesign(240, 60)
        sid, _, _ = long_stick(d, 200, layer=3)
        res = split_stick(d, sid)
        self.assertEqual(d.sticks[res.splices[0]].layer, 2)
        d = FrameDesign(240, 60)
        sid, _, _ = long_stick(d, 200, layer=2)
        self.assertEqual(d.sticks[split_stick(d, sid).splices[0]].layer, 3)
        d = FrameDesign(240, 60)
        sid, _, _ = long_stick(d, 200, layer=2)
        d.add_stick(d.add_point(110, 0), d.add_point(110, 60, edge="top"), 3, label="Post")
        res = split_stick(d, sid)                               # L3 busy at the joint -> L1
        self.assertEqual(d.sticks[res.splices[0]].layer, 1)
        self.assertEqual(res.warnings, [])

    def test_blocked_splice_is_made_with_warning(self):
        d = FrameDesign(240, 60)
        sid, _, _ = long_stick(d, 200)
        post = d.add_stick(d.add_point(110, 0), d.add_point(110, 60, edge="top"), 2, label="Post")
        res = split_stick(d, sid)
        self.assertEqual(d.sticks[res.splices[0]].layer, 2)
        self.assertTrue(any(post in w for w in res.warnings))
        self.assertIn("collision", codes(d))

    def test_two_holes_per_side_make_a_stiff_joint(self):
        def joint_rank(per_side):
            d = FrameDesign(240, 60)
            sid, _, _ = long_stick(d, 200, holes=False)
            res = split_stick(d, sid, holes_per_side=per_side)
            return d, res, d.rigidity()
        d, res, (rank, need) = joint_rank(1)
        self.assertLess(rank, need)                             # 1 per side: hinge
        d, res, (rank, need) = joint_rank(2)
        self.assertEqual(rank, need)
        self.assertEqual(len(d.sticks[res.splices[0]].holes), 4)
        self.assertEqual(errors(d), [])
        with self.assertRaises(ValueError):
            split_stick(FrameDesign(240, 60), "S1", holes_per_side=3)

    def test_holes_redistributed_and_joint_hole_flagged(self):
        d = FrameDesign(240, 60)
        sid, a, b = long_stick(d, 200)
        h_mid = d.add_hole(sid, offset=144)                     # s = 150 -> piece 2
        h_joint = d.add_hole(sid, offset=94)                    # s = 100 -> on the joint
        res = split_stick(d, sid)
        p1, p2 = (d.sticks[i] for i in res.pieces)
        self.assertIn(h_mid, [h.id for h in p2.holes])
        self.assertAlmostEqual(d.hole_xy(p2.id, d.get_hole(p2.id, h_mid))[0], 160)  # same place
        self.assertTrue(any(h_joint in w for w in res.warnings))
        self.assertIn("hole_outside", codes(d))
        self.assertIn(a, [h.point for h in p1.holes])
        self.assertIn(b, [h.point for h in p2.holes])

    def test_refusals_leave_design_untouched(self):
        d = FrameDesign(240, 60)
        sid, _, _ = long_stick(d, 90)
        before = d.to_dict()
        for kw in ({}, {"max_length": 0}, {"max_length": "x"}, {"splice_length": 300},
                   {"max_length": 50, "splice_length": 10}):
            with self.assertRaises(ValueError):
                split_stick(d, sid, **kw)
            self.assertEqual(d.to_dict(), before)
        d = FrameDesign(240, 60)
        sid, _, _ = long_stick(d, 200)
        res = split_stick(d, sid)
        with self.assertRaises(ValueError):
            split_stick(d, res.pieces[1])                       # already a piece
        with self.assertRaises(ValueError):
            set_stick_length(d, res.pieces[1], 50)

    def test_flat_ends_geometry_and_touching(self):
        d = FrameDesign(240, 60)
        sid, a, b = long_stick(d, 200, holes=False)
        d.sticks[sid].ends = ["flat", "flat"]
        self.assertAlmostEqual(d.stick_length(sid), 188)        # flat adds nothing
        xs = [x for x, _ in d.stick_polygon(sid)]
        self.assertAlmostEqual(min(xs), 16)
        self.assertAlmostEqual(max(xs), 204)
        self.assertEqual(len(d.stick_polygon(sid)), 4)          # a rectangle
        d = FrameDesign(240, 60)
        sid, _, _ = long_stick(d, 200, holes=False)
        res = split_stick(d, sid)
        p1, p2 = res.pieces
        self.assertTrue(d.butted(p1, p2))
        self.assertEqual(d.overlapping_pairs(), frozenset())
        # a piece pushed into its neighbour does collide
        d.sticks[p2].span[0] = 95
        self.assertIn("collision", codes(d))

    def test_group_moves_with_end_point(self):
        d = FrameDesign(240, 60)
        sid, a, b = long_stick(d, 200)
        res = split_stick(d, sid)
        d.set_point_xy(b, 224, 0)                               # line 20 mm longer
        self.assertAlmostEqual(d.stick_length(res.pieces[0]), 100)
        self.assertAlmostEqual(d.stick_length(res.pieces[1]), 120)   # last piece runs to the end
        self.assertEqual(ranges(d, res.splices), [(80, 120)])

    def test_json_round_trip_and_v2_defaults(self):
        d = FrameDesign(240, 60)
        sid, _, _ = long_stick(d, 200)
        split_stick(d, sid, holes_per_side=2)
        data = json.loads(d.to_json())
        self.assertEqual(data["version"], 3)
        d2 = FrameDesign.from_dict(data)
        self.assertEqual(d2.to_dict(), d.to_dict())
        self.assertEqual(d2.sticks["S2"].ends, ["flat", "round"])
        self.assertEqual(d2.sticks["S2"].span, [100.0, None])
        old = FrameDesign(240, 60)
        long_stick(old, 90)
        v2 = old.to_dict()
        v2["version"] = 2
        for st in v2["sticks"]:
            st.pop("ends")
        d3 = FrameDesign.from_dict(v2)
        self.assertEqual(d3.sticks["S1"].ends, ["round", "round"])
        self.assertIsNone(d3.sticks["S1"].span)
        bad = d.to_dict()
        bad["sticks"][0]["ends"] = ["square", "round"]
        with self.assertRaises(ValueError):
            FrameDesign.from_dict(bad)

    def test_parts_export_flat_ends(self):
        d = FrameDesign(240, 60)
        sid, _, _ = long_stick(d, 200)
        res = split_stick(d, sid)
        parts = {p.label: p for p in d.to_parts()}
        p1, p2, sp = parts["S1 #1"], parts["S1 #2"], parts["S1 splice 1"]
        self.assertEqual((p1.is_cut_down, p1.is_cut_up), (True, False))
        self.assertEqual((p2.is_cut_down, p2.is_cut_up), (False, True))
        self.assertEqual((sp.is_cut_down, sp.is_cut_up), (True, True))
        self.assertAlmostEqual(p1.length, 100)
        self.assertEqual(p1.hole_centers, [6.0, 86.0])
        self.assertEqual(p2.hole_centers, [14.0, 94.0])
        self.assertEqual(sp.hole_centers, [6.0, 34.0])

    def test_duplicate_a_piece(self):
        d = FrameDesign(240, 60)
        a = d.add_point(10, 0)
        b = d.add_point(210, 60, edge="top")
        sid = d.add_stick(a, b, 1)
        res = split_stick(d, sid)
        dup = duplicate_stick(d, res.pieces[1])
        self.assertEqual(d.sticks[dup.sid].ends, d.sticks[res.pieces[1]].ends)
        self.assertAlmostEqual(d.stick_length(dup.sid), d.stick_length(res.pieces[1]), delta=0.5)


class SpliceHoleModeTests(unittest.TestCase):
    def split(self, mode, gap=10.0, length=200):
        d = FrameDesign(260, 60)
        sid, _, _ = long_stick(d, length, holes=False)
        res = split_stick(d, sid, holes_per_side=mode, hole_gap=gap)
        sp = res.splices[0]
        xs = sorted(round(d.hole_xy(sp, h)[0] - 10, 3) for h in d.sticks[sp].holes)
        return d, res, xs

    def test_modes_default_positions(self):
        want = {"1-1": [86, 114], "1-2": [86, 104, 114], "2-1": [86, 96, 114],
                "2-2": [86, 96, 104, 114]}
        for mode, xs in want.items():
            d, res, got = self.split(mode)
            self.assertEqual(got, xs, mode)
            self.assertEqual(res.warnings, [], mode)
            self.assertEqual(errors(d), [], mode)
            sp = d.sticks[res.splices[0]]
            self.assertEqual(sp.splice_holes, mode)
            # every splice hole is pinned to the piece under it
            pins = [p for p in d.pins() if sp.id in p.sticks]
            self.assertEqual(len(pins), len(xs), mode)
            self.assertTrue(all(len(p.sticks) == 2 for p in pins), mode)

    def test_gap_change(self):
        self.assertEqual(self.split("2-2", 6)[2], [86, 92, 108, 114])
        self.assertEqual(self.split("1-2", 4)[2], [86, 110, 114])

    def test_margin_warnings_and_refusal(self):
        d, res, xs = self.split("2-2", 12)
        self.assertEqual(xs, [86, 98, 102, 114])
        self.assertTrue(any("butt face" in w and "left and right" in w for w in res.warnings))
        d, res, xs = self.split("1-2", 12)
        self.assertTrue(any("(right side)" in w for w in res.warnings))
        d, res, xs = self.split("2-2", 13)
        self.assertTrue(any("crosses the butt face" in w for w in res.warnings))
        before = None
        d = FrameDesign(260, 60)
        sid, _, _ = long_stick(d, 200, holes=False)
        before = d.to_dict()
        for mode, gap in (("2-2", 15), ("2-2", 0), ("3-1", 10), ("x", 10)):
            with self.assertRaises(ValueError):
                split_stick(d, sid, holes_per_side=mode, hole_gap=gap)
            self.assertEqual(d.to_dict(), before)
        self.assertEqual(parse_hole_mode(2), (2, 2))

    def test_rigidity_per_side(self):
        ranks = {m: self.split(m)[0].rigidity() for m in ("1-1", "1-2", "2-1", "2-2")}
        self.assertLess(ranks["1-1"][0], ranks["1-1"][1])         # hinges on both sides
        self.assertEqual(ranks["1-2"], ranks["2-1"])
        self.assertLess(ranks["1-2"][0], ranks["1-2"][1])         # hinge on the 1-hole side
        self.assertEqual(ranks["2-2"][0], ranks["2-2"][1])        # stiff

    def test_json_round_trip_mode(self):
        d, res, _ = self.split("2-1", 8)
        data = json.loads(d.to_json())
        sp = [x for x in data["sticks"] if x["id"] == res.splices[0]][0]
        self.assertEqual((sp["splice_holes"], sp["splice_gap"]), ("2-1", 8.0))
        self.assertFalse(any("splice_holes" in x for x in data["sticks"] if x["id"] != res.splices[0]))
        self.assertEqual(FrameDesign.from_dict(data).to_dict(), d.to_dict())
        dup = duplicate_stick(d, res.splices[0])
        self.assertEqual(d.sticks[dup.sid].splice_holes, "2-1")


class RigidDragTests(unittest.TestCase):
    def drag(self, d, sid, delta, orig=None):
        st = d.sticks[sid]
        orig = orig or {p: d.point_state(p) for p in (st.start, st.end)}
        res = rigid_stick_drag(d, sid, orig, delta)
        d.apply_positions(res.positions)
        return res

    def test_horizontal_stick_stops_at_corner_with_length_unchanged(self):
        d = FrameDesign(160, 60)
        a = d.add_point(20, 0)
        b = d.add_point(100, 0)
        sid = d.add_stick(a, b, 1)
        L = d.stick_length(sid)
        orig = {p: d.point_state(p) for p in (a, b)}
        res = self.drag(d, sid, (50, 0), orig)
        self.assertFalse(res.length_limited)
        self.assertEqual((d.point_xy(a), d.point_xy(b)), ((70, 0), (150, 0)))
        res = self.drag(d, sid, (90, 0), orig)           # right end would pass the corner
        self.assertTrue(res.length_limited)
        self.assertEqual(d.point_xy(b), (160, 0))        # stops right at the corner
        self.assertEqual(d.point_xy(a), (80, 0))
        self.assertAlmostEqual(d.stick_length(sid), L, places=6)
        res = self.drag(d, sid, (30, 0), orig)           # back again: free
        self.assertFalse(res.length_limited)
        self.assertEqual(d.point_xy(a), (50, 0))

    def test_diagonal_between_adjacent_edges_keeps_length(self):
        d = FrameDesign(200, 80)
        a = d.add_point(0, 30, edge="left")
        b = d.add_point(150, 80, edge="top")
        sid = d.add_stick(a, b, 1)
        L = d.stick_length(sid)
        orig = {p: d.point_state(p) for p in (a, b)}
        for delta in ((10, 0), (40, 0), (0, 15), (0, -20), (-15, 5), (25, -10)):
            res = self.drag(d, sid, delta, orig)
            self.assertAlmostEqual(d.stick_length(sid), L, places=5, msg=str(delta))
            self.assertEqual({d.points[a].edge, d.points[b].edge}, {"left", "top"})
        # dragging down: the left end reaches the bottom-left corner -> stop there
        res = self.drag(d, sid, (0, -60), orig)
        self.assertTrue(res.length_limited)
        self.assertAlmostEqual(d.point_xy(a)[1], 0.0, places=6)
        self.assertAlmostEqual(d.stick_length(sid), L, places=5)

    def test_opposite_edges_vertical_drag_stops_at_corner(self):
        d = FrameDesign(200, 80)
        a = d.add_point(0, 10, edge="left")
        b = d.add_point(200, 30, edge="right")
        sid = d.add_stick(a, b, 1)
        L = d.stick_length(sid)
        res = self.drag(d, sid, (0, 70))
        self.assertTrue(res.length_limited)
        self.assertAlmostEqual(d.point_xy(b)[1], 80.0, places=6)
        self.assertAlmostEqual(d.point_xy(a)[1], 60.0, places=6)
        self.assertAlmostEqual(d.stick_length(sid), L, places=6)

    def test_split_group_keeps_all_lengths(self):
        d = FrameDesign(260, 60)
        a = d.add_point(16, 0)
        b = d.add_point(214, 0)
        sid = d.add_stick(a, b, 1)
        split_stick(d, sid)
        before = {k: d.stick_length(k) for k in d.sticks}
        res = self.drag(d, "S2", (80, 0))
        self.assertTrue(res.length_limited)
        self.assertEqual(d.point_xy(b), (260, 0))
        for k, L in before.items():
            self.assertAlmostEqual(d.stick_length(k), L, places=6, msg=k)
        self.assertEqual(sorted(stick_group(d, "S3")), sorted(d.sticks))

    def test_same_layer_collision_still_stops_flush(self):
        d = FrameDesign(200, 80)
        a = d.add_point(30, 0)
        b = d.add_point(50, 80, edge="top")
        sid = d.add_stick(a, b, 2)
        d.add_stick(d.add_point(110, 0), d.add_point(125, 80, edge="top"), 2)
        L = d.stick_length(sid)
        res = self.drag(d, sid, (120, 0))
        self.assertTrue(res.blocked)
        self.assertIn("S2", res.blockers)
        self.assertAlmostEqual(d.stick_length(sid), L, places=6)
        self.assertNotIn("collision", [i.code for i in d.validate()])
        # other layer passes
        d2 = FrameDesign(200, 80)
        a = d2.add_point(30, 0)
        b = d2.add_point(50, 80, edge="top")
        sid = d2.add_stick(a, b, 2)
        d2.add_stick(d2.add_point(110, 0), d2.add_point(125, 80, edge="top"), 3)
        res = self.drag(d2, sid, (120, 0))
        self.assertFalse(res.blocked)

    def test_design_unchanged_by_query(self):
        d = FrameDesign(160, 60)
        a = d.add_point(20, 0)
        b = d.add_point(100, 0)
        sid = d.add_stick(a, b, 1)
        before = d.to_dict()
        rigid_stick_drag(d, sid, {p: d.point_state(p) for p in (a, b)}, (90, 0))
        self.assertEqual(d.to_dict(), before)


if __name__ == "__main__":
    unittest.main()
