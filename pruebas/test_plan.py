"""Round trip of plans from the QGIS exporter to the offline web reader."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "qgis" / "estrato_aves"))
import plan


class TestPlan(unittest.TestCase):
    def test_campana(self):
        lines = [([(-77.6, -0.68), (-77.61, -0.67)], name) for name in ["R1", "R2"]]
        points = [((-77.6, -0.68), "P\x0001", name) for name in ["R1", "R2"]]
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "campo.geojson"
            self.assertTrue(plan.escribir_plan(target, lines, points).ok)
            script = """
              import {readFileSync} from 'node:fs';
              import {parsePlan} from './plan.mjs';
              console.log(JSON.stringify(parsePlan(readFileSync(process.argv[1], 'utf8')).stops));
            """
            stops = json.loads(subprocess.check_output(
                ["node", "--input-type=module", "-e", script, str(target)], cwd=ROOT))
            self.assertEqual([p["route"] for p in stops], ["R1", "R2"])
            self.assertEqual(stops[0]["code"], "P 01")
            original = target.read_bytes()
            self.assertFalse(plan.escribir_plan(target, lines, points * 2).ok)
            self.assertEqual(target.read_bytes(), original)

    def test_limits(self):
        for args in [dict(puntos=[((181, 0), "x")]), dict(puntos=[((0, 0), "p"*41)]),
                     dict(lineas=[([(0, 1), (0, 2)], "x"*121)]),
                     dict(raster=dict(bbox=[0,0,1,1], fuente="x", fecha="2025-02-29", jpeg=b"jpeg")),
                     dict(puntos=[((0, 0), str(i)) for i in range(501)])]:
            output, result = plan.construir_plan(**args)
            self.assertIsNone(output)
            self.assertFalse(result.ok)
