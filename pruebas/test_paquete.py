"""The QGIS reader accepts packages built by the app, including 0.15.0 and 0.16.0 fields."""

import json
import re
import subprocess
import sys
import unittest
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "qgis" / "estrato_aves"))
import paquete  # noqa: E402

SCRIPT = """
import {readFile} from 'node:fs/promises';
import {makeGpsPackage, readBackup} from './archivos.mjs';
const records = await readBackup(new Blob([await readFile('pruebas/legado-ficticio.json')]));
records[0] = {...records[0], restricted: true, visit: 'V1', point: 'P03', observer: 'OBS2', altitude: 1843,
  altitudeAccuracy: 9, coordSource: 'gps', gpsSamples: 6, appVersion: '0.15.0', protocol: 'mirador', startTime: '06:10',
  observers: 2, visibility: '3', rain: '3', wind: '1', distanceBand: 'gt100', activity: 'planeo', flightDirection: 'NE',
  adults: 1, unknownAge: 0, sex: 'nd', breeding: 'C', marked: 'transmisor', markCode: 'Antena dorsal', siteType: 'posadero',
  landCover:'bosque', canopy:'cerrado', disturbance:'si', habitatChange:'cambio'};
records[1] = {...records[1], archived: true};
const blob = await makeGpsPackage(records, 'DEMO', {shared: true});
process.stdout.write(Buffer.from(await blob.arrayBuffer()));
"""


class PaqueteTest(unittest.TestCase):
    def test_practica_visor(self):
        script = """
import {readFile} from 'node:fs/promises';
import {makeGpsPackage, readBackup} from './archivos.mjs';
import {latestVisible} from './institucional.mjs';
const rows=await readBackup(new Blob([await readFile('recursos/salida-ficticia.json')]));
const zip=await makeGpsPackage(latestVisible(rows,[]),'Sendero ficticio');
process.stdout.write(Buffer.from(await zip.arrayBuffer()));
"""
        data = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT, capture_output=True, check=True).stdout
        with ZipFile(BytesIO(data)) as package:
            rows, media = paquete.read_features(package)
            self.assertEqual(len(rows), 12)
            self.assertEqual(len(media), 12)
            self.assertEqual([(r["punto"], r["visita"]) for _, r in rows if r["audio"]], [("P01", "V2")])
            for _, r in rows:
                self.assertNotEqual((r["punto"], r["visita"]), ("P03", "V2"))
                for field in ("foto_1", "audio"):
                    if r[field]:
                        self.assertIn(r["uid"], r[field])
                        self.assertIn(r[field], media)

    def test_paquete_compartido(self):
        data = subprocess.run(["node", "--input-type=module", "-e", SCRIPT], cwd=ROOT, capture_output=True, check=True).stdout
        with ZipFile(BytesIO(data)) as package:
            rows, media = paquete.read_features(package)
            manifest = json.loads(package.read("estrato-aves.json"))
        version = re.search(r"APP_VERSION = '([^']+)'", (ROOT / "cuaderno.mjs").read_text(encoding="utf-8")).group(1)
        self.assertEqual(manifest["app"], version)
        props = {p["uid"]: p for _, p in rows}
        first = rows[0][1]
        self.assertEqual(first["visita"], "")
        self.assertEqual(first["recorrido"], "Sitio reservado")
        for field in ("cobertura", "dosel", "perturbacion", "cambio_habitat", "punto", "observador", "codigo_marca", "foto_1", "audio"):
            self.assertEqual(first[field], "")
        self.assertFalse(any(first["uid"] in name for name in media))
        self.assertTrue(first["coordenada_generalizada"])
        self.assertEqual(rows[0][0][1], round(rows[0][0][1], 2))
        self.assertTrue(any(p["archivada"] for p in props.values()))
        self.assertEqual(first["protocolo"], "mirador")
        self.assertEqual(first["direccion_vuelo"], "NE")
        self.assertEqual(first["adultos"], 1)
        self.assertEqual(rows[2][1]["protocolo"], "")
        self.assertIsNone(rows[2][1]["adultos"])
        self.assertTrue(all(name.split("/")[1].split("_")[0].split(".")[0] in props for name in media))

    def test_paquete_local_conserva_protocolo_y_datos_reservados(self):
        script = SCRIPT.replace("shared: true", "shared: false")
        data = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT, capture_output=True, check=True).stdout
        with ZipFile(BytesIO(data)) as package:
            rows, _ = paquete.read_features(package)
        first = rows[0][1]
        self.assertEqual(first["visita"], "V1")
        self.assertEqual(first["punto"], "P03")
        self.assertEqual([first[k] for k in ("cobertura", "dosel", "perturbacion", "cambio_habitat")],
                         ["bosque", "cerrado", "si", "cambio"])
        self.assertEqual(first["codigo_marca"], "Antena dorsal")
        self.assertFalse(first["coordenada_generalizada"])
        self.assertTrue(first["reservado"])

    def test_rechaza_origen_desconocido(self):
        data = subprocess.run(["node", "--input-type=module", "-e", SCRIPT], cwd=ROOT, capture_output=True, check=True).stdout
        source = ZipFile(BytesIO(data))
        altered = BytesIO()
        with ZipFile(altered, "w") as target:
            for item in source.infolist():
                content = source.read(item)
                if item.filename == "observaciones.geojson":
                    content = content.replace(b'"origen_coordenadas":"gps"', b'"origen_coordenadas":"satelite"')
                target.writestr(item, content)
        with ZipFile(altered) as package, self.assertRaises(ValueError):
            paquete.read_features(package)

    def test_rechaza_codigo_de_protocolo_desconocido(self):
        data = subprocess.run(["node", "--input-type=module", "-e", SCRIPT], cwd=ROOT, capture_output=True, check=True).stdout
        source = ZipFile(BytesIO(data))
        altered = BytesIO()
        with ZipFile(altered, "w") as target:
            for item in source.infolist():
                content = source.read(item)
                if item.filename == "observaciones.geojson":
                    content = content.replace(b'"protocolo":"mirador"', b'"protocolo":"helicoptero"')
                target.writestr(item, content)
        with ZipFile(altered) as package, self.assertRaises(ValueError):
            paquete.read_features(package)


if __name__ == "__main__":
    unittest.main()
