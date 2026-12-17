"""Plan de campo offline de Estrato Aves.

La primera mitad del módulo (``construir_plan``, ``escribir_plan`` y ayudantes) solo
usa la biblioteca estándar: se puede importar y probar sin QGIS ni interfaz gráfica.
La segunda mitad lee capas de QGIS, renderiza el raster y muestra el diálogo; importa
QGIS dentro de cada función para no romper ese uso sin QGIS.

Formato: GeoJSON UTF-8 (``FeatureCollection``) con ``LineString`` (propiedad
``recorrido``) y ``Point`` (propiedad ``punto``) en EPSG:4326, más un miembro raíz
opcional ``estratoRaster`` para el fondo y ``estratoGrid`` para valores físicos.
Con teselas, ``estratoRaster`` es una vista previa de hasta 512 px y el miembro raíz
``estratoTeselas`` = ``{version: 1, lado: 256, niveles: [{ancho, alto, datos: [base64 JPEG]}]}``
añade niveles que duplican cada uno el tamaño del anterior sobre el mismo bbox; las teselas
van de oeste a este y de norte a sur, y las del borde se recortan sin relleno.
"""

import base64
import json
import math
import os
import re
import time
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from tempfile import NamedTemporaryFile

TITULO = "Estrato Aves"
MAX_BYTES = 10 * 1024 * 1024
MAX_LINEAS = 100
MAX_PUNTOS = 500
MAX_VERTICES = 30000
MAX_LADO_PX = 2048
MAX_TEXTO = 200
DECIMALES = 7  # ~1 cm; suficiente para campo y reduce el tamaño del archivo.
CALIDADES_JPEG = (85, 70, 55, 40)
CAMPOS_RECORRIDO = ("recorrido", "ruta", "name", "nombre")
CAMPOS_PUNTO = ("punto", "codigo", "name", "nombre")
FECHA = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
AJUSTE_CARPETA = "estrato_aves/plan_carpeta"
ARCHIVO_SUGERIDO = "plan_de_campo.geojson"
VSI_LOCALES = ("", "/vsizip/", "/vsitar/", "/vsigzip/")
LADO_TESELA = 256
MAX_LADO_VISTA = 512  # vista previa en modo teselas
MAX_NIVELES = 4
MAX_LADO_NIVEL = 8192
MAX_PIXELES_FRANJA = 8 * 1024 * 1024  # ~32 MiB por franja renderizada (ARGB32)
TIEMPO_RENDER_S = 120  # por trabajo de renderizado
TIEMPO_MAX_TESELAS = 600  # para todos los niveles
NOTAS_TESELAS = {
    "sin_raster": "Sin teselas: el fondo no incluye una imagen raster.",
    "sin_detalle": "Sin teselas: la imagen no tiene más detalle que la vista previa.",
    "no_caben": "Sin teselas: no caben en 10 MiB.",
    "tamano": "Teselas limitadas para no superar 10 MiB.",
    "tiempo": "Teselas limitadas: se agotó el tiempo de renderizado.",
    "error": "Teselas limitadas: falló el renderizado de un nivel.",
    "memoria": "Teselas limitadas: memoria insuficiente.",
}

MENSAJES = {
    "grid_error": "Usa un GeoTIFF local con una sola banda numérica y un SRC definido.",
    "grid_nombre": "Indica un nombre y la unidad de la capa de cálculo.",
    "ok": "Plan de campo exportado.",
    "nombre_largo": "Admite hasta 40 caracteres para el punto y 120 para el recorrido.",
    "punto_duplicado": "Revisa los códigos repetidos dentro de un mismo recorrido.",
    "antimeridiano": "Divide la zona de trabajo antes de exportar.",
    "sin_contenido": "Elige al menos una capa con datos para exportar.",
    "limite_lineas": f"El plan supera {MAX_LINEAS} líneas (cada parte de una multilínea cuenta como una).",
    "limite_puntos": f"El plan supera {MAX_PUNTOS} puntos.",
    "limite_vertices": f"El plan supera {MAX_VERTICES} vértices en total. Simplifica las rutas.",
    "limite_tamano": "El archivo superaría 10 MiB. Reduce la zona del lienzo o el número de elementos.",
    "geometria_invalida": "Hay coordenadas no válidas en EPSG:4326 (fuera de rango o no numéricas).",
    "crs_invalido": "Una capa o el lienzo no tiene un sistema de referencia (SRC) válido.",
    "reproyeccion_fallida": "No se pudo reproyectar a EPSG:4326.",
    "raster_sin_fuente": "Indica el crédito o la fuente de la imagen.",
    "raster_fecha_invalida": "Indica la fecha de la imagen como AAAA-MM-DD (fecha real, no futura).",
    "raster_no_local": "La imagen debe ser un archivo raster local (GDAL). No se admiten WMS, XYZ ni otras teselas en línea.",
    "raster_fuera_lienzo": "La imagen no se ve en la extensión actual del lienzo. Encuadra la zona de trabajo.",
    "raster_extension_invalida": "La extensión de la imagen en EPSG:4326 no es válida.",
    "raster_imagen_invalida": f"La imagen no es un JPG válido de hasta {MAX_LADO_PX} px en el lado mayor.",
    "raster_error_render": "No se pudo renderizar la imagen.",
    "teselas_invalidas": "Las teselas de detalle no son válidas.",
    "extension_archivo": "El archivo debe terminar en .geojson.",
    "permiso_denegado": "No hay permiso para escribir el archivo (carpeta protegida o archivo abierto en otro programa).",
    "error_escritura": "No se pudo escribir el archivo.",
    "error_inesperado": "Error inesperado al exportar.",
}

AYUDA_RASTER = (
    "Usa un ráster local autorizado para compartir con tu equipo. Encuadra en el lienzo la zona de trabajo. "
    "Se exporta con sus referencias, sin etiquetas y con el norte arriba. Indica la fuente y la fecha. "
    "Para llevar más detalle, activa la opción de teselas. No se descargan capas externas."
)

AVISO_PRIVACIDAD = (
    "El fondo incluye todas las referencias marcadas. Las rutas y paradas incluyen su geometría y sus "
    "códigos completos, incluso fuera de la vista. Excluye sitios sensibles y datos privados antes de compartir."
)


@dataclass
class Resultado:
    """Resultado de una exportación. ``codigo`` es una clave de ``MENSAJES``."""

    ok: bool
    codigo: str
    mensaje: str
    ruta: str = ""
    lineas: int = 0
    puntos: int = 0
    vertices: int = 0
    omitidas: int = 0
    imagen: bool = False
    tamano: int = 0
    teselas: int = 0  # niveles de teselas exportados


class _Rechazo(Exception):
    def __init__(self, codigo, detalle=""):
        super().__init__(codigo)
        self.codigo = codigo
        self.detalle = detalle


