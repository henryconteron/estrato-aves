"""Receive verified campaign packages from the paired browser on this computer."""

import hashlib
import json
import re
import secrets
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Event, Lock, Thread
from zipfile import BadZipFile

from qgis.PyQt.QtCore import QObject, QTimer, pyqtSignal

from .importador import import_package, open_layer
from .paquete import PACKAGE_LIMIT
from .recepcion import CONFIG


DEFAULT_PAGE = "https://henryconteron.github.io/estrato-aves/qgis-drive.html"


def _app_page():
    """Allow an institutional copy of the app, set as "app_page" in drive.json."""
    try:
        page = json.loads(CONFIG.read_text(encoding="utf-8-sig")).get("app_page", DEFAULT_PAGE)
    except (OSError, ValueError, AttributeError):
        page = DEFAULT_PAGE
    match = re.fullmatch(r"(https://[a-z0-9.-]+(?::[0-9]+)?)/[^#?]*qgis-drive\.html", page or "")
    return (match.group(1), page) if match else ("https://henryconteron.github.io", DEFAULT_PAGE)


ORIGIN, PAGE = _app_page()
DIGEST = re.compile(r"[0-9a-f]{64}")
GOOGLE_ID = re.compile(r"[A-Za-z0-9_-]{10,150}")


class LocalHandler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(60)

    def trusted_origin(self):
        return (self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}"
                and self.headers.get("Origin") == ORIGIN)

    def answer(self, status, data):
        payload = json.dumps(data).encode()
        self.send_response(status)
        if self.trusted_origin():
            self.send_header("Access-Control-Allow-Origin", ORIGIN)
            self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Estrato-Session")
            self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_OPTIONS(self):
        self.answer(200 if self.trusted_origin() else 403, {})

    def do_POST(self):
        session = self.server.pair
        if (not session.active or not self.trusted_origin()
                or not secrets.compare_digest(self.headers.get("X-Estrato-Session", ""), session.key)):
            self.answer(403, {"error": "La sesión de QGIS no es válida."})
            return
        if not session.lock.acquire(blocking=False):
            self.answer(409, {"error": "QGIS ya está recibiendo una salida."})
            return
        try:
            size = int(self.headers.get("Content-Length", "-1"))
            if not 0 <= size <= PACKAGE_LIMIT:
                raise ValueError("Tamaño de transferencia inválido.")
            if self.path == "/plan" and size <= 2 * 1024 * 1024:
                result = session.plan(json.loads(self.rfile.read(size)))
            elif self.path.startswith("/paquete/") and self.path[9:] in session.expected:
                result = session.receive(self.path[9:], self.rfile, size)
            elif self.path == "/importar" and not size and session.folder:
                result = session.finish()
            elif self.path == "/conectar" and not size:
                result = {"connected": True, "fieldMap": bool(session.field_map)}
            elif self.path == "/mapa" and not size and session.field_map:
                result = {"geojson": session.field_map}
            else:
                raise ValueError("Solicitud de sincronización inválida.")
        except (OSError, ValueError, TypeError, KeyError, RuntimeError) as exc:
            self.answer(400, {"error": str(exc)})
        else:
            self.answer(200, result)
        finally:
            session.lock.release()


class BrowserSync(QObject):
    import_requested = pyqtSignal(object)

    def __init__(self, root=None, field_map=None):
        super().__init__()
        self.root = Path(root or CONFIG.parent / "Campañas web")
        self.field_map = field_map
        self.key = secrets.token_urlsafe(32)
        self.lock = Lock()
        self.active = True
        self.folder = None
        self.expected = set()
        self.import_requested.connect(self.import_files)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), LocalHandler)
        self.server.pair = self
        Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True).start()
        self.timer = QTimer(self)
        self.timer.setSingleShot(True)
        self.timer.timeout.connect(self.close)
        self.timer.start(30 * 60 * 1000)

    def url(self):
        return f"{PAGE}#puerto={self.server.server_port}&sesion={self.key}"

    def close(self):
        if self.active:
            self.active = False
            self.timer.stop()
            self.server.shutdown()
            self.server.server_close()

    def plan(self, data):
        if not isinstance(data, dict):
            raise ValueError("Campaña inválida.")
        account, folder, name, digests = (data[k] for k in ("account", "folder", "name", "digests"))
        if not (isinstance(account, str) and GOOGLE_ID.fullmatch(account)
                and isinstance(folder, str) and GOOGLE_ID.fullmatch(folder)
                and isinstance(name, str) and 0 < len(name) <= 256
                and isinstance(digests, list) and all(isinstance(d, str) and DIGEST.fullmatch(d) for d in digests)):
            raise ValueError("El listado de la campaña no es válido.")
        self.folder = self.root / hashlib.sha256(f"{account}:{folder}".encode()).hexdigest()
        self.name = name
        self.expected = set(digests)
        self.cache = self.folder / "paquetes"
        self.cache.mkdir(parents=True, exist_ok=True)
        missing = []
        for digest in sorted(self.expected):
            archive = self.cache / (digest + ".zip")
            if archive.is_file() and archive.stat().st_size <= PACKAGE_LIMIT:
                checksum = hashlib.sha256()
                with archive.open("rb") as stream:
                    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                        checksum.update(chunk)
                if checksum.hexdigest() == digest:
                    continue
            missing.append(digest)
        return {"missing": missing}

    def receive(self, digest, stream, size):
        checksum = hashlib.sha256()
        with NamedTemporaryFile(dir=self.cache, delete=False) as out:
            temp = Path(out.name)
        try:
            with temp.open("wb") as out:
                while size:
                    chunk = stream.read(min(size, 1024 * 1024))
                    if not chunk:
                        raise ValueError("La transferencia quedó incompleta.")
                    size -= len(chunk)
                    checksum.update(chunk)
                    out.write(chunk)
            if checksum.hexdigest() != digest:
                raise ValueError("El paquete recibido no coincide con el de Drive.")
            temp.replace(self.cache / (digest + ".zip"))
        finally:
            temp.unlink(missing_ok=True)
        return {}

    def finish(self):
        job = {"done": Event()}
        self.import_requested.emit(job)
        while not job["done"].wait(1):
            if not self.active:
                raise ValueError("Se cerró la conexión con QGIS.")
        if "error" in job:
            raise ValueError(job["error"])
        return {"records": job["records"]}

    def import_files(self, job):
        # All access to the live QGIS project belongs to the GUI thread.
        try:
            if not self.active:
                raise ValueError("La sesión de QGIS terminó.")
            if "pending" not in job:
                job["pending"] = iter(sorted(self.expected))
            digest = next(job["pending"], None)
            if digest:
                file = self.cache / (digest + ".zip")
                if not file.is_file():
                    raise ValueError("La descarga quedó incompleta. Vuelve a pulsar Traer fichas a QGIS.")
                path, _ = import_package(file, self.folder, expected_digest=digest)
                layer = open_layer(path)
                layer.setName("Estrato Aves · " + self.name.removeprefix("Estrato Aves - "))
                job["records"] = layer.featureCount()
                QTimer.singleShot(0, lambda: self.import_files(job))
                return
            job.setdefault("records", 0)
        except (OSError, ValueError, RuntimeError, BadZipFile) as exc:
            job["error"] = str(exc)
        job["done"].set()
