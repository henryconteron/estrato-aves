from pathlib import Path
from zipfile import BadZipFile

from qgis.PyQt.QtCore import QEvent, QObject, QUrl
from qgis.PyQt.QtGui import QDesktopServices
from qgis.PyQt.QtWidgets import QAction, QApplication, QFileDialog, QMessageBox
from qgis.PyQt import sip
from qgis.gui import QgsAttributeForm, QgsMediaWidget
from qgis.core import QgsProject, QgsSettings

from .importador import import_package, open_layer
from .navegador import BrowserSync
from .plan import exportar_plan_campo
from .recepcion import DriveReceiver, select_inbox, settings


MENU = "&Estrato Aves"
SETTING = "estrato_aves/carpeta"


class FieldAudioOutput(QObject):
    """Attach a Qt 6 audio output to the recording in an Estrato form."""
    def eventFilter(self, obj, event):
        if event.type() == QEvent.Type.Show and isinstance(obj, QgsAttributeForm):
            self.prepare(obj)
        return False

    @staticmethod
    def prepare(form):
        if not form.layer().customProperty("estrato_aves/field_audio", False):
            return
        for item in form.findChildren(QObject):
            if item.metaObject().className() != "QgsMediaWidget":
                continue
            player = sip.cast(item, QgsMediaWidget).mediaPlayer()
            if hasattr(player, "setAudioOutput") and player.audioOutput() is None:
                from qgis.PyQt.QtMultimedia import QAudioOutput
                output = QAudioOutput(player)
                player.setAudioOutput(output)
                # Windows may already have tried to load the clip without an output.
                source = player.source()
                if not source.isEmpty():
                    player.setSource(QUrl())
                    player.setSource(source)


