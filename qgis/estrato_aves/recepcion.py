"""Receive complete packages from the folder mounted by Drive for desktop."""

import json
import os
from pathlib import Path
import re
from time import monotonic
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

    def scan(self):
        try:
            files = sorted(self.inbox.glob("estrato-aves-*.zip"))
        except OSError:
            return
        now = monotonic()
        for incoming in files:
            match = NAME.fullmatch(incoming.name)
            if match is None:
                continue
            digest = match[1]
            if digest in self.seen or self.retry_after.get(digest, 0) > now:
                continue
            try:
                path, reused = import_package(incoming, self.output, expected_digest=digest)
                layer = open_layer(path)
            except (OSError, ValueError, BadZipFile, RuntimeError):
                # A streamed file may be temporarily incomplete or unreadable.
                self.retry_after[digest] = now + 15
                continue
            self.seen.add(digest)
            self.retry_after.pop(digest, None)
            self.on_arrival(layer, reused)
            break
