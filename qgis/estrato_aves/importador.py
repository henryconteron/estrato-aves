"""Convert one Estrato Aves capture package into a persistent QGIS layer."""

import hashlib
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from osgeo import ogr
from datetime import datetime, timezone

from qgis.PyQt.QtCore import QDateTime, QLockFile, QVariant
from qgis.core import (
    QgsEditorWidgetSetup,
    QgsFeature,
    QgsField,
    QgsGeometry,
    QgsPointXY,
    QgsProject,
    QgsVectorFileWriter,
    QgsVectorLayer,
)
from qgis.gui import QgsExternalResourceWidget, QgsFileWidget


from .paquete import AGE_FIELDS, CODED_FIELDS, IDENTIFICATION_FIELDS, PACKAGE_LIMIT, PHOTOS, UUID, read_features


FIELDS = (
    ("uid", QVariant.String, "Código de ficha"),
    ("revision", QVariant.LongLong, "Revisión"),
    ("tipo", QVariant.String, "Tipo de ficha"),
    ("recorrido", QVariant.String, "Recorrido"),
    ("equipo", QVariant.String, "Equipo"),
    ("fecha_utc", QVariant.String, "Fecha y hora (UTC, texto)"),
    ("fecha", QVariant.DateTime, "Fecha y hora (instante UTC)"),
    ("visita", QVariant.String, "Visita"),
    ("punto", QVariant.String, "Punto"),
    ("observador", QVariant.String, "Código de quien observa"),
    ("actualizado_utc", QVariant.String, "Última edición (UTC)"),
    ("especie", QVariant.String, "Nombre común o grupo"),
    ("nombre_cientifico", QVariant.String, "Nombre científico"),
    ("certeza", QVariant.String, "Confianza declarada en campo"),
    ("deteccion", QVariant.String, "Detección"),
    ("identificacion", QVariant.String, "Referencia de identificación"),
    *((key, QVariant.String, label) for key, (label, _) in IDENTIFICATION_FIELDS.items()),
    ("cantidad", QVariant.Int, "Número de aves"),
    ("minutos", QVariant.Int, "Minutos en el punto"),
    ("precision_m", QVariant.Double, "Precisión GPS (m)"),
    ("altitud_m", QVariant.Double, "Altitud (m)"),
    ("precision_altitud_m", QVariant.Double, "Precisión de altitud (m)"),
    ("origen_coordenadas", QVariant.String, "Origen de las coordenadas"),
    ("lecturas_gps", QVariant.Int, "Lecturas GPS promediadas"),
    ("reservado", QVariant.Bool, "Ubicación reservada"),
    ("coordenada_generalizada", QVariant.Bool, "Coordenada generalizada"),
    ("archivada", QVariant.Bool, "Archivada (retirada de la campaña)"),
    ("version_app", QVariant.String, "Versión de la app"),
    ("protocolo", QVariant.String, CODED_FIELDS["protocolo"][0]),
    ("hora_inicio", QVariant.String, "Inicio de la salida (hora local)"),
    ("distancia_km", QVariant.Double, "Distancia recorrida (km)"),
    ("observadores", QVariant.Int, "Número de observadores"),
    *((key, QVariant.String, CODED_FIELDS[key][0]) for key in (
        "lista_completa", "visibilidad", "lluvia", "neblina", "nubosidad", "viento", "ruido", "distancia_ave",
        "minuto_conteo", "actividad", "direccion_vuelo", "altura_vuelo")),
    *((key, QVariant.Int, label) for key, label in AGE_FIELDS.items()),
    *((key, QVariant.String, CODED_FIELDS[key][0]) for key in ("sexo", "reproduccion", "marca")),
    ("codigo_marca", QVariant.String, "Color o código de la marca"),
    *((key, QVariant.String, CODED_FIELDS[key][0]) for key in ("tipo_sitio", "amenaza", "cobertura", "dosel", "perturbacion", "cambio_habitat")),
    ("notas", QVariant.String, "Notas de campo"),
    ("foto_1", QVariant.String, "Foto 1"),
    ("foto_2", QVariant.String, "Foto 2"),
    ("foto_3", QVariant.String, "Foto 3"),
    ("audio", QVariant.String, "Audio"),
)


def _value(name, props):
    if name == "fecha":
        stamp = datetime.fromisoformat(props["fecha_utc"].replace("Z", "+00:00")).astimezone(timezone.utc)
        return QDateTime.fromMSecsSinceEpoch(round(stamp.timestamp() * 1000)).toUTC()
    return props.get(name)


