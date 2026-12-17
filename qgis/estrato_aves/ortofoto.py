"""Ortofoto offline de Estrato Aves: exportación a teselas PNG en un archivo ``.eaves``.

Formato ``.eaves`` (enteros little endian):

* 8 bytes ASCII ``b"EAVES01\\n"``;
* ``uint32`` con la longitud en bytes de la cabecera JSON UTF-8 compacta;
* cabecera ``{"version": 1, "lado": 256, "bbox": [oeste, sur, este, norte], "fuente": str,
  "fecha": "AAAA-MM-DD", "niveles": [{"ancho": int, "alto": int, "bytes": [int, ...]}]}``
  con los niveles de menor a mayor y, en ``bytes``, el tamaño de cada PNG fila a fila;
* los PNG RGBA8 concatenados en ese mismo orden: niveles de menor a mayor y, dentro de cada
  nivel, teselas de oeste a este y de norte a sur, con las del borde recortadas (sin relleno).

Todos los niveles cubren el mismo bbox en EPSG:4326 (norte arriba). El último conserva la
resolución nativa del origen; cada nivel inferior mide ``ceil(siguiente / 2)`` y el primero
tiene como mucho 512 px en su lado mayor.

La primera mitad del módulo solo usa la biblioteca estándar: se importa y se prueba sin QGIS
ni GDAL. La segunda lee el raster con GDAL (``osgeo``), importado dentro de las funciones.
"""

import json
import math
import os
import re
import shutil
import struct
import zlib
from datetime import date
from pathlib import Path
from tempfile import NamedTemporaryFile

MAGIA = b"EAVES01\n"
VERSION = 1
LADO_TESELA = 256
MAX_NIVELES = 9
MAX_LADO_PRIMERO = 512
MAX_LADO_NIVEL = 65536
MAX_TESELAS = 65536
MAX_CABECERA = 2 * 1024 * 1024
MAX_PNG = 512 * 1024
MAX_TOTAL = 2 * 1024 * 1024 * 1024  # archivo completo
MAX_FUENTE = 250
CLAVES = ("version", "lado", "bbox", "fuente", "fecha", "niveles")
EXTENSIONES_ORIGEN = (".tif", ".tiff", ".jp2")
FECHA = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
FIRMA_PNG = b"\x89PNG\r\n\x1a\n"
BLOQUE_COPIA = 1024 * 1024


# --------------------------------------------------------------------------- núcleo sin GDAL

def _entero(valor):
    return isinstance(valor, int) and not isinstance(valor, bool)


def validar_fuente(fuente):
    """Crédito de la imagen en una línea (1 a 250 caracteres). Nunca se recorta: falla."""
    if not isinstance(fuente, str):
        raise ValueError("Indica la fuente de la imagen como texto.")
    texto = " ".join(re.sub(r"[\x00-\x1f\x7f]", " ", fuente).split())
    if not texto:
        raise ValueError("Indica la fuente o el crédito de la imagen.")
    if len(texto) > MAX_FUENTE:
        raise ValueError(f"La fuente admite hasta {MAX_FUENTE} caracteres (tiene {len(texto)}).")
    return texto


def validar_fecha(fecha):
    """Fecha de la imagen como ``AAAA-MM-DD`` (fecha real, no futura). Acepta ``date``."""
    if isinstance(fecha, date):
        fecha = date(fecha.year, fecha.month, fecha.day).isoformat()
    texto = fecha.strip() if isinstance(fecha, str) else ""
    try:
        valida = bool(FECHA.match(texto)) and date.fromisoformat(texto) <= date.today()
    except ValueError:
        valida = False
    if not valida:
        raise ValueError("Indica la fecha de la imagen como AAAA-MM-DD (fecha real, no futura).")
    return texto