class EstratoAvesPlugin:
    def __init__(self, iface):
        self.iface = iface
        self.action = None
        self.drive_action = None
        self.plan_action = None
        self.ortho_action = None
        self.receiver = None
        self.web_sync = None

    def initGui(self):
        self.field_audio = FieldAudioOutput()
        QApplication.instance().installEventFilter(self.field_audio)
        self.action = QAction("Importar paquete", self.iface.mainWindow())
        self.action.triggered.connect(self.choose_package)
        self.iface.addPluginToMenu(MENU, self.action)
        self.sync_action = QAction("Sincronizar con Drive…", self.iface.mainWindow())
        self.sync_action.triggered.connect(self.sync_drive)
        self.iface.addPluginToMenu(MENU, self.sync_action)
        self.drive_action = QAction("Recepción automática desde Drive", self.iface.mainWindow())
        self.drive_action.setCheckable(True)
        self.drive_action.setChecked(bool(settings()) and QgsSettings().value("estrato_aves/drive_enabled", True, type=bool))
        self.drive_action.toggled.connect(self.toggle_drive)
        self.iface.addPluginToMenu(MENU, self.drive_action)
        self.plan_action = QAction("Exportar plan de campo…", self.iface.mainWindow())
        self.plan_action.triggered.connect(self.export_plan)
        self.iface.addPluginToMenu(MENU, self.plan_action)
        from .dialogo_orto import exportar_dialogo
        self.ortho_action = QAction("Exportar ortofoto sin conexión…", self.iface.mainWindow())
        self.ortho_action.triggered.connect(lambda: exportar_dialogo(self.iface))
        self.iface.addPluginToMenu(MENU, self.ortho_action)
        QgsProject.instance().readProject.connect(self.restart_drive)
        QgsProject.instance().cleared.connect(self.restart_drive)
        if self.drive_action.isChecked():
            self.restart_drive()

    def unload(self):
        if self.web_sync:
            self.web_sync.close()
        QApplication.instance().removeEventFilter(self.field_audio)
        QgsProject.instance().readProject.disconnect(self.restart_drive)
        QgsProject.instance().cleared.disconnect(self.restart_drive)
        if self.receiver:
            self.receiver.stop()
            self.receiver = None
        self.iface.removePluginMenu(MENU, self.sync_action)
        self.sync_action.deleteLater()
        if self.ortho_action:
            self.iface.removePluginMenu(MENU, self.ortho_action)
            self.ortho_action.deleteLater()
            self.ortho_action = None
        if self.plan_action:
            self.iface.removePluginMenu(MENU, self.plan_action)
            self.plan_action.deleteLater()
            self.plan_action = None
        if self.drive_action:
            self.iface.removePluginMenu(MENU, self.drive_action)
            self.drive_action.deleteLater()
            self.drive_action = None
        if self.action:
            self.iface.removePluginMenu(MENU, self.action)
            self.action.deleteLater()
            self.action = None

    def toggle_drive(self, enabled):
        QgsSettings().setValue("estrato_aves/drive_enabled", enabled)
        self.restart_drive()
        if enabled and not self.receiver:
            self.iface.messageBar().pushWarning("Estrato Aves", "Configura la bandeja de Drive de este equipo.")

    def restart_drive(self, *_):
        if self.receiver:
            self.receiver.stop()
            self.receiver = None
        config = settings()
        if self.drive_action and self.drive_action.isChecked() and config:
            self.receiver = DriveReceiver(*config, self.show_arrival)
            # Wait until the project has finished opening before loading incoming layers.
            self.receiver.timer.start()

    def show_arrival(self, layer, reused):
        label = "Salida disponible" if reused else "Salida recibida de Drive"
        self.iface.messageBar().pushSuccess("Estrato Aves", f"{label}: {layer.featureCount()} ficha(s).")

    def export_plan(self, *_):
        resultado = exportar_plan_campo(self.iface)
        if not resultado or not resultado.ok:
            return
        if QMessageBox.question(self.iface.mainWindow(), "Mapa de campaña",
                                "¿Abrir Drive para compartir este plan con una campaña? "
                                "Confirma la carpeta y la publicación en el navegador.",
                                QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
                                QMessageBox.StandardButton.No) == QMessageBox.StandardButton.Yes:
            try:
                with Path(resultado.ruta).open("rb") as archivo:
                    datos = archivo.read(10 * 1024 * 1024 + 1)
                if len(datos) != resultado.tamano:
                    raise OSError("El plan cambió. Vuelve a exportarlo.")
                self.open_browser(datos.decode("utf-8"))
            except (OSError, UnicodeError) as exc:
                self.iface.messageBar().pushWarning("Estrato Aves", str(exc))

    def sync_drive(self):
        dialog = QMessageBox(self.iface.mainWindow())
        dialog.setWindowTitle("Sincronizar con Drive")
        dialog.setText("¿Cómo quieres abrir la campaña?")
        online = dialog.addButton("Conectar con Google…", QMessageBox.ButtonRole.AcceptRole)
        local = dialog.addButton("Usar carpeta local…", QMessageBox.ButtonRole.ActionRole)
        dialog.addButton(QMessageBox.StandardButton.Cancel)
        dialog.setDefaultButton(online)
        dialog.exec()
        if dialog.clickedButton() == local:
            self.sync_local()
        elif dialog.clickedButton() == online:
            self.open_browser()

    def open_browser(self, field_map=None):
        try:
            if self.web_sync:
                self.web_sync.close()
            self.web_sync = BrowserSync(field_map=field_map)
            if not QDesktopServices.openUrl(QUrl(self.web_sync.url())):
                self.web_sync.close()
                raise OSError("No se pudo abrir el navegador predeterminado.")
            self.iface.messageBar().pushInfo("Estrato Aves", "Elige la cuenta y la campaña en el navegador. Mantén QGIS abierto.")
        except OSError as exc:
            self.iface.messageBar().pushWarning("Estrato Aves", str(exc))

    def sync_local(self):
        current = settings()
        folder = QFileDialog.getExistingDirectory(self.iface.mainWindow(), "Selecciona la carpeta de campaña en Drive para escritorio",
                                                  str(current[0]) if current else "")
        if not folder:
            return
        try:
            inbox, output = select_inbox(folder)
            layers = []
            receiver = DriveReceiver(inbox, output, lambda layer, reused: layers.append(layer))
            failures = receiver.scan(all_packages=True)
        except (OSError, ValueError, TypeError) as exc:
            self.iface.messageBar().pushWarning("Estrato Aves", str(exc))
            return
        if self.receiver:
            self.receiver.stop()
            self.receiver = None
        if self.drive_action.isChecked():
            receiver.on_arrival = self.show_arrival
            self.receiver = receiver
            receiver.timer.start()
        if failures:
            self.iface.messageBar().pushWarning("Estrato Aves", "Sincronización incompleta. " + failures[0])
        elif layers:
            self.iface.messageBar().pushSuccess("Estrato Aves", f"{inbox.name} · {len(receiver.seen)} paquetes · {layers[-1].featureCount()} fichas.")
        else:
            self.iface.messageBar().pushInfo("Estrato Aves", "Todavía no hay paquetes de Estrato Aves en la carpeta seleccionada.")

    def choose_package(self):
        window = self.iface.mainWindow()
        filename, _ = QFileDialog.getOpenFileName(window, "Paquete de Estrato Aves", "", "Paquetes ZIP (*.zip)")
        if not filename:
            return
        project = QgsProject.instance()
        remembered = QgsSettings().value(SETTING, "", type=str)
        if project.fileName() and Path(project.fileName()).is_file():
            parent = Path(project.fileName()).parent / "Estrato_Aves_QGIS"
        elif remembered and Path(remembered).is_dir():
            parent = Path(remembered)
        else:
            folder = QFileDialog.getExistingDirectory(window, "Carpeta para el GeoPackage y sus adjuntos")
            if not folder:
                return
            parent = Path(folder) / "Estrato_Aves_QGIS"
        try:
            path, reused = import_package(filename, parent)
            layer = open_layer(path)
        except (OSError, ValueError, BadZipFile, RuntimeError) as exc:
            QMessageBox.warning(window, "Estrato Aves", str(exc))
            return
        QgsSettings().setValue(SETTING, str(parent))
        label = "Paquete ya disponible" if reused else "Paquete importado"
        self.iface.messageBar().pushSuccess("Estrato Aves", f"{label}: {layer.featureCount()} ficha(s).")