def _write_geopackage(rows, path):
    source = QgsVectorLayer("Point?crs=EPSG:4326", "Observaciones", "memory")
    provider = source.dataProvider()
    provider.addAttributes([QgsField(name, kind) for name, kind, _ in FIELDS])
    source.updateFields()
    features = []
    for point, props in rows:
        feature = QgsFeature(source.fields())
        feature.setGeometry(QgsGeometry.fromPointXY(QgsPointXY(*point)))
        feature.setAttributes([_value(name, props) for name, _, _ in FIELDS])
        features.append(feature)
    success, _ = provider.addFeatures(features)
    if not success:
        raise ValueError("QGIS no pudo construir la capa de observaciones.")
    source.updateExtents()
    options = QgsVectorFileWriter.SaveVectorOptions()
    options.driverName = "GPKG"
    options.fileEncoding = "UTF-8"
    options.layerName = "observaciones"
    result = QgsVectorFileWriter.writeAsVectorFormatV3(source, str(path), QgsProject.instance().transformContext(), options)
    if result[0] != QgsVectorFileWriter.NoError:
        raise ValueError("QGIS no pudo escribir el GeoPackage: " + str(result[1]))


def _configure(layer, path):
    """Set aliases, readable code labels and media viewers on an Estrato Aves layer."""
    layer.setCustomProperty("estrato_aves/field_audio", True)
    for name, _, label in FIELDS:
        idx = layer.fields().indexFromName(name)
        if idx < 0:
            continue
        layer.setFieldAlias(idx, label)
        if name in CODED_FIELDS:
            # Show readable labels in the attribute form while the GeoPackage keeps the stable codes.
            values = [{text: code} for code, text in CODED_FIELDS[name][1].items()]
            layer.setEditorWidgetSetup(idx, QgsEditorWidgetSetup("ValueMap", {"map": values}))
        if name in PHOTOS or name == "audio":
            viewer = QgsExternalResourceWidget.Image if name in PHOTOS else QgsExternalResourceWidget.Audio
            layer.setEditorWidgetSetup(idx, QgsEditorWidgetSetup("ExternalResource", {
                "DefaultRoot": str(path.parent),
                "RelativeStorage": int(QgsFileWidget.RelativeDefaultPath),
                "DocumentViewer": int(viewer),
                "FileWidget": True,
                "FileWidgetButton": False,
                "UseLink": True,
                "FullUrl": True,
            }))


def import_package(filename, parent, expected_digest=None):
    """Return the GeoPackage path and whether this same snapshot already existed."""
    parent = Path(parent).resolve()
    parent.mkdir(parents=True, exist_ok=True)
    with Path(filename).open("rb") as stream:
        if Path(filename).stat().st_size > PACKAGE_LIMIT:
            raise ValueError("El paquete supera 128 MB.")
        digest = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
        checksum = digest.hexdigest()
        if expected_digest is not None and checksum != expected_digest:
            raise ValueError("Drive todavía no entregó el contenido completo del paquete.")
        final = parent / f"EstratoAves_{checksum[:16]}"
        layer = final / "observaciones.gpkg"
        marker = final / ".paquete-sha256"

        with ZipFile(stream) as package:
            rows, media = read_features(package)
            if final.exists():
                if (marker.is_file() and marker.read_text(encoding="ascii") == checksum
                        and layer.is_file() and all((final / name).is_file() for name in media)):
                    return layer, True
                raise ValueError("Ya existe una carpeta con ese código y sus archivos están incompletos. Elige otra carpeta.")
            with TemporaryDirectory(prefix=".estrato-aves-", dir=parent) as working:
                staging = Path(working) / "paquete"
                staging.mkdir()
                for name in sorted(media):
                    target = staging / name
                    target.parent.mkdir(exist_ok=True)
                    with package.open(name) as source, target.open("xb") as output:
                        shutil.copyfileobj(source, output, 1024 * 1024)
                _write_geopackage(rows, staging / layer.name)
                (staging / marker.name).write_text(checksum, encoding="ascii")
                staging.rename(final)
    return layer, False


