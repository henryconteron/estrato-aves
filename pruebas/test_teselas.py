"""Modo teselas del exportador (parte sin QGIS): tamaños, rejilla, validación y límite de 10 MiB."""
import base64
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "qgis" / "estrato_aves"))
import plan

CREDITO = dict(fuente="Ortofoto de prueba", fecha="2024-01-01")
BBOX = [-77.62, -0.69, -77.60, -0.67]


def jpeg(ancho, alto, relleno=0):
    """JPEG mínimo: solo cabecera SOF0 (lo que valida el exportador)."""
    return (b"\xff\xd8\xff\xc0\x00\x11\x08" + alto.to_bytes(2, "big") + ancho.to_bytes(2, "big")
            + b"\x03\x01\x22\x00\x02\x11\x01\x03\x11\x01\xff\xd9" + b"\x00" * relleno)


def nivel(ancho, alto, relleno=0):
    return (ancho, alto, [jpeg(w, h, relleno) for _, _, w, h in plan.rejilla_teselas(ancho, alto)])


def raster(ancho, alto):
    return dict(bbox=BBOX, jpeg=jpeg(ancho, alto), **CREDITO)


class TestPlanificar(unittest.TestCase):
    def test_no_estirar_la_imagen_fuera_del_mundo(self):
        from unittest.mock import Mock
        rect = Mock()
        rect.xMinimum.return_value, rect.yMinimum.return_value = 179, -1
        rect.xMaximum.return_value, rect.yMaximum.return_value = 180 + 1e-12, 1
        self.assertEqual(plan._bbox(rect), [179, -1, 180, 1])
        rect.xMaximum.return_value = 180.03
        with self.assertRaises(plan._Rechazo):
            plan._bbox(rect)

    def test_ejemplo_real_800(self):
        self.assertEqual(plan.planificar_teselas(800, 800, 1, 1), ((400, 400), [(800, 800)]))

    def test_sin_detalle_extra(self):
        self.assertEqual(plan.planificar_teselas(300, 300, 1, 1), ((300, 300), []))
        self.assertEqual(plan.planificar_teselas(512, 512, 1, 1)[1], [])

    def test_proporciones(self):
        self.assertEqual(plan.planificar_teselas(1000, 500, 2, 1), ((500, 250), [(1000, 500)]))
        self.assertEqual(plan.planificar_teselas(500, 1000, 1, 2), ((250, 500), [(500, 1000)]))
        self.assertEqual(plan.planificar_teselas(1024, 1024, 1, 1), ((512, 512), [(1024, 1024)]))

    def test_tope_cuatro_niveles_8192(self):
        vista, niveles = plan.planificar_teselas(1e6, 1e6, 2, 1)
        self.assertEqual(vista, (512, 256))
        self.assertEqual(niveles, [(1024, 512), (2048, 1024), (4096, 2048), (8192, 4096)])

    def test_duplica_y_no_amplia(self):
        for detalle in (513, 777, 1500, 3000, 6000, 9000):
            vista, niveles = plan.planificar_teselas(detalle, detalle, 1, 1)
            self.assertLessEqual(max(vista), plan.MAX_LADO_VISTA)
            previo = vista
            for actual in niveles:
                self.assertEqual(actual, (previo[0] * 2, previo[1] * 2))
                previo = actual
            self.assertLessEqual(max(previo), plan.MAX_LADO_NIVEL)
            self.assertLessEqual(max(previo), detalle * 1.01)  # sin ampliar más allá del nativo

    def test_entradas_invalidas(self):
        self.assertEqual(plan.planificar_teselas(800, 800, 0, 1), (None, []))
        self.assertEqual(plan.planificar_teselas("x", 800, 1, 1), (None, []))


class TestRejilla(unittest.TestCase):
    def test_orden_y_bordes(self):
        celdas = plan.rejilla_teselas(600, 300)
        self.assertEqual(len(celdas), 3 * 2)
        self.assertEqual(celdas[:4], [(0, 0, 256, 256), (256, 0, 256, 256), (512, 0, 88, 256), (0, 256, 256, 44)])
        self.assertEqual(celdas[-1], (512, 256, 88, 44))
        self.assertEqual(len(plan.rejilla_teselas(800, 800)), 16)

    def test_franjas(self):
        self.assertEqual(plan.franjas_teselas(800, 800), [(0, 800)])
        franjas = plan.franjas_teselas(8192, 8192)
        self.assertEqual(len(franjas), 8)
        self.assertTrue(all(h == 1024 and y % 256 == 0 for y, h in franjas))
        self.assertEqual(plan.franjas_teselas(8192, 1100)[-1], (1024, 76))


