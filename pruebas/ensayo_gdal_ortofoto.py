"""Ejecutar con el Python de QGIS desde la raíz del repositorio."""
from pathlib import Path
import sys
import tempfile
import unittest
import zlib
import struct

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'qgis'))
from estrato_aves.dialogo_orto import preparar_hojas
from estrato_aves.ortofoto import exportar_ortofoto, leer_cabecera

try:
    from osgeo import gdal, osr
except ImportError:
    gdal = None


@unittest.skipIf(gdal is None, "Requiere GDAL de QGIS")
class Mosaic(unittest.TestCase):
    def test_union_y_transparencia(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = osr.SpatialReference()
            src.ImportFromEPSG(32718)
            files = []
            # Two 100 m squares with a 10 m empty strip between them.
            for j in range(2):
                f = root / f'hoja{j}.tif'
                ds = gdal.GetDriverByName('GTiff').Create(str(f), 200, 200, 3, gdal.GDT_Byte)
                ds.SetProjection(src.ExportToWkt())
                ds.SetGeoTransform((220000+110*j, 0.5, 0, 9930000, 0, -0.5))
                for b in (1, 2, 3):
                    ds.GetRasterBand(b).Fill(30*j+b)
                ds = None
                files.append(f)
            with self.assertRaisesRegex(ValueError, 'fuera de la vista'):
                with preparar_hojas(files, (-78.5, -1, -78.4, -0.9)):
                    self.fail('aceptó una vista ajena a la zona')
            path = root / 'mapa.eaves'
            with preparar_hojas(files) as mosaic:
                exportar_ortofoto(path, mosaic, "Simulación", "2025-01-01")
            meta, offset = leer_cabecera(path)
            level = meta['niveles'][-1]
            self.assertGreaterEqual(level['ancho'], 420)
            self.assertGreaterEqual(level['alto'], 200)
            self.assertEqual(len(level['bytes']), 2)
            with path.open('rb') as f:
                f.seek(offset)
                def pixel(x):
                    tile = x // 256
                    f.seek(offset + sum(level['bytes'][:tile]))
                    png = f.read(level['bytes'][tile])
                    ds = struct.unpack('>I', png[33:37])[0]
                    width = struct.unpack('>I', png[16:20])[0]
                    data = zlib.decompress(png[41:41+ds])
                    i = (4*width+1)*100+1+(x%256)*4
                    return tuple(data[i:i+4])
                self.assertEqual(pixel(100), (1, 2, 3, 255))
                self.assertEqual(pixel(210)[3], 0)
                for x in (255, 256, 300):
                    self.assertEqual(pixel(x), (31, 32, 33, 255))


if __name__ == '__main__':
    unittest.main()
