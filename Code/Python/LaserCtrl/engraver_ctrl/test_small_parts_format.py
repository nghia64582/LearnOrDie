"""Tests for the Small parts label/qty text format (used by the Truss
tab's "Send to Small parts").

Run from LaserCtrl root:
  python -m unittest engraver_ctrl.test_small_parts_format
"""

from __future__ import annotations

import unittest

from engraver_ctrl.cut_plan_builder import (
    Part,
    build_cut_plan,
    expand_parts,
    format_parts_text,
    parse_parts_text,
    parse_qty_field,
    validate_holes,
)


class SmallPartsLabelQtyFormatTests(unittest.TestCase):
    def test_old_lines_still_parse(self):
        parts = parse_parts_text("50, 1, 0, 10, 30\n70, 0, 1\n")
        self.assertEqual([p.label for p in parts], ["", ""])
        self.assertEqual([p.qty for p in parts], [1, 1])
        self.assertEqual(format_parts_text(parts), "50, 1, 0, 10, 30\n70, 0, 1")

    def test_label_and_qty(self):
        parts = parse_parts_text("D1-D4: 92, 1, 1, 6, 86, x4\nV1: 72, 1, 1, 6, 66 x2\n")
        self.assertEqual(parts[0].label, "D1-D4")
        self.assertEqual(parts[0].qty, 4)
        self.assertEqual(parts[0].hole_centers, [6.0, 86.0])
        self.assertEqual(parts[1].qty, 2)
        self.assertEqual(parts[1].hole_centers, [6.0, 66.0])
        text = format_parts_text(parts)
        self.assertIn("D1-D4: 92, 1, 1, 6, 86, x4", text)
        again = parse_parts_text(text)
        self.assertEqual([(p.label, p.qty, p.hole_centers) for p in again],
                         [(p.label, p.qty, p.hole_centers) for p in parts])

    def test_qty_without_holes_and_star(self):
        parts = parse_parts_text("40, 0, 0, x3\nA: 30, 1, 1, *2\n")
        self.assertEqual((parts[0].qty, parts[0].hole_centers), (3, []))
        self.assertEqual((parts[1].label, parts[1].qty), ("A", 2))

    def test_expand(self):
        parts = expand_parts([Part(50, True, False, [10], label="X", qty=3)])
        self.assertEqual(len(parts), 3)
        self.assertTrue(all(p.label == "X" and p.qty == 1 for p in parts))

    def test_hole_outside_piece_rejected(self):
        with self.assertRaises(ValueError):
            parse_parts_text("50, 0, 0, 55")
        with self.assertRaises(ValueError):
            parse_parts_text("50, 0, 0, 0")
        with self.assertRaises(ValueError):
            parse_parts_text("50, 0, 0, 10, x0")

    def test_validate_holes_edge_and_overlap(self):
        validate_holes([Part(50, False, False, [1.5, 48.5])], 1.5)
        with self.assertRaises(ValueError):
            validate_holes([Part(50, False, False, [1.0])], 1.5)
        with self.assertRaises(ValueError):
            validate_holes([Part(50, False, False, [10, 12])], 1.5)
        with self.assertRaisesRegex(ValueError, "Piece 1 \\(Q\\)"):
            validate_holes([Part(50, False, False, [49], label="Q")], 1.5)

    def test_build_cut_plan_expands_qty_and_keeps_labels(self):
        plan = build_cut_plan(
            114, [Part(50, True, True, [6, 44], label="P", qty=4)],
            width=10, gap=5, hole_radius=1.5, method="heuristic",
        )
        self.assertEqual(len(plan.parts), 4)
        self.assertEqual(len(plan.sticks), 2)
        labels = [pl.label for st in plan.sticks for pl in st.placements]
        self.assertEqual(labels, ["P"] * 4)
        self.assertEqual(len(plan.holes), 8)

    def test_build_cut_plan_rejects_bad_hole(self):
        with self.assertRaises(ValueError):
            build_cut_plan(114, [Part(50, False, False, [0.5])], width=10, gap=5,
                           hole_radius=1.5)

    def test_qty_field(self):
        self.assertEqual(parse_qty_field(""), 1)
        self.assertEqual(parse_qty_field("x5"), 5)
        self.assertEqual(parse_qty_field("3"), 3)
        with self.assertRaises(ValueError):
            parse_qty_field("0")
        with self.assertRaises(ValueError):
            parse_qty_field("abc")


if __name__ == "__main__":
    unittest.main()
