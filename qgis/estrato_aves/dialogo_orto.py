"""Export one local orthophoto or assemble adjacent sheets on a temporary grid."""
from contextlib import contextmanager
import math
from pathlib import Path
from tempfile import TemporaryDirectory


@contextmanager
def preparar_hojas(rutas, recorte=None):
    """Optional crop is the WGS84 extent of the canvas, west to east and south to north."""
    from osgeo import gdal, osr

    if not rutas:
        raise ValueError("Elige al menos una imagen.")
    imagenes = []
    for ruta in rutas:
        f = Path(ruta)
        if (str(ruta).lower().startswith(("/vsi", "//", "\\\\")) or
                f.suffix.lower() not in (".tiff", ".tif", ".jp2") or not f.is_file()):
            raise ValueError("Selecciona hojas locales GeoTIFF o JP2.")
        ds = gdal.OpenEx(str(f.resolve()), gdal.OF_RASTER | gdal.OF_READONLY,
                         allowed_drivers=["GTiff", "JP2OpenJPEG", "JP2ECW", "JP2MrSID", "JP2KAK"])
        if not ds or not ds.GetSpatialRef() or ds.RasterCount not in (3, 4):
            raise ValueError("Se requiere una imagen RGB o RGBA georreferenciada.")
        gt = ds.GetGeoTransform()
        if gt[1] <= 0 or gt[5] >= 0 or gt[2] or gt[4]:
            raise ValueError("Orienta todas las hojas al norte antes de exportar.")
        if any(ds.GetRasterBand(i).DataType != gdal.GDT_Byte for i in range(1, ds.RasterCount+1)):
            raise ValueError("Se necesitan bandas de 8 bits.")
        if ds.RasterCount == 4 and ds.GetRasterBand(4).GetColorInterpretation() != gdal.GCI_AlphaBand:
            raise ValueError("Selecciona solo RGB o RGB y transparencia. Se detectó una cuarta banda sin identificar.")
        if imagenes:
            first = imagenes[0]
            if (not first.GetSpatialRef().IsSame(ds.GetSpatialRef()) or
                    first.RasterCount != ds.RasterCount or
                    any(not math.isclose(first.GetGeoTransform()[i], gt[i], rel_tol=1e-6) for i in (1, 5))):
                raise ValueError("Para unir hojas usa la misma proyección, tamaño de píxel y bandas en todas.")
        imagenes.append(ds)
    if len(imagenes) == 1 and not recorte:
        yield str(Path(rutas[0]).resolve())
        return

    with TemporaryDirectory(prefix="estrato_") as temporal:
        archivo = Path(temporal) / "mosaico.vrt"
        mosaico = parte = None
        try:
            mosaico = gdal.BuildVRT(str(archivo), imagenes, strict=True,
                                    resolution="highest", addAlpha=imagenes[0].RasterCount == 3)
            if not mosaico:
                raise ValueError("No se pudieron combinar las hojas.")
            if recorte:
                src = osr.SpatialReference()
                src.ImportFromEPSG(4326)
                src.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
                dst = mosaico.GetSpatialRef().Clone()
                dst.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
                tr = osr.CoordinateTransformation(src, dst)
                west, south, east, north = tr.TransformBounds(*recorte, 21)
                x, dx, _, y, _, dy = mosaico.GetGeoTransform()
                x0, y0 = max(0, math.floor((west-x)/dx)), max(0, math.floor((north-y)/dy))
                x1 = min(mosaico.RasterXSize, math.ceil((east-x)/dx))
                y1 = min(mosaico.RasterYSize, math.ceil((south-y)/dy))
                if x1 <= x0 or y1 <= y0:
                    raise ValueError("Las hojas quedan fuera de la vista actual.")
                archivo = Path(temporal) / "recorte.vrt"
                mosaico.FlushCache()
                parte = gdal.Translate(str(archivo), mosaico, format="VRT", srcWin=[x0,y0,x1-x0,y1-y0])
                if not parte:
                    raise ValueError("No se pudo recortar la imagen.")
        finally:
            parte = mosaico = None
        from .ortofoto import _MosaicoLocal
        yield _MosaicoLocal(str(archivo))