class TestMiembro(unittest.TestCase):
    def test_plan_con_teselas(self):
        datos, resultado = plan.construir_plan(raster=raster(400, 400), teselas=[nivel(800, 800)])
        self.assertTrue(resultado.ok, resultado.mensaje)
        self.assertEqual(resultado.teselas, 1)
        miembro = datos["estratoTeselas"]
        self.assertEqual((miembro["version"], miembro["lado"]), (1, 256))
        self.assertEqual([(n["ancho"], n["alto"]) for n in miembro["niveles"]], [(800, 800)])
        teselas = miembro["niveles"][0]["datos"]
        self.assertEqual(len(teselas), 16)
        self.assertFalse(any(t.startswith("data:") for t in teselas))
        self.assertEqual(base64.b64decode(teselas[3], validate=True), jpeg(32, 256))
        self.assertEqual(base64.b64decode(teselas[15]), jpeg(32, 32))
        self.assertTrue(datos["estratoRaster"]["data"].startswith("data:image/jpeg;base64,"))

    def test_cuatro_niveles(self):
        niveles = [nivel(512 << i, 256 << i) for i in range(1, 5)]
        datos, resultado = plan.construir_plan(raster=raster(512, 256), teselas=niveles)
        self.assertTrue(resultado.ok, resultado.mensaje)
        self.assertEqual(datos["estratoTeselas"]["niveles"][-1]["ancho"], 8192)

    def test_rechazos(self):
        casos = [
            dict(raster=None, teselas=[nivel(800, 800)]),
            dict(raster=raster(400, 400), teselas=[]),
            dict(raster=raster(600, 600), teselas=[nivel(1200, 1200)]),  # vista > 512
            dict(raster=raster(400, 400), teselas=[nivel(800, 801)]),
            dict(raster=raster(400, 400), teselas=[nivel(800, 800), nivel(1200, 1200)]),
            dict(raster=raster(256, 128), teselas=[nivel(256 << i, 128 << i) for i in range(1, 6)]),
            dict(raster=raster(400, 400), teselas=[(800, 800, nivel(800, 800)[2][:-1])]),
            dict(raster=raster(400, 400), teselas=[(800, 800, [jpeg(256, 256)] * 16)]),  # bordes sin recortar
            dict(raster=raster(400, 400), teselas=[(800, 800, [b"no"] * 16)]),
            dict(raster=raster(400, 400), teselas=[(800.0, 800, nivel(800, 800)[2])]),
            dict(raster=raster(400, 400), teselas="x"),
        ]
        for caso in casos:
            with self.subTest(caso=str(caso)[:80]):
                datos, resultado = plan.construir_plan(lineas=[([(0, 0), (0, 1)], "R")], **caso)
                self.assertIsNone(datos)
                self.assertEqual(resultado.codigo, "teselas_invalidas")

    def test_longitud_exacta(self):
        niveles = [nivel(512, 512, 7), nivel(1024, 1024, 1)]
        con, _ = plan.construir_plan(raster=raster(256, 256), teselas=niveles)
        sin, _ = plan.construir_plan(raster=raster(256, 256))
        diferencia = len(plan.serializar_plan(con)) - len(plan.serializar_plan(sin))
        tamanos = [(a, h, [len(j) for j in js]) for a, h, js in niveles]
        self.assertEqual(plan.longitud_teselas(tamanos), diferencia)


class TestEleccion(unittest.TestCase):
    def test_prefiere_niveles_y_luego_calidad(self):
        base = {q: 1000 for q in plan.CALIDADES_JPEG}
        niveles = [{"ancho": 512, "alto": 512, "datos": {q: [b"x" * q] * 4 for q in plan.CALIDADES_JPEG}},
                   {"ancho": 1024, "alto": 1024, "datos": {q: [b"x" * q * 10] * 16 for q in plan.CALIDADES_JPEG}}]
        self.assertEqual(plan.elegir_teselas(base, niveles), (2, 85))
        limite = 1000 + plan.longitud_teselas([(512, 512, [40] * 4), (1024, 1024, [400] * 16)])
        self.assertEqual(plan.elegir_teselas(base, niveles, limite), (2, 40))
        self.assertEqual(plan.elegir_teselas(base, niveles, limite - 1), (1, 85))
        del niveles[1]["datos"][85]  # calidad abandonada durante el nivel
        self.assertEqual(plan.elegir_teselas(base, niveles), (2, 70))
        self.assertIsNone(plan.elegir_teselas(base, niveles, 1000))


class TestEscritura(unittest.TestCase):
    def test_ida_y_vuelta_y_limite(self):
        with tempfile.TemporaryDirectory() as carpeta:
            destino = Path(carpeta) / "campo.geojson"
            antiguo = plan.escribir_plan(destino, raster=raster(400, 400))
            self.assertTrue(antiguo.ok)
            self.assertNotIn("estratoTeselas", json.loads(destino.read_text("utf-8")))
            resultado = plan.escribir_plan(destino, raster=raster(400, 400), teselas=[nivel(800, 800)])
            self.assertTrue(resultado.ok, resultado.mensaje)
            self.assertIn("1 nivel de teselas", resultado.mensaje)
            leido = json.loads(destino.read_text("utf-8"))
            self.assertEqual(len(leido["estratoTeselas"]["niveles"][0]["datos"]), 16)
            previo = destino.read_bytes()
            grande = plan.escribir_plan(destino, raster=raster(256, 256), teselas=[nivel(512, 512, 3 * 1024 * 1024)])
            self.assertEqual(grande.codigo, "limite_tamano")
            self.assertEqual(destino.read_bytes(), previo)
            self.assertEqual(list(Path(carpeta).iterdir()), [destino])


if __name__ == "__main__":
    unittest.main()
