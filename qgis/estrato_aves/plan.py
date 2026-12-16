"""Plan de campo offline de Estrato Aves.

La primera mitad del módulo (``construir_plan``, ``escribir_plan`` y ayudantes) solo
usa la biblioteca estándar: se puede importar y probar sin QGIS ni interfaz gráfica.
La segunda mitad lee capas de QGIS, renderiza el raster y muestra el diálogo; importa
QGIS dentro de cada función para no romper ese uso sin QGIS.

Formato: GeoJSON UTF-8 (``FeatureCollection``) con ``LineString`` (propiedad
``recorrido``) y ``Point`` (propiedad ``punto``) en EPSG:4326, más un miembro raíz
opcional ``estratoRaster`` para el fondo y ``estratoGrid`` para valores físicos.
"""

import base64
import json
import math
import os
import re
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
    "extension_archivo": "El archivo debe terminar en .geojson.",
    "permiso_denegado": "No hay permiso para escribir el archivo (carpeta protegida o archivo abierto en otro programa).",
    "error_escritura": "No se pudo escribir el archivo.",
    "error_inesperado": "Error inesperado al exportar.",
}

AYUDA_RASTER = (
    "Carga una imagen local (GeoTIFF, JPG/PNG georreferenciado u otro "
    "archivo) que tengas autorización para usar y redistribuir al equipo. No se admiten WMS, XYZ ni "
    "teselas en línea: no se descarga nada. Encuadra en el lienzo solo la zona de trabajo. Se exporta "
    "únicamente esa capa, en la extensión actual del lienzo reproyectada a EPSG:4326, con el norte "
    f"arriba, como JPG de hasta {MAX_LADO_PX} px en el lado mayor, sin etiquetas, anotaciones ni otras "
    "capas. Cuanto más pequeña la zona, más detalle. El crédito/fuente y la fecha de la imagen son "
    "obligatorios."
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


def _construir(lineas, puntos, raster, grid=None):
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
    partes = ["1 ruta" if n_lineas == 1 else f"{n_lineas} rutas", "1 punto" if n_puntos == 1 else f"{n_puntos} puntos"] + (["imagen"] if raster is not None else []) + (["capa de cálculo"] if grid is not None else [])
    mensaje = "Plan de campo exportado: " + ", ".join(partes) + "."
    if omitidas:
        mensaje += f" Líneas sin longitud omitidas {omitidas}."
    return plan, Resultado(True, "ok", mensaje, lineas=n_lineas, puntos=n_puntos, vertices=vertices,
                           omitidas=omitidas, imagen=raster is not None)


def construir_plan(lineas=(), puntos=(), raster=None, grid=None):
    """Valida y arma el plan sin tocar disco.

    ``lineas``: iterable de ``(coordenadas, nombre)``, con coordenadas ``[(lon, lat), ...]``.
    ``puntos``: iterable de ``((lon, lat), nombre[, recorrido])``. ``nombre`` puede ser ``None``.
    ``raster``: ``None`` o dict con ``bbox`` [oeste, sur, este, norte], ``jpeg`` (bytes),
    ``fuente`` y ``fecha`` (AAAA-MM-DD). Todo en EPSG:4326.
    Devuelve ``(plan | None, Resultado)``.
    """
    try:
        return _construir(lineas, puntos, raster, grid)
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


def escribir_plan(ruta, lineas=(), puntos=(), raster=None, grid=None):
    """Construye el plan y lo escribe de forma atómica en ``ruta`` (.geojson).

    Nunca lanza por errores de validación o de escritura: devuelve un ``Resultado`` con
    ``ok=False`` y un ``codigo`` (p. ej. ``permiso_denegado``, ``limite_tamano``). Si falla,
    el archivo previo, si existía, queda intacto.
    """
    ruta = Path(ruta)
    if ruta.suffix.lower() != ".geojson":
        return _fallo("extension_archivo")
    plan, resultado = construir_plan(lineas, puntos, raster, grid)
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


def renderizar_raster(capa, extension, crs_extension, extras=()):
    """Renderiza el fondo y las referencias en la ``extension`` dada, reproyectada a EPSG:4326 y norte arriba.

    Devuelve ``(QImage, bbox)`` con bbox [oeste, sur, este, norte] exacto de la imagen.
    """
    from qgis.core import Qgis, QgsCoordinateTransform, QgsCsException, QgsMapRendererSequentialJob, QgsMapSettings, QgsProject, QgsRectangle
    from qgis.PyQt.QtCore import QSize
    from qgis.PyQt.QtGui import QColor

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

    proporcion = zona.width() / zona.height()
    if proporcion >= 1:
        ancho, alto = MAX_LADO_PX, max(1, round(MAX_LADO_PX / proporcion))
    else:
        ancho, alto = max(1, round(MAX_LADO_PX * proporcion)), MAX_LADO_PX

    ajustes = QgsMapSettings()
    ajustes.setLayers([x for x in extras if x.id() != capa.id()] + [capa])
    ajustes.setDestinationCrs(wgs84)
    ajustes.setTransformContext(proyecto.transformContext())
    ajustes.setOutputSize(QSize(ancho, alto))
    ajustes.setExtent(zona)
    ajustes.setRotation(0)  # norte arriba
    ajustes.setBackgroundColor(QColor(255, 255, 255))
    ajustes.setFlag(Qgis.MapSettingsFlag.DrawLabeling, False)
    ajustes.setFlag(Qgis.MapSettingsFlag.Antialiasing, True)
    trabajo = QgsMapRendererSequentialJob(ajustes)
    trabajo.start()
    trabajo.waitForFinished()
    imagen = trabajo.renderedImage()
    if imagen.isNull() or trabajo.errors():
        raise _Rechazo("raster_error_render")
    visible = ajustes.visibleExtent()
    bbox = [max(-180.0, visible.xMinimum()), max(-90.0, visible.yMinimum()),
            min(180.0, visible.xMaximum()), min(90.0, visible.yMaximum())]
    return imagen, bbox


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
                        extension=None, crs_extension=None, extras=(), grid=None, grid_name="", grid_unit=""):
    """Lee las capas, renderiza el raster (si hay) y escribe el plan. Devuelve un ``Resultado``.

    ``extension``/``crs_extension``: extensión del lienzo (QgsRectangle) y su SRC.
    Si el archivo supera 10 MiB se reintenta con menor calidad JPEG.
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
        imagen, bbox = renderizar_raster(capa_raster, extension, crs_extension, extras)
        resultado = None
        for calidad in CALIDADES_JPEG:
            raster = {"bbox": bbox, "jpeg": _jpeg(imagen, calidad), "fuente": fuente, "fecha": fecha}
            resultado = escribir_plan(ruta, lineas, puntos, raster, matriz)
            if resultado.codigo != "limite_tamano":
                break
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
                                        extension, lienzo.destinationCrs(), extras, grid, nombre, unidades)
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