def validar_bbox(bbox):
    """``[oeste, sur, este, norte]`` en EPSG:4326 como floats, o ``ValueError``."""
    try:
        caja = [float(valor) for valor in bbox]
    except (TypeError, ValueError):
        raise ValueError("La extensión en EPSG:4326 no es válida.") from None
    if len(caja) != 4 or not all(math.isfinite(valor) for valor in caja):
        raise ValueError("La extensión en EPSG:4326 no es válida.")
    oeste, sur, este, norte = caja
    if not (-180 <= oeste < este <= 180 and -90 <= sur < norte <= 90 and este - oeste <= 180):
        raise ValueError(f"La extensión en EPSG:4326 no es válida: {caja}.")
    return caja


def rejilla_teselas(ancho, alto, lado=LADO_TESELA):
    """Teselas ``(x, y, ancho, alto)`` de oeste a este y de norte a sur; bordes recortados."""
    return [(x, y, min(lado, ancho - x), min(lado, alto - y))
            for y in range(0, alto, lado) for x in range(0, ancho, lado)]


def contar_teselas(niveles, lado=LADO_TESELA):
    """Número total de teselas de ``[(ancho, alto), ...]``."""
    return sum(-(-ancho // lado) * -(-alto // lado) for ancho, alto in niveles)


def planificar_niveles(ancho, alto):
    """Tamaños ``[(ancho, alto), ...]`` de menor a mayor; el último es ``(ancho, alto)``.

    Cada nivel inferior mide ``ceil(siguiente / 2)`` y se añaden niveles hasta que el lado
    mayor del primero sea como mucho 512 px. Falla si se superan los límites del formato.
    """
    if not (_entero(ancho) and _entero(alto)) or min(ancho, alto) < 1:
        raise ValueError(f"Tamaño de imagen no válido: {ancho} × {alto} px.")
    if max(ancho, alto) > MAX_LADO_NIVEL:
        raise ValueError(f"A resolución nativa la imagen mediría {ancho} × {alto} px; el máximo es "
                         f"{MAX_LADO_NIVEL} px por lado. Recorta la zona antes de exportar.")
    niveles = [(ancho, alto)]
    while max(niveles[0]) > MAX_LADO_PRIMERO:
        w, h = niveles[0]
        niveles.insert(0, (-(-w // 2), -(-h // 2)))
    if len(niveles) > MAX_NIVELES:
        raise ValueError(f"Harían falta {len(niveles)} niveles; el máximo es {MAX_NIVELES}.")
    teselas = contar_teselas(niveles)
    if teselas > MAX_TESELAS:
        raise ValueError(f"Harían falta {teselas} teselas; el máximo es {MAX_TESELAS}. "
                         "Recorta la zona antes de exportar.")
    return niveles


def info_png(datos):
    """``(ancho, alto, profundidad, tipo_color)`` leído del IHDR de un PNG, o ``None``."""
    datos = bytes(datos[:33])
    if len(datos) < 33 or not datos.startswith(FIRMA_PNG) or datos[12:16] != b"IHDR":
        return None
    if struct.unpack(">I", datos[8:12])[0] != 13:
        return None
    return struct.unpack(">IIBB", datos[16:26])


def construir_cabecera(bbox, fuente, fecha, niveles, tamanos):
    """Cabecera ``.eaves`` (dict, con las claves en el orden del formato)."""
    return {
        "version": VERSION,
        "lado": LADO_TESELA,
        "bbox": list(bbox),
        "fuente": fuente,
        "fecha": fecha,
        "niveles": [{"ancho": ancho, "alto": alto, "bytes": list(lista)}
                    for (ancho, alto), lista in zip(niveles, tamanos)],
    }


def serializar_cabecera(cabecera):
    """JSON UTF-8 compacto, sin escapar acentos."""
    return json.dumps(cabecera, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")


def validar_cabecera(cabecera):
    """Comprueba una cabecera ``.eaves`` y devuelve la suma de bytes de todos sus PNG."""
    if not isinstance(cabecera, dict) or set(cabecera) != set(CLAVES):
        raise ValueError("La cabecera .eaves no tiene los campos esperados.")
    if not (_entero(cabecera["version"]) and cabecera["version"] == VERSION):
        raise ValueError("Versión de .eaves no admitida.")
    if not (_entero(cabecera["lado"]) and cabecera["lado"] == LADO_TESELA):
        raise ValueError(f"El lado de tesela debe ser {LADO_TESELA}.")
    validar_bbox(cabecera["bbox"])
    fuente = cabecera["fuente"]
    if not isinstance(fuente, str) or not 1 <= len(fuente) <= MAX_FUENTE:
        raise ValueError(f"La fuente debe tener entre 1 y {MAX_FUENTE} caracteres.")
    fecha = cabecera["fecha"]
    try:
        valida = isinstance(fecha, str) and bool(FECHA.match(fecha)) and bool(date.fromisoformat(fecha))
    except ValueError:
        valida = False
    if not valida:
        raise ValueError("La fecha debe ser AAAA-MM-DD.")
    niveles = cabecera["niveles"]
    if not isinstance(niveles, list) or not 1 <= len(niveles) <= MAX_NIVELES:
        raise ValueError(f"Debe haber entre 1 y {MAX_NIVELES} niveles.")
    total_teselas = total_bytes = 0
    previo = None
    for numero, nivel in enumerate(niveles, 1):
        if not isinstance(nivel, dict) or set(nivel) != {"ancho", "alto", "bytes"}:
            raise ValueError(f"El nivel {numero} no tiene los campos esperados.")
        ancho, alto, tamanos = nivel["ancho"], nivel["alto"], nivel["bytes"]
        if not (_entero(ancho) and _entero(alto) and 1 <= ancho <= MAX_LADO_NIVEL and 1 <= alto <= MAX_LADO_NIVEL):
            raise ValueError(f"Tamaño no válido en el nivel {numero}.")
        if numero == 1 and max(ancho, alto) > MAX_LADO_PRIMERO:
            raise ValueError(f"El primer nivel mide {ancho} × {alto} px; su lado mayor debe ser como mucho "
                             f"{MAX_LADO_PRIMERO} px.")
        if previo is not None and previo != (-(-ancho // 2), -(-alto // 2)):
            raise ValueError(f"El nivel {numero - 1} debe medir la mitad (redondeada hacia arriba) del nivel {numero}.")
        n = contar_teselas([(ancho, alto)])
        if not isinstance(tamanos, list) or len(tamanos) != n:
            raise ValueError(f"El nivel {numero} debe tener {n} tamaños de tesela.")
        if not all(_entero(t) and 1 <= t <= MAX_PNG for t in tamanos):
            raise ValueError(f"Tamaño de PNG no válido en el nivel {numero} (máximo {MAX_PNG} bytes).")
        total_teselas += n
        total_bytes += sum(tamanos)
        previo = (ancho, alto)
    if total_teselas > MAX_TESELAS:
        raise ValueError(f"El archivo tendría {total_teselas} teselas; el máximo es {MAX_TESELAS}.")
    return total_bytes


def _ruta(valor, para):
    if not isinstance(valor, (str, os.PathLike)):
        raise ValueError(f"La ruta de {para} debe ser str o Path.")
    texto = os.fspath(valor)
    if not isinstance(texto, str) or not texto.strip():
        raise ValueError(f"Indica la ruta de {para}.")
    return Path(texto)


def _ruta_destino(ruta):
    ruta = _ruta(ruta, "destino")
    if ruta.suffix.lower() != ".eaves":
        raise ValueError("El archivo de destino debe terminar en .eaves.")
    if not ruta.parent.is_dir():
        raise ValueError(f"No existe la carpeta de destino: {ruta.parent}")
    if ruta.is_dir():
        raise ValueError(f"El destino es una carpeta: {ruta}")
    return ruta


def _ruta_origen(origen):
    texto = os.fspath(origen) if isinstance(origen, (str, os.PathLike)) else origen
    if isinstance(texto, str) and texto.replace("\\", "/").lower().startswith("/vsi"):
        raise ValueError("El origen debe ser un archivo local (no se admiten rutas /vsi).")
    origen = _ruta(origen, "origen")
    if origen.suffix.lower() not in EXTENSIONES_ORIGEN:
        raise ValueError("El origen debe ser un GeoTIFF (.tif, .tiff) o JPEG 2000 (.jp2) local.")
    if not origen.is_file():
        raise ValueError(f"No existe el archivo de origen: {origen}")
    return origen


def _avisar(progreso, hechas, total):
    if progreso is not None and progreso(hechas, total) is False:
        raise ValueError("Exportación cancelada.")


def _borrar(ruta):
    if ruta is not None:
        try:
            ruta.unlink()
        except OSError:
            pass


def escribir_eaves(ruta, bbox, fuente, fecha, niveles, teselas, *, progreso=None):
    """Escribe un ``.eaves`` de forma atómica y devuelve su cabecera (dict).

    ``niveles``: ``[(ancho, alto), ...]`` de menor a mayor (ver ``planificar_niveles``).
    ``teselas(indice_nivel, x, y, ancho, alto)`` devuelve los bytes PNG RGBA8 de cada tesela;
    se pide en el orden del archivo. Los PNG se vuelcan a un temporal de la misma carpeta (no
    se guardan en memoria) y después se arma el archivo final, que sustituye a ``ruta`` solo si
    todo fue bien. ``progreso(hechas, total)`` puede devolver ``False`` para cancelar.
    """
    ruta = _ruta_destino(ruta)
    bbox = validar_bbox(bbox)
    fuente = validar_fuente(fuente)
    fecha = validar_fecha(fecha)
    if progreso is not None and not callable(progreso):
        raise ValueError("progreso debe ser una función callback(hechas, total).")
    try:
        niveles = [(ancho, alto) for ancho, alto in niveles]
    except (TypeError, ValueError):
        raise ValueError("Los niveles deben ser pares (ancho, alto).") from None
    if (not 1 <= len(niveles) <= MAX_NIVELES or
            any(not _entero(a) or not 1 <= a <= MAX_LADO_NIVEL for par in niveles for a in par) or
            contar_teselas(niveles) > MAX_TESELAS):
        raise ValueError("Dimensiones de la pirámide fuera del límite.")
    # Comprueba niveles y límites antes de generar nada (tamaños provisionales de 1 byte).
    validar_cabecera(construir_cabecera(bbox, fuente, fecha, niveles,
                                        [[1] * contar_teselas([nivel]) for nivel in niveles]))
    total = contar_teselas(niveles)
    datos_tmp = final_tmp = None
    try:
        _avisar(progreso, 0, total)
        tamanos, hechas = [], 0
        acumulado = len(MAGIA) + 4
        with NamedTemporaryFile("w+b", dir=ruta.parent, prefix=".eaves_", suffix=".datos", delete=False) as datos:
            datos_tmp = Path(datos.name)
            for indice, (ancho, alto) in enumerate(niveles):
                lista = []
                for x, y, w, h in rejilla_teselas(ancho, alto):
                    png = teselas(indice, x, y, w, h)
                    png = bytes(png) if isinstance(png, (bytes, bytearray, memoryview)) else b""
                    if info_png(png) != (w, h, 8, 6):
                        raise ValueError(f"La tesela ({x}, {y}) del nivel {indice + 1} no es un PNG RGBA8 "
                                         f"de {w} × {h} px.")
                    if len(png) > MAX_PNG:
                        raise ValueError(f"La tesela ({x}, {y}) del nivel {indice + 1} ocupa {len(png)} bytes; "
                                         f"el máximo es {MAX_PNG}.")
                    acumulado += len(png)
                    if acumulado > MAX_TOTAL:
                        raise ValueError("El archivo superaría 2 GiB. Recorta la zona antes de exportar.")
                    datos.write(png)
                    lista.append(len(png))
                    hechas += 1
                    _avisar(progreso, hechas, total)
                tamanos.append(lista)
            cabecera = construir_cabecera(bbox, fuente, fecha, niveles, tamanos)
            validar_cabecera(cabecera)
            texto = serializar_cabecera(cabecera)
            if len(texto) > MAX_CABECERA:
                raise ValueError(f"La cabecera ocuparía {len(texto)} bytes; el máximo es {MAX_CABECERA}.")
            if acumulado + len(texto) > MAX_TOTAL:
                raise ValueError("El archivo superaría 2 GiB. Recorta la zona antes de exportar.")
            datos.seek(0)
            with NamedTemporaryFile("wb", dir=ruta.parent, prefix=".eaves_", suffix=".tmp", delete=False) as final:
                final_tmp = Path(final.name)
                final.write(MAGIA)
                final.write(struct.pack("<I", len(texto)))
                final.write(texto)
                shutil.copyfileobj(datos, final, BLOQUE_COPIA)
                final.flush()
                os.fsync(final.fileno())
        os.replace(final_tmp, ruta)
        final_tmp = None
        return cabecera
    except PermissionError:
        raise ValueError("No hay permiso para escribir el archivo (carpeta protegida o archivo abierto "
                         "en otro programa).") from None
    except OSError as exc:
        raise ValueError(f"No se pudo escribir el archivo: {exc.strerror or exc}") from None
    except MemoryError:
        raise ValueError("Memoria insuficiente para escribir el archivo.") from None
    finally:
        _borrar(datos_tmp)
        _borrar(final_tmp)


def leer_cabecera(ruta):
    """Lee y valida la cabecera de un ``.eaves``. Devuelve ``(cabecera, desplazamiento_png)``."""
    ruta = _ruta(ruta, "lectura")
    try:
        with open(ruta, "rb") as archivo:
            inicio = archivo.read(len(MAGIA) + 4)
            if len(inicio) != len(MAGIA) + 4 or inicio[:len(MAGIA)] != MAGIA:
                raise ValueError("No es un archivo .eaves válido.")
            (longitud,) = struct.unpack("<I", inicio[len(MAGIA):])
            if longitud > MAX_CABECERA:
                raise ValueError("La cabecera .eaves supera 2 MiB.")
            texto = archivo.read(longitud)
            tamano = os.fstat(archivo.fileno()).st_size
    except OSError as exc:
        raise ValueError(f"No se pudo leer el archivo: {exc.strerror or exc}") from None
    try:
        cabecera = json.loads(texto.decode("utf-8"))
    except ValueError:
        raise ValueError("La cabecera .eaves no es JSON UTF-8 válido.") from None
    total = validar_cabecera(cabecera)
    desplazamiento = len(MAGIA) + 4 + longitud
    if tamano != desplazamiento + total:
        raise ValueError("El tamaño del archivo no coincide con su cabecera.")
    if tamano > MAX_TOTAL:
        raise ValueError("El archivo supera 2 GiB.")
    return cabecera, desplazamiento


# --------------------------------------------------------------------------- lectura con GDAL

def _chunk(tag, data):
    return struct.pack(">I",len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag+data))


def _png(raw, w, h):
    if len(raw) != w*h*4:
        raise ValueError("No se pudo leer la cuadrícula completa.")
    rows = b"".join(b"\0"+raw[i:i+w*4] for i in range(0,len(raw),w*4))
    return (b"\x89PNG\r\n\x1a\n" + _chunk(b'IHDR',struct.pack(">IIBBBBB",w,h,8,6,0,0,0))
            + _chunk(b'IDAT', zlib.compress(rows, 3)) + _chunk(b'IEND',b''))


def _grid(ds):
    from osgeo import osr
    src = ds.GetSpatialRef().Clone()
    dst = osr.SpatialReference()
    dst.ImportFromEPSG(4326)
    for crs in (src,dst):
        crs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    tr = osr.CoordinateTransformation(src,dst)
    x,dx,rx,y,ry,dy = ds.GetGeoTransform()
    if dx<=0 or dy>=0 or rx or ry:
        raise ValueError("Orienta la imagen al norte antes de exportar.")
    right = x+dx*ds.RasterXSize
    bottom = y+dy*ds.RasterYSize
    box = tr.TransformBounds(x,bottom,right,y,41)
    w,s,e,n = box
    if not (-180<=w<e<=180 and -90<=s<n<=90 and e-w<=180):
        raise ValueError("Extensión geográfica inválida.")
    # Sample both local derivatives, including the rotation of UTM grid north.
    sx=sy=math.inf
    for a in (x,(x+right)/2,right-dx):
        for b in (y,(y+bottom)/2,bottom-dy):
            p = tr.TransformPoint(a,b)
            q = tr.TransformPoint(a+dx,b)
            r = tr.TransformPoint(a,b+dy)
            sx=min(sx,max(abs(q[0]-p[0]),abs(r[0]-p[0])))
            sy=min(sy,max(abs(q[1]-p[1]),abs(r[1]-p[1])))
    if not 0<min(sx,sy):
        raise ValueError("Resolución inválida.")
    dims = planificar_niveles(math.ceil((e-w)/sx-1e-6), math.ceil((n-s)/sy-1e-6))
    return box,dims


class _MosaicoLocal(str):
    """VRT temporal construido exclusivamente a partir de hojas ya verificadas."""


def exportar_ortofoto(ruta, origen, fuente, fecha, *, progreso=None):
    """Lee solo las ventanas necesarias de un ráster o de un mosaico local verificado."""
    from osgeo import gdal
    if isinstance(origen, _MosaicoLocal):
        drivers = ["VRT"]
    else:
        origen = _ruta_origen(origen)
        drivers = ["GTiff", "JP2OpenJPEG", "JP2ECW", "JP2MrSID", "JP2KAK"]
        if origen.suffix.lower() == ".jp2" and gdal.GetDriverByName("JP2OpenJPEG"):
            drivers = ["JP2OpenJPEG"]
    ds = gdal.OpenEx(str(origen), gdal.OF_RASTER, allowed_drivers=drivers)
    if not ds or not ds.GetSpatialRef() or ds.RasterCount not in (3, 4):
        raise ValueError("Elige una ortofoto RGB georreferenciada.")
    if any(ds.GetRasterBand(i).DataType != gdal.GDT_Byte for i in range(1, ds.RasterCount+1)):
        raise ValueError("Se requieren bandas de 8 bits.")
    if ds.RasterCount == 4 and ds.GetRasterBand(4).GetColorInterpretation() != gdal.GCI_AlphaBand:
        raise ValueError("Elige RGB o RGB con transparencia.")
    bbox, dims = _grid(ds)
    img, actual = None, -1

    def tesela(indice, x, y, tw, th):
        nonlocal img, actual
        if indice != actual:
            w, h = dims[indice]
            img = gdal.Warp("", ds, format="VRT", dstSRS="EPSG:4326", outputBounds=bbox,
                            width=w, height=h, resampleAlg="near", dstAlpha=True,
                            srcAlpha=ds.RasterCount == 4, errorThreshold=0, warpMemoryLimit=32)
            if not img or img.RasterCount != 4:
                raise ValueError("Falló la reproyección de la ortofoto.")
            actual = indice
        raw = img.ReadRaster(x, y, tw, th, band_list=[1, 2, 3, 4], buf_pixel_space=4,
                             buf_line_space=tw*4, buf_band_space=1)
        if raw is None:
            raise ValueError("No se pudo leer la ortofoto.")
        return _png(raw, tw, th)

    try:
        return escribir_eaves(ruta, bbox, fuente, fecha, dims, tesela, progreso=progreso)
    finally:
        img = ds = None