def merge_snapshot(snapshot, target):
    """Keep only the highest revision of each UID, including its media paths."""
    source = ogr.Open(str(snapshot))
    dest = ogr.Open(str(target), 1)
    if not source or not dest:
        raise ValueError("No se pudieron abrir las capas de la campaña.")
    layer = dest.GetLayerByName("observaciones")
    _upgrade_schema(layer)
    if dest.StartTransaction() != 0:
        raise ValueError("El GeoPackage está ocupado.")
    try:
        for row in source.GetLayerByName("observaciones"):
            uid = row.GetField("uid")
            if not UUID.fullmatch(uid or ""):
                raise ValueError("Una ficha tiene un código inválido.")
            layer.SetAttributeFilter(f"uid = '{uid}'")
            old = layer.GetNextFeature()
            if old and old.GetField("revision") >= row.GetField("revision"):
                continue
            item = ogr.Feature(layer.GetLayerDefn())
            item.SetFrom(row)
            for key in (*PHOTOS, "audio"):
                value = row.GetField(key)
                if value:
                    item.SetField(key, snapshot.parent.name + "/" + value)
            item.SetFID(old.GetFID() if old else -1)
            result = layer.SetFeature(item) if old else layer.CreateFeature(item)
            if result != 0:
                raise ValueError("No se pudo guardar la ficha actualizada.")
        if dest.CommitTransaction() != 0:
            raise ValueError("No se pudo confirmar la importación.")
    except Exception:
        dest.RollbackTransaction()
        raise


VISIBLE = '"archivada" IS NULL OR "archivada" = 0'
_OGR_TYPES = {QVariant.String: ogr.OFTString, QVariant.LongLong: ogr.OFTInteger64, QVariant.Int: ogr.OFTInteger,
              QVariant.Double: ogr.OFTReal, QVariant.Bool: ogr.OFTInteger, QVariant.DateTime: ogr.OFTDateTime}


def _upgrade_schema(layer):
    """Add the fields introduced in later versions to a campaign layer created earlier."""
    definition = layer.GetLayerDefn()
    for name, kind, _ in FIELDS:
        if definition.GetFieldIndex(name) < 0:
            field = ogr.FieldDefn(name, _OGR_TYPES[kind])
            if kind == QVariant.Bool:
                field.SetSubType(ogr.OFSTBoolean)
            if layer.CreateField(field) != 0:
                raise ValueError(f"No se pudo añadir el campo {name} a la capa de la campaña.")


def open_layer(snapshot):
    snapshot = Path(snapshot).resolve()
    parent = snapshot.parent.parent
    path = parent / "EstratoAves_cuaderno.gpkg"
    project = QgsProject.instance()
    lock = QLockFile(str(path) + ".lock")
    if not lock.tryLock(1000):
        raise ValueError("Otro proceso está actualizando la campaña.")
    previous_layers = []
    try:
        if not path.exists():
            with TemporaryDirectory(dir=parent) as working:
                temp = Path(working) / path.name
                _write_geopackage([], temp)
                ds = ogr.Open(str(temp), 1)
                ds.ExecuteSQL("CREATE UNIQUE INDEX estrato_uid ON observaciones(uid)")
                ds = None
                temp.rename(path)
        snapshots = {snapshot}
        for existing in project.mapLayers().values():
            origin = Path(existing.source().split("|")[0])
            if (origin.name == "observaciones.gpkg" and origin.parent.parent == parent
                    and (origin.parent / ".paquete-sha256").is_file()
                    and existing.customProperty("estrato_aves/field_audio", False)
                    and not existing.isEditable()):
                node = project.layerTreeRoot().findLayer(existing.id())
                if node and node.itemVisibilityChecked():
                    snapshots.add(origin)
                    previous_layers.append(node)
        for item in sorted(snapshots):
            merge_snapshot(item, path)
    finally:
        lock.unlock()
    source = str(path) + "|layername=observaciones"
    for node in previous_layers:
        node.setItemVisibilityChecked(False)
    for layer in project.mapLayers().values():
        if layer.source().split("|subset=")[0] == source:
            if not layer.subsetString():
                layer.setSubsetString(VISIBLE)
            layer.dataProvider().reloadData()
            layer.updateFields()
            _configure(layer, path)
            layer.updateExtents(True)
            layer.triggerRepaint()
            return layer
    layer = QgsVectorLayer(source, "Estrato Aves · " + parent.name, "ogr")
    if not layer.isValid():
        raise ValueError("QGIS no pudo abrir la capa del GeoPackage.")
    # Archived records stay in the file as a generalized tombstone, so an older revision
    # cannot bring them back, but the campaign layer hides them.
    layer.setSubsetString(VISIBLE)
    _configure(layer, path)
    project.addMapLayer(layer)
    return layer
