"""Pruebas del contenedor sin depender de QGIS ni de las imágenes del proyecto."""
from datetime import date
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'qgis' / 'estrato_aves'))
import ortofoto as o


class Ortofoto(unittest.TestCase):
    caja = [-77.631, -0.701, -77.559, -0.629]

    def test_resolucion(self):
        niveles = o.planificar_niveles(16057, 15951)
        self.assertEqual(niveles[-1], (16057, 15951))
        self.assertEqual(len(niveles), 6)
        self.assertEqual(o.contar_teselas(niveles), 5333)
        for w, h in [(65536, 65536), (1, 65537), (0, 512), (True, 2)]:
            with self.assertRaises(ValueError):
                o.planificar_niveles(w, h)

    @staticmethod
    def tile(level, x, y, width, height):
        return o._png(bytes([level, x % 255, y % 255, 255]) * (width * height), width, height)

    def export(self, path, **kw):
        return o.escribir_eaves(path, self.caja, 'Ensayo · píxeles', date(2011, 4, 11),
                                o.planificar_niveles(513, 333), self.tile, **kw)

    def test_roundtrip(self):
        with tempfile.TemporaryDirectory() as folder:
            f = Path(folder) / 'prueba.eaves'
            meta = self.export(f)
            header, offset = o.leer_cabecera(f)
            self.assertEqual(header, meta)
            with f.open('rb') as stream:
                stream.seek(offset)
                for i, level in enumerate(meta['niveles']):
                    cells = o.rejilla_teselas(level['ancho'], level['alto'])
                    self.assertEqual(len(cells), len(level['bytes']))
                    for size, cell in zip(level['bytes'], cells):
                        self.assertEqual(stream.read(size), self.tile(i, *cell))
                self.assertFalse(stream.read())
            f.write_bytes(f.read_bytes()[:-1])
            with self.assertRaises(ValueError):
                o.leer_cabecera(f)

    def test_cancelar_conserva_archivo(self):
        with tempfile.TemporaryDirectory() as folder:
            f = Path(folder) / 'previo.eaves'
            f.write_bytes(b'original')
            for limit in (0, 2, 8):
                with self.assertRaisesRegex(ValueError, 'cancelada'):
                    self.export(f, progreso=lambda n, total: n < limit)
                self.assertEqual(f.read_bytes(), b'original')
                self.assertEqual(list(f.parent.iterdir()), [f])

    def test_rechaza_metadatos_y_entradas_invalidas(self):
        for fn, arg in [(o.validar_bbox, [-100, 1, 100, 2]),
                        (o.validar_fecha, '2021-02-29'), (o.validar_fuente, '   '),
                        (o._ruta_origen, 'archivo.vrt'), (o._ruta_origen, '/vsicurl/hoja.jp2')]:
            with self.assertRaises(ValueError):
                fn(arg)