def _fallo(codigo, detalle=""):
    mensaje = MENSAJES.get(codigo, MENSAJES["error_inesperado"])
    return Resultado(False, codigo, f"{mensaje} ({detalle})" if detalle else mensaje)


# --------------------------------------------------------------------------- núcleo sin QGIS

def _es_nulo(valor):
    if valor is None:
        return True
    es_nulo = getattr(valor, "isNull", None)  # QVariant NULL de PyQGIS 3
    return bool(callable(es_nulo) and es_nulo())


def _texto(valor):
    """Texto en una línea, sin espacios sobrantes y de longitud acotada ('' si está vacío)."""
    if _es_nulo(valor):
        return ""
    return " ".join(re.sub(r"[\x00-\x1f]", " ", str(valor)).split())[:MAX_TEXTO]


def nombre_desde(atributos, campos):
    """Primer valor no vacío de ``campos`` en ``atributos`` (dict), sin distinguir mayúsculas.

    Devuelve ``None`` si no hay nombre: nunca se inventa uno.
    """
    claves = {str(clave).strip().lower(): clave for clave in atributos}
    for campo in campos:
        if campo in claves:
            texto = _texto(atributos[claves[campo]])
            if texto:
                return texto
    return None


def _coordenada(punto):
    lon, lat = float(punto[0]), float(punto[1])
    if not (math.isfinite(lon) and math.isfinite(lat) and -180 <= lon <= 180 and -90 <= lat <= 90):
        raise _Rechazo("geometria_invalida")
    return [round(lon, DECIMALES), round(lat, DECIMALES)]


def _feature(tipo, coordenadas, propiedad, nombre):
    nombre = _texto(nombre)
    if len(nombre.encode("utf-16-le")) // 2 > (40 if propiedad == "punto" else 120):
        raise _Rechazo("nombre_largo")
    return {
        "type": "Feature",
        "properties": {propiedad: nombre} if nombre else {},
        "geometry": {"type": tipo, "coordinates": coordenadas},
    }


def validar_credito(fuente, fecha):
    """Normaliza y valida el crédito y la fecha (AAAA-MM-DD, no futura) de la imagen."""
    fuente = _texto(fuente)
    if not fuente:
        raise _Rechazo("raster_sin_fuente")
    fecha = str(fecha or "").strip()
    try:
        valida = bool(FECHA.match(fecha)) and date.fromisoformat(fecha) <= date.today()
    except ValueError:
        valida = False
    if not valida:
        raise _Rechazo("raster_fecha_invalida")
    return fuente, fecha


def _tamano_jpeg(datos):
    """(ancho, alto) leído de la cabecera SOF de un JPEG, o None si no es un JPEG legible."""
    if not datos.startswith(b"\xff\xd8"):
        return None
    sof = {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}
    i = 2
    while i + 4 <= len(datos):
        if datos[i] != 0xFF:
            return None
        marca = datos[i + 1]
        if marca == 0xFF:
            i += 1
            continue
        if marca == 0x01 or 0xD0 <= marca <= 0xD8:
            i += 2
            continue
        if marca in sof:
            if i + 9 > len(datos):
                return None
            alto = int.from_bytes(datos[i + 5:i + 7], "big")
            ancho = int.from_bytes(datos[i + 7:i + 9], "big")
            return ancho, alto
        if marca in (0xDA, 0xD9):
            return None
        i += 2 + int.from_bytes(datos[i + 2:i + 4], "big")
    return None


def miembro_raster(bbox, jpeg, fuente, fecha):
    """Construye ``estratoRaster`` a partir de bbox [oeste, sur, este, norte] y bytes JPEG."""
    fuente, fecha = validar_credito(fuente, fecha)
    try:
        caja = [float(valor) for valor in bbox]
    except (TypeError, ValueError):
        raise _Rechazo("raster_extension_invalida") from None
    if len(caja) != 4 or not all(math.isfinite(valor) for valor in caja):
        raise _Rechazo("raster_extension_invalida")
    oeste, sur, este, norte = caja
    if not (-180 <= oeste < este <= 180 and -90 <= sur < norte <= 90 and este - oeste <= 180):
        raise _Rechazo("raster_extension_invalida")
    datos = bytes(jpeg) if isinstance(jpeg, (bytes, bytearray)) else b""
    tamano = _tamano_jpeg(datos)
    if not tamano or min(tamano) < 1 or max(tamano) > MAX_LADO_PX:
        raise _Rechazo("raster_imagen_invalida")
    return {
        "bbox": [round(valor, 8) for valor in caja],
        "data": "data:image/jpeg;base64," + base64.b64encode(datos).decode("ascii"),
        "fuente": fuente,
        "fecha": fecha,
    }


def planificar_teselas(detalle_x, detalle_y, ancho, alto):
    """Tamaños ``(vista, niveles)`` para el modo teselas.

    ``detalle_x``/``detalle_y``: píxeles nativos del raster a lo ancho y alto de la zona.
    ``ancho``/``alto``: tamaño de la zona en grados (fija la proporción, píxeles cuadrados).
    ``vista`` = (ancho, alto) de la vista previa (lado mayor <= 512) y ``niveles`` la lista
    de tamaños de cada nivel, el doble exacto del anterior; vacía si la vista previa ya
    recoge todo el detalle nativo (no se amplía artificialmente).
    """
    try:
        dx, dy, w, h = (float(v) for v in (detalle_x, detalle_y, ancho, alto))
    except (TypeError, ValueError):
        return None, []
    if not all(math.isfinite(v) and v > 0 for v in (w, h)):
        return None, []
    proporcion = w / h
    dx = dx if math.isfinite(dx) and dx > 0 else 0.0
    dy = dy if math.isfinite(dy) and dy > 0 else 0.0
    lado = max(dx, dy * proporcion) if proporcion >= 1 else max(dy, dx / proporcion)
    if lado <= MAX_LADO_VISTA:
        niveles, mayor = 0, max(1, round(lado))
    else:
        niveles = min(MAX_NIVELES, math.ceil(math.log2(lado / MAX_LADO_VISTA) - 1e-9))
        mayor = max(1, min(MAX_LADO_VISTA, round(lado / 2 ** niveles)))
    if proporcion >= 1:
        vista = (mayor, max(1, round(mayor / proporcion)))
    else:
        vista = (max(1, round(mayor * proporcion)), mayor)
    return vista, [(vista[0] << i, vista[1] << i) for i in range(1, niveles + 1)]


def rejilla_teselas(ancho, alto, lado=LADO_TESELA):
    """Teselas ``(x, y, ancho, alto)`` de oeste a este y de norte a sur; bordes recortados."""
    return [(x, y, min(lado, ancho - x), min(lado, alto - y))
            for y in range(0, alto, lado) for x in range(0, ancho, lado)]