def exportar_dialogo(iface):
    from qgis.PyQt.QtCore import Qt
    from qgis.PyQt.QtWidgets import (QCheckBox, QDialog, QDialogButtonBox, QFileDialog,
                                    QFormLayout, QLabel, QLineEdit, QMessageBox, QProgressDialog)
    from qgis.core import QgsCoordinateReferenceSystem, QgsCoordinateTransform, QgsProject
    from .ortofoto import exportar_ortofoto

    padre = iface.mainWindow()
    titulo = "Exportar ortofoto sin conexión"
    hojas, _ = QFileDialog.getOpenFileNames(padre, "Elige una imagen o varias hojas del mismo mapa",
                                            "", "Ortofotos (*.tif *.tiff *.jp2 *.TIF *.TIFF *.JP2)")
    if not hojas:
        return
    dlg = QDialog(padre)
    dlg.setWindowTitle(titulo)
    dlg.setMinimumWidth(440)
    form = QFormLayout(dlg)
    ayuda = QLabel(f"Se exportará un mapa a partir de {len(hojas)} archivo(s) locales. "
                   "Usa imágenes autorizadas. Conserva la fuente, condiciones de uso y fechas. "
                   "Si hay varias tomas, indica el intervalo en los créditos y la fecha más reciente abajo. "
                   "Las hojas superpuestas se combinan en el orden elegido.")
    ayuda.setWordWrap(True)
    form.addRow(ayuda)
    credito, fecha = QLineEdit(), QLineEdit()
    credito.setMaxLength(250)
    credito.setPlaceholderText("Fuente, años, licencia y cambios")
    fecha.setMaxLength(10)
    fecha.setPlaceholderText("AAAA-MM-DD")
    form.addRow("Créditos", credito)
    form.addRow("Fecha de referencia", fecha)
    cortar = QCheckBox("Limitar a la vista actual de QGIS")
    form.addRow(cortar)
    botones = QDialogButtonBox(QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel)
    botones.accepted.connect(dlg.accept)
    botones.rejected.connect(dlg.reject)
    form.addRow(botones)
    if not dlg.exec():
        return
    ruta, _ = QFileDialog.getSaveFileName(padre, titulo, "ortofoto.eaves", "Ortofoto Estrato Aves (*.eaves)")
    if not ruta:
        return
    if not ruta.lower().endswith(".eaves"):
        ruta += ".eaves"
        if Path(ruta).exists():
            QMessageBox.warning(padre, titulo, "Ya existe ese archivo. Elige un nombre diferente.")
            return
    barra = QProgressDialog("Preparando hojas…", "Cancelar", 0, 1000, padre)
    barra.setWindowTitle(titulo)
    barra.setWindowModality(Qt.WindowModality.ApplicationModal)
    barra.setMinimumDuration(0)
    barra.setAutoClose(False)
    barra.setAutoReset(False)
    barra.setValue(0)

    def progreso(hechas, total):
        valor = int(1000*hechas/max(1,total))
        if valor != barra.value():
            barra.setValue(valor)
        return not barra.wasCanceled()

    try:
        rect = None
        if cortar.isChecked():
            canvas = iface.mapCanvas()
            tr = QgsCoordinateTransform(canvas.mapSettings().destinationCrs(),
                                        QgsCoordinateReferenceSystem("EPSG:4326"), QgsProject.instance())
            r = tr.transformBoundingBox(canvas.extent())
            rect = (r.xMinimum(), r.yMinimum(), r.xMaximum(), r.yMaximum())
        with preparar_hojas(hojas, rect) as origen:
            info = exportar_ortofoto(ruta, origen, credito.text().strip(), fecha.text().strip(), progreso=progreso)
    except Exception as error:
        barra.hide()
        QMessageBox.warning(padre, titulo, str(error))
        return
    finally:
        barra.close()
    nivel = info["niveles"][-1]
    QMessageBox.information(padre, titulo, f"{Path(ruta).name} · {nivel['ancho']} × {nivel['alto']} px · "
                            f"{Path(ruta).stat().st_size / 1048576:.1f} MiB\n"
                            "Copia el archivo a cada dispositivo y ábrelo en Mapa → Ortofoto local.")
