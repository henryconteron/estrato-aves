"""Receive complete packages from the folder mounted by Drive for desktop."""

import json
import hashlib
import os
from pathlib import Path
import re
from time import monotonic
from tempfile import NamedTemporaryFile
from zipfile import BadZipFile

from qgis.PyQt.QtCore import QTimer

from .importador import import_package, open_layer


NAME = re.compile(r"estrato-aves-([0-9a-f]{64})\.zip")
CONFIG = Path(os.getenv("LOCALAPPDATA", Path.home())) / "EstratoAves" / "drive.json"


def settings():
    try:
        config = json.loads(CONFIG.read_text(encoding="utf-8-sig"))
        inbox, output = Path(config["inbox"]), Path(config["qgis_output"])
        if inbox.is_absolute() and output.is_absolute() and not output.is_relative_to(inbox):
            return inbox, output
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return None


def select_inbox(folder):
    inbox = Path(folder).resolve()
    if not inbox.is_dir():
        raise ValueError("La carpeta de Drive no está disponible en este equipo.")
    config = json.loads(CONFIG.read_text(encoding="utf-8-sig")) if CONFIG.exists() else {}
    previous = settings()
    if previous and previous[0].resolve() == inbox:
        return previous
    outputs = config.setdefault("campaign_outputs", {})
    if previous:
        outputs[os.path.normcase(str(previous[0].resolve()))] = str(previous[1])
    key = os.path.normcase(str(inbox))
    root = Path(config.setdefault("output_root", str((previous[1] if previous else CONFIG.parent) / "Campañas")))
    suffix = hashlib.sha256(key.encode()).hexdigest()[:10]
    output = Path(outputs.setdefault(key, str(root / (inbox.name[:70] + "-" + suffix))))
    if not output.is_absolute() or output.resolve().is_relative_to(inbox):
        raise ValueError("Elige la carpeta de la campaña en Drive. El GeoPackage debe guardarse fuera de ella.")
    config.update(inbox=str(inbox), qgis_output=str(output))
    CONFIG.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=CONFIG.parent, delete=False) as file:
        temp = Path(file.name)
        json.dump(config, file, ensure_ascii=False, indent=2)
    try:
        temp.replace(CONFIG)
    finally:
        temp.unlink(missing_ok=True)
    return inbox, output


class DriveReceiver:
    def __init__(self, inbox, output, on_arrival, *, interval=5000):
        self.inbox = inbox
        self.output = output
        self.on_arrival = on_arrival
        self.seen = set()
        self.retry_after = {}
        self.timer = QTimer()
        self.timer.setInterval(interval)
        self.timer.timeout.connect(self.scan)

    def start(self):
        self.timer.start()
        self.scan()

    def stop(self):
        self.timer.stop()

    def scan(self, *, all_packages=False):
        failures = []
        try:
            files = sorted(self.inbox.iterdir())
        except OSError as exc:
            return [str(exc)]
        now = monotonic()
        for incoming in files:
            match = NAME.fullmatch(incoming.name)
            if match is None:
                continue
            digest = match[1]
            if digest in self.seen or (not all_packages and self.retry_after.get(digest, 0) > now):
                continue
            try:
                path, reused = import_package(incoming, self.output, expected_digest=digest)
                layer = open_layer(path)
            except (OSError, ValueError, BadZipFile, RuntimeError) as exc:
                # A streamed file may be temporarily incomplete or unreadable.
                self.retry_after[digest] = now + 15
                failures.append(f"{incoming.name}: {exc}")
                continue
            self.seen.add(digest)
            self.retry_after.pop(digest, None)
            self.on_arrival(layer, reused)
            if not all_packages:
                break
        return failures