def franjas_teselas(ancho, alto, lado=LADO_TESELA, max_pixeles=MAX_PIXELES_FRANJA):
    """Franjas ``(y, alto)`` de filas completas de teselas para renderizar por bloques."""
    filas = max(1, max_pixeles // max(1, ancho * lado))
    paso = filas * lado
    return [(y, min(paso, alto - y)) for y in range(0, alto, paso)]


def miembro_teselas(niveles, vista):
    """Construye ``estratoTeselas`` a partir de ``[(ancho, alto, [jpeg, ...]), ...]``.

    ``vista`` es el tamaño (ancho, alto) de la vista previa de ``estratoRaster``.
    """
    try:
        previo = tuple(int(v) for v in vista)
        niveles = list(niveles)
        if len(previo) != 2 or min(previo) < 1 or max(previo) > MAX_LADO_VISTA or not 1 <= len(niveles) <= MAX_NIVELES:
            raise _Rechazo("teselas_invalidas")
        salida = []
        for ancho, alto, jpegs in niveles:
            if not all(isinstance(v, int) and not isinstance(v, bool) for v in (ancho, alto)):
                raise _Rechazo("teselas_invalidas")
            if (ancho, alto) != (previo[0] * 2, previo[1] * 2) or max(ancho, alto) > MAX_LADO_NIVEL:
                raise _Rechazo("teselas_invalidas", f"{ancho}×{alto}")
            celdas, jpegs = rejilla_teselas(ancho, alto), list(jpegs)
            if len(jpegs) != len(celdas):
                raise _Rechazo("teselas_invalidas", f"{ancho}×{alto}")
            datos = []
            for (_, _, w, h), jpeg in zip(celdas, jpegs):
                jpeg = bytes(jpeg) if isinstance(jpeg, (bytes, bytearray)) else b""
                if _tamano_jpeg(jpeg) != (w, h):
                    raise _Rechazo("teselas_invalidas", f"{ancho}×{alto}")
                datos.append(base64.b64encode(jpeg).decode("ascii"))
            salida.append({"ancho": ancho, "alto": alto, "datos": datos})
            previo = (ancho, alto)
    except (TypeError, ValueError):
        raise _Rechazo("teselas_invalidas") from None
    return {"version": 1, "lado": LADO_TESELA, "niveles": salida}


def longitud_teselas(niveles):
    """Bytes exactos que añade ``,"estratoTeselas":{...}`` al JSON compacto.

    ``niveles``: ``[(ancho, alto, [bytes de cada JPEG, ...]), ...]``.
    """
    total = len(',"estratoTeselas":{"version":1,"lado":%d,"niveles":[' % LADO_TESELA) + 2
    for i, (ancho, alto, tamanos) in enumerate(niveles):
        total += (1 if i else 0) + len('{"ancho":%d,"alto":%d,"datos":[' % (ancho, alto)) + 2
        total += sum(4 * ((n + 2) // 3) + 2 for n in tamanos) + max(0, len(tamanos) - 1)
    return total


def elegir_teselas(base, niveles, limite=MAX_BYTES):
    """Elige ``(n_niveles, calidad)``: el mayor número de niveles y, con él, la mejor calidad.

    ``base``: {calidad: bytes del plan sin teselas}. ``niveles``: [{"ancho", "alto",
    "datos": {calidad: [jpeg, ...]}}]. Devuelve ``None`` si ni un nivel cabe.
    """
    for n in range(len(niveles), 0, -1):
        for calidad in CALIDADES_JPEG:
            if calidad in base and all(calidad in nivel["datos"] for nivel in niveles[:n]):
                tamano = base[calidad] + longitud_teselas(
                    [(nivel["ancho"], nivel["alto"], [len(j) for j in nivel["datos"][calidad]]) for nivel in niveles[:n]])
                if tamano <= limite:
                    return n, calidad
    return None


def _construir(lineas, puntos, raster, grid=None, teselas=None):
    features, vertices, n_lineas, n_puntos, omitidas = [], 0, 0, 0, 0
    try:
        for coordenadas, nombre in lineas:
            linea = []
            for punto in coordenadas:
                actual = _coordenada(punto)
                if linea and abs(actual[0] - linea[-1][0]) > 180:
                    raise _Rechazo("antimeridiano")
                if not linea or actual != linea[-1]:
                    linea.append(actual)
            if len(linea) < 2:  # línea sin longitud: no se puede dibujar, se omite.
                omitidas += 1
                continue
            n_lineas += 1
            vertices += len(linea)
            if n_lineas > MAX_LINEAS:
                raise _Rechazo("limite_lineas")
            if vertices > MAX_VERTICES:
                raise _Rechazo("limite_vertices")
            features.append(_feature("LineString", linea, "recorrido", nombre))
        rutas = {f["properties"]["recorrido"] for f in features if "recorrido" in f["properties"]}
        unica = next(iter(rutas)) if len(rutas) == 1 else ""
        usados = set()
        for fila in puntos:
            punto, nombre, *extra = fila
            recorrido = (_texto(extra[0]) if extra else "") or unica
            n_puntos += 1
            vertices += 1
            if n_puntos > MAX_PUNTOS:
                raise _Rechazo("limite_puntos")
            if vertices > MAX_VERTICES:
                raise _Rechazo("limite_vertices")
            entidad = _feature("Point", _coordenada(punto), "punto", nombre)
            props = entidad["properties"]
            if recorrido:
                if len(recorrido.encode("utf-16-le")) // 2 > 120:
                    raise _Rechazo("nombre_largo")
                props["recorrido"] = recorrido
            clave = (recorrido, props.get("punto") or f"P{n_puntos}")
            if clave in usados:
                raise _Rechazo("punto_duplicado", clave[1])
            usados.add(clave)
            features.append(entidad)
    except (TypeError, ValueError, IndexError):
        raise _Rechazo("geometria_invalida") from None
    if not features and raster is None and grid is None:
        raise _Rechazo("sin_contenido")
    plan = {"type": "FeatureCollection", "features": features}
    if raster is not None:
        plan["estratoRaster"] = miembro_raster(raster.get("bbox"), raster.get("jpeg"), raster.get("fuente"), raster.get("fecha"))
    if grid is not None:
        plan["estratoGrid"] = grid
    n_teselas = 0
    if teselas is not None:
        if raster is None:
            raise _Rechazo("teselas_invalidas")
        plan["estratoTeselas"] = miembro_teselas(teselas, _tamano_jpeg(bytes(raster.get("jpeg"))))
        n_teselas = len(plan["estratoTeselas"]["niveles"])
    partes = ["1 ruta" if n_lineas == 1 else f"{n_lineas} rutas", "1 punto" if n_puntos == 1 else f"{n_puntos} puntos"] + (["imagen"] if raster is not None else []) + (["capa de cálculo"] if grid is not None else [])
    if n_teselas:
        partes.append("1 nivel de teselas" if n_teselas == 1 else f"{n_teselas} niveles de teselas")
    mensaje = "Plan de campo exportado: " + ", ".join(partes) + "."
    if omitidas:
        mensaje += f" Líneas sin longitud omitidas {omitidas}."
    return plan, Resultado(True, "ok", mensaje, lineas=n_lineas, puntos=n_puntos, vertices=vertices,
                           omitidas=omitidas, imagen=raster is not None, teselas=n_teselas)


def construir_plan(lineas=(), puntos=(), raster=None, grid=None, teselas=None):
    """Valida y arma el plan sin tocar disco.

    ``lineas``: iterable de ``(coordenadas, nombre)``, con coordenadas ``[(lon, lat), ...]``.
    ``puntos``: iterable de ``((lon, lat), nombre[, recorrido])``. ``nombre`` puede ser ``None``.
    ``raster``: ``None`` o dict con ``bbox`` [oeste, sur, este, norte], ``jpeg`` (bytes),
    ``fuente`` y ``fecha`` (AAAA-MM-DD). Todo en EPSG:4326.
    ``teselas``: ``None`` o ``[(ancho, alto, [jpeg, ...]), ...]`` (ver ``miembro_teselas``);
    exige ``raster`` como vista previa.
    Devuelve ``(plan | None, Resultado)``.
    """
    try:
        return _construir(lineas, puntos, raster, grid, teselas)
    except _Rechazo as rechazo:
        return None, _fallo(rechazo.codigo, rechazo.detalle)


def serializar_plan(plan):
    """JSON UTF-8 compacto, sin escapar acentos."""
    return json.dumps(plan, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")


def _escribir_atomico(ruta, datos):
    """Escribe en un temporal de la misma carpeta y lo renombra. Devuelve un código."""
    temporal = None
    try:
        with NamedTemporaryFile("wb", dir=ruta.parent, prefix=".plan_", suffix=".tmp", delete=False) as archivo:
            temporal = Path(archivo.name)
            archivo.write(datos)
            archivo.flush()
            os.fsync(archivo.fileno())
        os.replace(temporal, ruta)
        temporal = None
        return "ok"
    except PermissionError:
        return "permiso_denegado"
    except OSError:
        return "error_escritura"
    finally:
        if temporal is not None:
            try:
                temporal.unlink()
            except OSError:
                pass


def escribir_plan(ruta, lineas=(), puntos=(), raster=None, grid=None, teselas=None):
    """Construye el plan y lo escribe de forma atómica en ``ruta`` (.geojson).

    Nunca lanza por errores de validación o de escritura: devuelve un ``Resultado`` con
    ``ok=False`` y un ``codigo`` (p. ej. ``permiso_denegado``, ``limite_tamano``). Si falla,
    el archivo previo, si existía, queda intacto.
    """
    ruta = Path(ruta)
    if ruta.suffix.lower() != ".geojson":
        return _fallo("extension_archivo")
    plan, resultado = construir_plan(lineas, puntos, raster, grid, teselas)
    if not resultado.ok:
        return resultado
    datos = serializar_plan(plan)
    if len(datos) > MAX_BYTES:
        return _fallo("limite_tamano", f"{len(datos) / 1048576:.1f} MiB")
    codigo = _escribir_atomico(ruta, datos)
    if codigo != "ok":
        return _fallo(codigo)
    resultado.ruta = str(ruta)
    resultado.tamano = len(datos)
    return resultado


# --------------------------------------------------------------------------- integración con QGIS

def _wgs84():
    from qgis.core import QgsCoordinateReferenceSystem

    return QgsCoordinateReferenceSystem("EPSG:4326")


def _filtro_capas(nombre):
    from qgis.core import Qgis

    filtros = getattr(Qgis, "LayerFilter", None)
    if filtros is None:  # QGIS anteriores a 3.34
        from qgis.core import QgsMapLayerProxyModel as filtros
    return getattr(filtros, nombre)


def raster_local(capa):
    """Ruta del archivo si ``capa`` es un raster GDAL guardado en disco local; si no, ``None``."""
    from qgis.core import QgsProviderRegistry

    if capa is None or capa.providerType() != "gdal":
        return None
    partes = QgsProviderRegistry.instance().decodeUri("gdal", capa.source())
    ruta = partes.get("path") or ""
    prefijo = (partes.get("vsiPrefix") or "").lower()
    if not ruta or prefijo not in VSI_LOCALES or ruta.lower().startswith("/vsi") or Path(ruta).suffix.lower() == ".vrt":
        return None
    return ruta if Path(ruta).is_file() else None


def leer_capa(capa, lineal):
    """Elementos de una capa en EPSG:4326 como datos simples para ``construir_plan``.

    Las multigeometrías se separan en partes; las curvas se segmentan; Z/M se descartan.
    Solo se leen los atributos de nombre permitidos.
    """
    from qgis.core import Qgis, QgsCoordinateTransform, QgsCsException, QgsFeatureRequest, QgsGeometry, QgsProject, QgsWkbTypes

    if capa is None:
        return []
    if not capa.crs().isValid():
        raise _Rechazo("crs_invalido", capa.name())
    campos = CAMPOS_RECORRIDO if lineal else CAMPOS_PUNTO
    elegidos = [campo.name() for campo in capa.fields() if campo.name().strip().lower() in campos + ("recorrido", "ruta")]
    peticion = QgsFeatureRequest()
    peticion.setSubsetOfAttributes(elegidos, capa.fields())
    transformacion = QgsCoordinateTransform(capa.crs(), _wgs84(), QgsProject.instance())
    limite = MAX_LINEAS if lineal else MAX_PUNTOS
    salida, vertices = [], 0
    for elemento in capa.getFeatures(peticion):
        geometria = QgsGeometry(elemento.geometry())
        if geometria.isNull() or geometria.isEmpty():
            continue
        try:
            if geometria.transform(transformacion) != Qgis.GeometryOperationResult.Success:
                raise _Rechazo("reproyeccion_fallida", capa.name())
        except QgsCsException:
            raise _Rechazo("reproyeccion_fallida", capa.name()) from None
        if QgsWkbTypes.isCurvedType(geometria.wkbType()):
            geometria = QgsGeometry(geometria.constGet().segmentize())
        atributos = {campo: elemento[campo] for campo in elegidos}
        nombre = nombre_desde(atributos, campos)
        recorrido = nombre_desde(atributos, ("recorrido", "ruta"))
        if lineal:
            partes = geometria.asMultiPolyline() if geometria.isMultipart() else [geometria.asPolyline()]
            for parte in partes:
                if parte:
                    vertices += len(parte)
                    salida.append(([(p.x(), p.y()) for p in parte], nombre))
        else:
            partes = geometria.asMultiPoint() if geometria.isMultipart() else [geometria.asPoint()]
            for p in partes:
                vertices += 1
                salida.append(((p.x(), p.y()), nombre, recorrido))
        # Se corta en cuanto se supera un límite: nunca se exporta una capa truncada.
        if len(salida) > limite:
            raise _Rechazo("limite_lineas" if lineal else "limite_puntos", capa.name())
        if vertices > MAX_VERTICES:
            raise _Rechazo("limite_vertices", capa.name())
    return salida


def muestrear_grid(capa, extension, crs_extension, nombre, unidad, fuente, fecha):
    """Muestreo regular de la banda 1 en unidades originales. Los huecos no son ceros."""
    from osgeo import gdal
    from qgis.core import QgsCoordinateTransform, QgsProject
    origen = raster_local(capa)
    if not origen:
        raise _Rechazo("raster_no_local")
    nombre, unidad = nombre.strip(), unidad.strip()
    if not 1 <= len(nombre) <= 80 or not 1 <= len(unidad) <= 20 or any(ord(c) < 32 for c in nombre + unidad):
        raise _Rechazo("grid_nombre")
    if not crs_extension.isValid() or not capa.crs().isValid():
        raise _Rechazo("crs_invalido")
    try:
        zona = QgsCoordinateTransform(crs_extension, _wgs84(), QgsProject.instance()).transformBoundingBox(extension)
        bbox = [zona.xMinimum(), zona.yMinimum(), zona.xMaximum(), zona.yMaximum()]
        if zona.isEmpty() or not (-180 <= bbox[0] < bbox[2] <= 180 and -90 <= bbox[1] < bbox[3] <= 90) or zona.width() > 180:
            raise _Rechazo("raster_extension_invalida")
        paso = max(zona.width(), zona.height()) / 192
        ancho, alto = max(1, round(zona.width()/paso)), max(1, round(zona.height()/paso))
        src = gdal.Open(str(origen))
        if src is None or src.RasterCount != 1 or not src.GetProjection():
            raise _Rechazo("grid_error")
        banda = src.GetRasterBand(1)
        escala, offset = banda.GetScale(), banda.GetOffset()
        escala = 1 if escala is None else escala
        offset = 0 if offset is None else offset
        ds = gdal.Warp("", src, format="MEM", outputBounds=bbox, dstSRS="EPSG:4326",
                       width=ancho, height=alto, resampleAlg="near", outputType=gdal.GDT_Float64,
                       dstNodata=float("nan"), errorThreshold=0)
        import struct
        valores = []
        for (v,) in struct.iter_unpack("=d", ds.GetRasterBand(1).ReadRaster()):
            y = v * escala + offset
            valores.append(round(y, 6) if math.isfinite(y) else None)
        if not any(v is not None for v in valores):
            raise _Rechazo("raster_fuera_lienzo")
        return dict(bbox=bbox, width=ancho, height=alto, name=nombre, unit=unidad,
                    fuente=fuente, fecha=fecha, values=valores)
    except _Rechazo:
        raise
    except Exception:
        raise _Rechazo("grid_error") from None


def referencia_local(capa):
    from qgis.core import QgsVectorLayer, QgsRasterLayer
    if isinstance(capa, QgsRasterLayer):
        return raster_local(capa) is not None
    if not isinstance(capa, QgsVectorLayer):
        return False
    if capa.providerType() == "memory":
        return True
    ruta = capa.source().split("|")[0]
    return capa.providerType() == "ogr" and not ruta.startswith(("//", "\\\\")) and Path(ruta).is_file()


_COLGADOS = []  # trabajos cancelados sin bloquear; se conservan hasta que terminan


def _ejecutar_render(ajustes, segundos=TIEMPO_RENDER_S):
    """Renderiza ``ajustes`` con un tiempo máximo; no procesa la entrada del usuario mientras espera."""
    from qgis.core import QgsMapRendererSequentialJob
    from qgis.PyQt.QtCore import QEventLoop, QTimer

    trabajo = QgsMapRendererSequentialJob(ajustes)
    bucle, reloj = QEventLoop(), QTimer()
    reloj.setSingleShot(True)
    trabajo.finished.connect(bucle.quit)
    reloj.timeout.connect(bucle.quit)
    trabajo.start()
    if trabajo.isActive():
        reloj.start(int(segundos * 1000))
        bucle.exec(QEventLoop.ProcessEventsFlag.ExcludeUserInputEvents)
        reloj.stop()
    if trabajo.isActive():
        # Destruir un trabajo activo bloquearía QGIS: se cancela y se guarda hasta que acabe.
        _COLGADOS.append(trabajo)

        def soltar(trabajo=trabajo):
            if trabajo in _COLGADOS:
                _COLGADOS.remove(trabajo)

        trabajo.finished.connect(soltar)
        trabajo.cancelWithoutBlocking()
        raise _Rechazo("raster_error_render", "tiempo agotado")
    imagen = trabajo.renderedImage()
    if imagen.isNull() or trabajo.errors():
        raise _Rechazo("raster_error_render")
    return imagen


def _render_mapa(capa, extras, rect, ancho, alto):
    """Renderiza ``capa`` sobre ``extras`` en ``rect`` (EPSG:4326) a ``ancho``×``alto`` px.

    Devuelve ``(QImage, extensión visible)``.
    """
    from qgis.core import Qgis, QgsMapSettings, QgsProject
    from qgis.PyQt.QtCore import QSize
    from qgis.PyQt.QtGui import QColor

    ajustes = QgsMapSettings()
    ajustes.setLayers([x for x in extras if x.id() != capa.id()] + [capa])
    ajustes.setDestinationCrs(_wgs84())
    ajustes.setTransformContext(QgsProject.instance().transformContext())
    ajustes.setOutputSize(QSize(ancho, alto))
    ajustes.setExtent(rect)
    ajustes.setRotation(0)  # norte arriba
    ajustes.setBackgroundColor(QColor(255, 255, 255))
    ajustes.setFlag(Qgis.MapSettingsFlag.DrawLabeling, False)
    ajustes.setFlag(Qgis.MapSettingsFlag.Antialiasing, True)
    imagen = _ejecutar_render(ajustes)
    if imagen.width() != ancho or imagen.height() != alto:
        raise _Rechazo("raster_error_render")
    return imagen, ajustes.visibleExtent()


def _bbox(visible):
    # QGIS may expand the canvas to fit the pixel aspect ratio. Clipping the
    # coordinates alone would then shift the image relative to observations.
    if (visible.xMinimum() < -180 - 1e-9 or visible.xMaximum() > 180 + 1e-9 or
            visible.yMinimum() < -90 - 1e-9 or visible.yMaximum() > 90 + 1e-9):
        raise _Rechazo("raster_extension_invalida", "Acerca la vista para que el fondo no cruce el límite geográfico.")
    return [max(-180.0, visible.xMinimum()), max(-90.0, visible.yMinimum()),
            min(180.0, visible.xMaximum()), min(90.0, visible.yMaximum())]


def _zona_render(capa, extension, crs_extension):
    """Extensión del lienzo en EPSG:4326, recortada al mundo y con la capa visible."""
    from qgis.core import QgsCoordinateTransform, QgsCsException, QgsProject, QgsRectangle

    if not crs_extension.isValid() or not capa.crs().isValid():
        raise _Rechazo("crs_invalido")
    proyecto = QgsProject.instance()
    wgs84 = _wgs84()
    try:
        zona = QgsCoordinateTransform(crs_extension, wgs84, proyecto).transformBoundingBox(extension)
        zona_raster = QgsCoordinateTransform(capa.crs(), wgs84, proyecto).transformBoundingBox(capa.extent())
    except QgsCsException:
        raise _Rechazo("reproyeccion_fallida") from None
    zona = zona.intersect(QgsRectangle(-180, -90, 180, 90))
    if zona.isEmpty() or zona.width() <= 0 or zona.height() <= 0 or not zona.intersects(zona_raster):
        raise _Rechazo("raster_fuera_lienzo")
    return zona


def renderizar_raster(capa, extension, crs_extension, extras=()):
    """Renderiza el fondo y las referencias en la ``extension`` dada, reproyectada a EPSG:4326 y norte arriba.

    Devuelve ``(QImage, bbox)`` con bbox [oeste, sur, este, norte] exacto de la imagen.
    """
    zona = _zona_render(capa, extension, crs_extension)
    proporcion = zona.width() / zona.height()
    if proporcion >= 1:
        ancho, alto = MAX_LADO_PX, max(1, round(MAX_LADO_PX / proporcion))
    else:
        ancho, alto = max(1, round(MAX_LADO_PX * proporcion)), MAX_LADO_PX
    imagen, visible = _render_mapa(capa, list(extras), zona, ancho, alto)
    return imagen, _bbox(visible)


def detalle_nativo(capas, zona):
    """Píxeles nativos ``(x, y)`` que caben en ``zona`` (EPSG:4326) según el raster más fino.

    Se mide el tamaño de un píxel nativo en el centro de la zona, sin ampliar la zona.
    Devuelve ``None`` si ninguna capa es raster con resolución válida.
    """
    from qgis.core import QgsCoordinateTransform, QgsCsException, QgsPointXY, QgsProject, QgsRasterLayer

    mejor = None
    centro = zona.center()
    for capa in capas:
        if not isinstance(capa, QgsRasterLayer) or not capa.crs().isValid():
            continue
        ux, uy = capa.rasterUnitsPerPixelX(), capa.rasterUnitsPerPixelY()
        if not (math.isfinite(ux) and math.isfinite(uy) and ux > 0 and uy > 0):
            continue
        try:
            a_capa = QgsCoordinateTransform(_wgs84(), capa.crs(), QgsProject.instance())
            a_wgs = QgsCoordinateTransform(capa.crs(), _wgs84(), QgsProject.instance())
            c = a_capa.transform(QgsPointXY(centro))
            p0 = a_wgs.transform(c)
            px = a_wgs.transform(QgsPointXY(c.x() + ux, c.y()))
            py = a_wgs.transform(QgsPointXY(c.x(), c.y() + uy))
        except QgsCsException:
            continue
        gx = math.hypot(px.x() - p0.x(), px.y() - p0.y())  # grados por píxel nativo (lado conservador)
        gy = math.hypot(py.x() - p0.x(), py.y() - p0.y())
        if not (math.isfinite(gx) and math.isfinite(gy) and gx > 0 and gy > 0):
            continue
        dx, dy = zona.width() / gx, zona.height() / gy
        mejor = (dx, dy) if mejor is None else (max(mejor[0], dx), max(mejor[1], dy))
    return mejor


def _generar_niveles(capa, extras, visible, tamanos, base):
    """Renderiza cada nivel por franjas y codifica sus teselas en todas las calidades.

    Una calidad se abandona en cuanto supera 10 MiB; si ninguna cabe, si se agota el tiempo
    o falla el renderizado, se conservan los niveles completos anteriores.
    Devuelve ``(niveles, nota)``.
    """
    from qgis.core import QgsRectangle

    inicio = time.monotonic()
    acumulado = {q: base[q] + longitud_teselas([]) for q in base}
    niveles, nota = [], ""
    for ancho, alto in tamanos:
        datos = {q: [] for q in acumulado if acumulado[q] <= MAX_BYTES}
        if not datos:
            nota = NOTAS_TESELAS["tamano"]
            break
        for q in datos:
            acumulado[q] += len('{"ancho":%d,"alto":%d,"datos":[]},' % (ancho, alto))
        dy = visible.height() / alto
        try:
            for y0, h in franjas_teselas(ancho, alto):
                if time.monotonic() - inicio > TIEMPO_MAX_TESELAS:
                    raise _Rechazo("raster_error_render", "tiempo agotado")
                rect = QgsRectangle(visible.xMinimum(), visible.yMaximum() - (y0 + h) * dy,
                                    visible.xMaximum(), visible.yMaximum() - y0 * dy)
                franja, _ = _render_mapa(capa, extras, rect, ancho, h)
                for x, y, w, t in rejilla_teselas(ancho, alto):
                    if not y0 <= y < y0 + h:
                        continue
                    trozo = franja.copy(x, y - y0, w, t)
                    for q in list(datos):
                        jpeg = _jpeg(trozo, q)
                        datos[q].append(jpeg)
                        acumulado[q] += 4 * ((len(jpeg) + 2) // 3) + 3
                        if acumulado[q] > MAX_BYTES:
                            del datos[q]
                    if not datos:
                        raise _Rechazo("limite_tamano")
                del franja
        except _Rechazo as rechazo:
            nota = NOTAS_TESELAS["tamano" if rechazo.codigo == "limite_tamano" else
                                 "tiempo" if rechazo.detalle == "tiempo agotado" else "error"]
            break
        except MemoryError:
            nota = NOTAS_TESELAS["memoria"]
            break
        niveles.append({"ancho": ancho, "alto": alto, "datos": datos})
    return niveles, nota


def _exportar_teselas(ruta, lineas, puntos, matriz, capa, extras, extension, crs_extension, fuente, fecha):
    """Exporta con vista previa y teselas. Devuelve ``(Resultado | None, nota)``; ``None``
    indica que no hay teselas útiles y debe usarse la exportación normal."""
    zona = _zona_render(capa, extension, crs_extension)
    detalle = detalle_nativo([capa] + extras, zona)
    if detalle is None:
        return None, NOTAS_TESELAS["sin_raster"]
    vista, tamanos = planificar_teselas(detalle[0], detalle[1], zona.width(), zona.height())
    if not tamanos:
        return None, NOTAS_TESELAS["sin_detalle"]
    imagen, visible = _render_mapa(capa, extras, zona, *vista)
    bbox = _bbox(visible)
    vistas, base = {}, {}
    for calidad in CALIDADES_JPEG:
        vistas[calidad] = _jpeg(imagen, calidad)
        raster = {"bbox": bbox, "jpeg": vistas[calidad], "fuente": fuente, "fecha": fecha}
        plan_base, resultado = construir_plan(lineas, puntos, raster, matriz)
        if not resultado.ok:
            return resultado, ""
        base[calidad] = len(serializar_plan(plan_base))
    del imagen, plan_base
    # Los niveles cubren la extensión visible exacta de la vista previa (misma rejilla de píxeles).
    niveles, nota = _generar_niveles(capa, extras, visible, tamanos, base)
    eleccion = elegir_teselas(base, niveles)
    if eleccion is None:
        return None, NOTAS_TESELAS["no_caben"]
    n, calidad = eleccion
    teselas = [(nivel["ancho"], nivel["alto"], nivel["datos"][calidad]) for nivel in niveles[:n]]
    del niveles
    raster = {"bbox": bbox, "jpeg": vistas[calidad], "fuente": fuente, "fecha": fecha}
    resultado = escribir_plan(ruta, lineas, puntos, raster, matriz, teselas)
    if resultado.ok and n < len(tamanos):
        resultado.mensaje += " " + (nota or NOTAS_TESELAS["tamano"])
    return resultado, ""


def _jpeg(imagen, calidad):
    from qgis.PyQt.QtCore import QBuffer, QByteArray, QIODevice
    from qgis.PyQt.QtGui import QImage

    datos = QByteArray()
    salida = QBuffer(datos)
    salida.open(QIODevice.OpenModeFlag.WriteOnly)
    correcto = imagen.convertToFormat(QImage.Format.Format_RGB32).save(salida, "JPG", calidad)
    salida.close()
    if not correcto:
        raise _Rechazo("raster_error_render")
    return datos.data()


def exportar_desde_qgis(ruta, capa_lineas=None, capa_puntos=None, capa_raster=None, fuente="", fecha="",
                        extension=None, crs_extension=None, extras=(), grid=None, grid_name="", grid_unit="",
                        teselas=False):
    """Lee las capas, renderiza el raster (si hay) y escribe el plan. Devuelve un ``Resultado``.

    ``extension``/``crs_extension``: extensión del lienzo (QgsRectangle) y su SRC.
    Si el archivo supera 10 MiB se reintenta con menor calidad JPEG.
    ``teselas``: añade ``estratoTeselas`` con el detalle nativo del raster (vista previa de
    hasta 512 px). Si no aporta detalle o no cabe, se exporta como sin teselas y se avisa.
    """
    try:
        lineas = leer_capa(capa_lineas, True)
        puntos = leer_capa(capa_puntos, False)
        extras = list(extras or ())
        if capa_raster is None and not extras and grid is None:
            return escribir_plan(ruta, lineas, puntos)
        fuente, fecha = validar_credito(fuente, fecha)
        matriz = None if grid is None else muestrear_grid(grid, extension, crs_extension, grid_name, grid_unit, fuente, fecha)
        if capa_raster is None and not extras:
            return escribir_plan(ruta, lineas, puntos, grid=matriz)
        if capa_raster is None:
            capa_raster = extras.pop()
        if any(not referencia_local(c) for c in extras + [capa_raster]):
            raise _Rechazo("raster_no_local")
        nota = ""
        if teselas:
            resultado, nota = _exportar_teselas(ruta, lineas, puntos, matriz, capa_raster, extras,
                                                extension, crs_extension, fuente, fecha)
            if resultado is not None:
                return resultado
        imagen, bbox = renderizar_raster(capa_raster, extension, crs_extension, extras)
        resultado = None
        for calidad in CALIDADES_JPEG:
            raster = {"bbox": bbox, "jpeg": _jpeg(imagen, calidad), "fuente": fuente, "fecha": fecha}
            resultado = escribir_plan(ruta, lineas, puntos, raster, matriz)
            if resultado.codigo != "limite_tamano":
                break
        if resultado.ok and nota:
            resultado.mensaje += " " + nota
        return resultado
    except _Rechazo as rechazo:
        return _fallo(rechazo.codigo, rechazo.detalle)


def exportar_plan_campo(iface):
    """Acción «Exportar plan de campo…»: diálogo, archivo de destino y exportación.

    Devuelve el ``Resultado`` o ``None`` si se cancela.
    """
    from qgis.core import QgsProject, QgsRasterLayer, QgsRectangle, QgsSettings
    from qgis.gui import QgsMapLayerComboBox
    from qgis.PyQt.QtCore import Qt
    from qgis.PyQt.QtWidgets import (QApplication, QCheckBox, QDialog, QDialogButtonBox, QFileDialog, QFormLayout,
                                     QLabel, QLineEdit, QMessageBox, QVBoxLayout, QListWidget, QListWidgetItem)

    ventana = iface.mainWindow()
    dialogo = QDialog(ventana)
    dialogo.setWindowTitle("Exportar plan de campo")
    dialogo.setMinimumWidth(560)
    no_locales = [capa for capa in QgsProject.instance().mapLayers().values()
                  if isinstance(capa, QgsRasterLayer) and raster_local(capa) is None]

    def selector(filtro, excluidas=()):
        combo = QgsMapLayerComboBox(dialogo)
        combo.setFilters(_filtro_capas(filtro))
        try:
            combo.setAllowEmptyLayer(True, "(ninguna)")
        except TypeError:
            combo.setAllowEmptyLayer(True)
        if excluidas:
            combo.setExceptedLayerList(list(excluidas))
        combo.setLayer(None)
        return combo

    combo_lineas = selector("LineLayer")
    combo_puntos = selector("PointLayer")
    combo_raster = selector("RasterLayer", no_locales)
    combo_grid = selector("RasterLayer", no_locales + [x for x in QgsProject.instance().mapLayers().values()
                           if isinstance(x, QgsRasterLayer) and x.bandCount() != 1])
    nombre_grid, unidad = QLineEdit(dialogo), QLineEdit(dialogo)
    nombre_grid.setMaxLength(80)
    nombre_grid.setPlaceholderText("Ej. Altura de superficie")
    unidad.setMaxLength(20)
    unidad.setPlaceholderText("Ej. m")
    capas = [x for x in QgsProject.instance().layerTreeRoot().layerOrder() if referencia_local(x)]
    referencias = QListWidget(dialogo)
    referencias.setMaximumHeight(90)
    for capa in capas:
        item = QListWidgetItem(capa.name(), referencias)
        item.setCheckState(Qt.CheckState.Unchecked)

    def seleccion():
        return [capa for i, capa in enumerate(capas) if referencias.item(i).checkState() == Qt.CheckState.Checked]

    campo_fuente = QLineEdit(dialogo)
    campo_fuente.setMaxLength(MAX_TEXTO)
    campo_fuente.setPlaceholderText("Ej.: Ortofoto institucional 2023, uso autorizado")
    campo_fecha = QLineEdit(dialogo)
    campo_fecha.setMaxLength(10)
    campo_fecha.setPlaceholderText("AAAA-MM-DD")
    combo_raster.setToolTip(AYUDA_RASTER)
    casilla_teselas = QCheckBox("Añadir teselas para ver más detalle sin señal (máx. 10 MiB)", dialogo)
    casilla_teselas.setToolTip("Vista previa de hasta 512 px y niveles que duplican el detalle, sin superar "
                               "la resolución nativa de la imagen ni 8192 px.")

    formulario = QFormLayout()
    formulario.addRow("Rutas (capa lineal):", combo_lineas)
    formulario.addRow("Puntos:", combo_puntos)
    formulario.addRow("Imagen raster local:", combo_raster)
    if capas:
        formulario.addRow("Superponer en el fondo:", referencias)
    formulario.addRow("Cálculos (una banda):", combo_grid)
    formulario.addRow("Variable:", nombre_grid)
    formulario.addRow("Unidad:", unidad)
    formulario.addRow("Créditos de las capas:", campo_fuente)
    formulario.addRow("Fecha de la imagen:", campo_fecha)
    formulario.addRow("Detalle:", casilla_teselas)
    ayuda = QLabel("El fondo combina las capas marcadas en el orden del proyecto y sin etiquetas. "
                   "La vista fija el recorte. La capa de cálculo conserva valores de una banda "
                   "en una malla de hasta 192 × 192 celdas. Indica la fecha de referencia y todas las fuentes.", dialogo)
    ayuda.setWordWrap(True)
    aviso = QLabel(AVISO_PRIVACIDAD, dialogo)
    aviso.setWordWrap(True)
    acepto = QCheckBox("Entiendo el aviso y compartiré el plan solo con personas autorizadas.", dialogo)
    botones = QDialogButtonBox(QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel, dialogo)
    boton_exportar = botones.button(QDialogButtonBox.StandardButton.Ok)
    boton_exportar.setText("Exportar…")
    boton_exportar.setEnabled(False)
    acepto.toggled.connect(boton_exportar.setEnabled)

    disposicion = QVBoxLayout(dialogo)
    disposicion.addLayout(formulario)
    disposicion.addWidget(ayuda)
    disposicion.addWidget(aviso)
    disposicion.addWidget(acepto)
    disposicion.addWidget(botones)

    def actualizar_raster(*_):
        hay_grid = combo_grid.currentLayer() is not None
        nombre_grid.setEnabled(hay_grid)
        unidad.setEnabled(hay_grid)
        activo = combo_raster.currentLayer() is not None or hay_grid or bool(seleccion())
        campo_fuente.setEnabled(activo)
        campo_fecha.setEnabled(activo)
        casilla_teselas.setEnabled(combo_raster.currentLayer() is not None or
                                    any(isinstance(capa, QgsRasterLayer) for capa in seleccion()))

    def aceptar():
        # «is not None»: una capa vectorial vacía es falsa en PyQGIS.
        if all(combo.currentLayer() is None for combo in (combo_lineas, combo_puntos, combo_raster, combo_grid)) and not seleccion():
            QMessageBox.warning(dialogo, TITULO, MENSAJES["sin_contenido"])
            return
        if combo_grid.currentLayer() is not None and not (nombre_grid.text().strip() and unidad.text().strip()):
            QMessageBox.warning(dialogo, TITULO, MENSAJES["grid_nombre"])
            return
        if campo_fuente.isEnabled():
            try:
                validar_credito(campo_fuente.text(), campo_fecha.text())
            except _Rechazo as rechazo:
                QMessageBox.warning(dialogo, TITULO, MENSAJES[rechazo.codigo])
                return
        dialogo.accept()

    combo_grid.layerChanged.connect(actualizar_raster)
    referencias.itemChanged.connect(actualizar_raster)
    combo_raster.layerChanged.connect(actualizar_raster)
    actualizar_raster()
    botones.accepted.connect(aceptar)
    botones.rejected.connect(dialogo.reject)

    aceptado = dialogo.exec()
    capa_lineas = combo_lineas.currentLayer()
    capa_puntos = combo_puntos.currentLayer()
    capa_raster = combo_raster.currentLayer()
    extras, grid, nombre, unidades = seleccion(), combo_grid.currentLayer(), nombre_grid.text(), unidad.text()
    fuente, fecha = campo_fuente.text(), campo_fecha.text()
    teselas = casilla_teselas.isEnabled() and casilla_teselas.isChecked()
    dialogo.deleteLater()
    if not aceptado:
        return None

    ajustes = QgsSettings()
    carpeta = ajustes.value(AJUSTE_CARPETA, "", type=str)
    sugerido = str(Path(carpeta) / ARCHIVO_SUGERIDO) if carpeta and Path(carpeta).is_dir() else ARCHIVO_SUGERIDO
    ruta, _ = QFileDialog.getSaveFileName(ventana, "Guardar plan de campo", sugerido, "Plan de campo GeoJSON (*.geojson)")
    if not ruta:
        return None
    if Path(ruta).suffix.lower() != ".geojson":
        ruta += ".geojson"
        if Path(ruta).exists():
            respuesta = QMessageBox.question(ventana, TITULO, f"{Path(ruta).name} ya existe. ¿Quieres reemplazarlo?")
            if respuesta != QMessageBox.StandardButton.Yes:
                return None

    lienzo = iface.mapCanvas().mapSettings()
    extension = QgsRectangle(lienzo.visiblePolygon().boundingRect())  # cubre también un lienzo rotado
    QApplication.setOverrideCursor(Qt.CursorShape.WaitCursor)
    try:
        resultado = exportar_desde_qgis(ruta, capa_lineas, capa_puntos, capa_raster, fuente, fecha,
                                        extension, lienzo.destinationCrs(), extras, grid, nombre, unidades,
                                        teselas=teselas)
    except Exception as exc:  # error imprevisto de QGIS: se informa sin cerrar QGIS
        resultado = _fallo("error_inesperado", str(exc))
    finally:
        QApplication.restoreOverrideCursor()

    if resultado.ok:
        ajustes.setValue(AJUSTE_CARPETA, str(Path(ruta).parent))
        iface.messageBar().pushSuccess(TITULO, f"{resultado.mensaje} {Path(ruta).name} ({resultado.tamano / 1048576:.2f} MiB)")
    else:
        QMessageBox.warning(ventana, TITULO, f"{resultado.mensaje}\n\nCódigo: {resultado.codigo}")
    return resultado
