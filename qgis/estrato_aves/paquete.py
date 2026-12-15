"""Read and validate Estrato Aves field packages in the bridge and in QGIS."""

from datetime import datetime
import json
import math
import re


PACKAGE_LIMIT = 128 * 1024 * 1024
RECORD_LIMIT = 4000
MANIFEST = "estrato-aves.json"
OBSERVATIONS = "observaciones.geojson"
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
AUDIO_EXTENSIONS = {"mp3", "wav", "m4a", "ogg", "opus", "webm", "aac"}
PHOTOS = ("foto_1", "foto_2", "foto_3")
IDENTIFICATION_FIELDS = {
    "silueta": ("Tamaño y silueta", 320), "plumaje": ("Marcas y partes del cuerpo", 800),
    "conducta": ("Conducta", 320), "timbre": ("Timbre", 160), "voz": ("Frase oída", 800),
    "condiciones": ("Condiciones de observación", 500), "comparacion": ("Alternativas y dudas", 800),
    "revision_id": ("Resultado de revisión", 12), "taxon_revisado": ("Nombre según la revisión", 160),
    "revisor": ("Revisó", 120), "fecha_revision": ("Fecha de revisión", 10),
    "fundamento": ("Fundamento de revisión", 1000),
}

# Optional protocol fields added in Estrato Aves 0.16.0: coded values with their labels for QGIS.
CODED_FIELDS = {
    "cobertura": ("Cobertura dominante", {"bosque": "Bosque", "matorral": "Matorral o regeneración", "pastizal": "Pastizal", "cultivo": "Cultivo", "mosaico": "Mosaico de coberturas", "construido": "Zona intervenida sin vegetación", "agua": "Agua", "otra": "Otra cobertura", "ne": "No evaluable"}),
    "dosel": ("Cierre del dosel estimado", {"abierto": "Menos del 25 %", "parcial": "25 a menos del 75 %", "cerrado": "75 % o más", "ne": "No evaluable"}),
    "perturbacion": ("Indicios de perturbación", {"si": "Indicios visibles", "no": "Sin indicios visibles", "ne": "No evaluable"}),
    "cambio_habitat": ("Cambio frente a la visita previa", {"inicial": "Primera visita", "cambio": "Cambio aparente", "estable": "Sin cambio visible", "ne": "No comparable"}),

    "protocolo": ("Protocolo", {"punto": "Conteo en punto fijo", "recorrido": "Recorrido o transecto",
                                "mirador": "Vigilancia desde mirador o dormidero", "incidental": "Registro ocasional"}),
    "lista_completa": ("Lista completa", {"si": "Sí", "no": "No"}),
    "visibilidad": ("Visibilidad", {"3": "Excelente", "2": "Media", "1": "Mala"}),
    "lluvia": ("Lluvia", {"3": "Sin lluvia", "2": "Llovizna o moderada", "1": "Fuerte"}),
    "neblina": ("Neblina", {"3": "Sin neblina", "2": "Moderada", "1": "Densa"}),
    "nubosidad": ("Nubosidad", {"3": "Despejado (0 %)", "2": "Parcial (cerca de 50 %)", "1": "Cubierto (100 %)"}),
    "viento": ("Viento", {"0": "Calma", "1": "Leve", "2": "Moderado", "3": "Fuerte"}),
    "ruido": ("Ruido", {"0": "Bajo", "1": "Medio", "2": "Alto"}),
    "distancia_ave": ("Distancia al ave", {"lt25": "Menos de 25 m", "d25_50": "25 a 50 m", "d50_100": "50 a 100 m",
                                           "gt100": "Más de 100 m", "sobrevuelo": "Sobrevuelo"}),
    "minuto_conteo": ("Minuto del conteo", {"m0_3": "0 a 3", "m3_5": "3 a 5", "m5_10": "5 a 10", "m10": "Después de 10"}),
    "actividad": ("Actividad", {"posada": "Posada", "planeo": "Planeando o en térmica", "vuelo": "Vuelo activo",
                                "caza": "Cazando o buscando alimento", "alimentacion": "Comiendo",
                                "vocalizando": "Cantando o llamando", "interaccion": "Interacción con otras aves"}),
    "direccion_vuelo": ("Dirección de vuelo", {d: d for d in ("N", "NE", "E", "SE", "S", "SO", "O", "NO")}),
    "altura_vuelo": ("Altura de vuelo", {"bajo_dosel": "Bajo el dosel", "dosel": "A la altura del dosel",
                                         "sobre_dosel": "Sobre el dosel, menos de 100 m", "alto": "Más de 100 m"}),
    "sexo": ("Sexo", {"macho": "Macho", "hembra": "Hembra", "ambos": "Machos y hembras", "nd": "No determinado"}),
    "reproduccion": ("Código de reproducción (eBird)", {code: code for code in (
        "F", "H", "S", "S7", "M", "P", "T", "C", "N", "A", "B", "PE", "CN", "NB", "DD", "UN", "ON", "CF", "FY", "FS",
        "FL", "NE", "NY")}),
    "marca": ("Marca o transmisor", {"no": "Sin marca visible", "marca_alar": "Marca alar", "transmisor": "Transmisor GPS",
                                      "anillo": "Anillo", "otra": "Otra marca"}),
    "tipo_sitio": ("Tipo de sitio", {"nido": "Nido", "dormidero": "Dormidero", "posadero": "Posadero habitual",
                                     "comedero": "Comedero o carroña", "mirador": "Mirador"}),
    "amenaza": ("Amenaza o evidencia", {"tala": "Tala o pérdida de bosque", "quema": "Quema o incendio",
                                        "caceria": "Cacería", "persecucion": "Ave herida, capturada o muerta por personas",
                                        "envenenamiento": "Cebo o animal envenenado",
                                        "conflicto": "Reporte de ataque a animales domésticos",
                                        "tendido": "Tendido eléctrico o choque", "perros": "Perros sueltos",
                                        "mineria": "Minería", "vias": "Vía o maquinaria", "otra": "Otra amenaza"}),
}
AGE_FIELDS = {"adultos": "Adultos", "subadultos": "Subadultos o inmaduros", "juveniles": "Juveniles",
              "edad_nd": "Edad no determinada"}


def _validate_protocol(props, uid):
    for key, (label, values) in CODED_FIELDS.items():
        value = props.get(key, "")
        if not isinstance(value, str) or (value and value not in values):
            raise ValueError(f"El campo «{label}» de la ficha {uid} es inválido.")
    start = props.get("hora_inicio", "")
    if not isinstance(start, str) or (start and not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", start)):
        raise ValueError(f"La hora de inicio de la ficha {uid} es inválida.")
    code = props.get("codigo_marca", "")
    if not isinstance(code, str) or len(code) > 40:
        raise ValueError(f"El código de marca de la ficha {uid} es inválido.")
    ages = 0
    for key, low, high, integer in (("distancia_km", 0, 500, False), ("observadores", 1, 100, True),
                                    *((name, 0, 99999, True) for name in AGE_FIELDS)):
        value = props.get(key)
        if value is not None and not _number(value, low, high, integer):
            raise ValueError(f"El atributo {key} de la ficha {uid} es inválido.")
        if key in AGE_FIELDS and value:
            ages += value
    if ages and props.get("cantidad") is not None and ages > props["cantidad"]:
        raise ValueError(f"La suma por edades supera el número de aves en la ficha {uid}.")


def _validate_json(package, name, limit):
    try:
        member = package.getinfo(name)
    except KeyError as exc:
        raise ValueError(f"El ZIP debe contener {name}.") from exc
    if member.file_size > limit:
        raise ValueError(f"{name} supera el tamaño permitido.")
    try:
        payload = json.loads(package.read(member))
    except (ValueError, UnicodeError) as exc:
        raise ValueError(f"{name} no contiene JSON válido.") from exc
    if not isinstance(payload, dict):
        raise ValueError(f"{name} debe contener un objeto JSON.")
    return payload


def _number(value, low, high, integer=False):
    return (type(value) in ((int,) if integer else (int, float))
            and low <= value <= high and math.isfinite(value))


def read_features(package):
    entries = package.infolist()
    names = {entry.filename for entry in entries}
    if (len(entries) != len(names) or len(entries) > 2 + 4 * RECORD_LIMIT
            or sum(entry.file_size for entry in entries) > PACKAGE_LIMIT):
        raise ValueError("El ZIP supera el límite o contiene nombres repetidos.")
    manifest = _validate_json(package, MANIFEST, 2048)
    count = manifest.get("records")
    if (manifest.get("format") != "estrato-aves-qgis" or manifest.get("version") != 1
            or not _number(count, 1, RECORD_LIMIT, integer=True)):
        raise ValueError("Selecciona un paquete ZIP generado por Estrato Aves.")
    data = _validate_json(package, OBSERVATIONS, 48 * 1024 * 1024)
    entries = data.get("features")
    if data.get("type") != "FeatureCollection" or not isinstance(entries, list) or len(entries) != count:
        raise ValueError("El número de fichas no coincide con el manifiesto.")

    rows = []
    media = set()
    identifiers = set()
    for entry in entries:
        if not isinstance(entry, dict) or entry.get("type") != "Feature":
            raise ValueError("Se esperaba una ficha GeoJSON.")
        props = entry.get("properties")
        geometry = entry.get("geometry")
        if not isinstance(props, dict) or not isinstance(geometry, dict):
            raise ValueError("Una ficha carece de coordenadas o atributos.")
        uid = props.get("uid")
        point = geometry.get("coordinates")
        if not isinstance(uid, str) or not UUID.fullmatch(uid) or uid in identifiers or uid != entry.get("id"):
            raise ValueError("Una ficha tiene un código inválido o repetido.")
        if (geometry.get("type") != "Point" or not isinstance(point, list) or len(point) != 2
                or not _number(point[0], -180, 180) or not _number(point[1], -90, 90)):
            raise ValueError(f"Coordenadas WGS84 inválidas para la ficha {uid}.")
        if (not _number(props.get("revision"), 1, 2**53 - 1, integer=True)
                or props.get("tipo") not in ("ave", "habitat", "sin_deteccion")
                or type(props.get("reservado")) is not bool):
            raise ValueError(f"Tipo o revisión inválidos para la ficha {uid}.")
        for key, maximum in (("recorrido", 120), ("fecha_utc", 40), ("especie", 120),
                             ("nombre_cientifico", 120), ("certeza", 20), ("deteccion", 20),
                             ("identificacion", 160), ("notas", 4000), ("equipo", 100)):
            value = props.get(key, "" if key == "equipo" else None)
            if not isinstance(value, str) or len(value) > maximum:
                raise ValueError(f"El atributo {key} de la ficha {uid} es inválido.")
        try:
            stamp = datetime.fromisoformat(props["fecha_utc"].replace("Z", "+00:00"))
            updated = datetime.fromisoformat(props.get("actualizado_utc", props["fecha_utc"]).replace("Z", "+00:00"))
            if not props["recorrido"].strip() or stamp.tzinfo is None or updated.tzinfo is None:
                raise ValueError()
        except (ValueError, AttributeError) as exc:
            raise ValueError(f"La ficha {uid} necesita un recorrido y una fecha con zona horaria.") from exc
        for key, maximum in (("visita", 40), ("punto", 40), ("observador", 40), ("version_app", 20)):
            value = props.get(key, "")
            if not isinstance(value, str) or len(value) > maximum:
                raise ValueError(f"El atributo {key} de la ficha {uid} es inválido.")
        if props.get("origen_coordenadas", "") not in ("", "gps", "manual"):
            raise ValueError(f"El origen de coordenadas de la ficha {uid} es inválido.")
        for key in ("coordenada_generalizada", "archivada"):
            if type(props.get(key, False)) is not bool:
                raise ValueError(f"El atributo {key} de la ficha {uid} es inválido.")
        for key, low, high, integer in (("cantidad", 1, 99999, True), ("minutos", 1, 1440, True),
                                        ("precision_m", 0, float("inf"), False),
                                        ("altitud_m", -500, 9000, False), ("precision_altitud_m", 0, float("inf"), False),
                                        ("lecturas_gps", 1, 1000, True)):
            value = props.get(key)
            if value is not None and not _number(value, low, high, integer):
                raise ValueError(f"El atributo {key} de la ficha {uid} es inválido.")

        _validate_protocol(props, uid)

        if props["tipo"] == "ave":
            if (props["certeza"] not in ("por_revisar", "probable", "segura", "confirmada")
                    or props["deteccion"] not in ("visual", "auditiva", "visual_y_auditiva")
                    or (props["certeza"] != "por_revisar" and not (props["especie"].strip() or props["nombre_cientifico"].strip()))):
                raise ValueError("Faltan datos de identificación o detección del ave.")
            for key, (_, maximum) in IDENTIFICATION_FIELDS.items():
                value = props.get(key, "")
                if not isinstance(value, str) or len(value) > maximum:
                    raise ValueError(f"El campo de identificación {key} es inválido.")
            review = props.get("revision_id", "")
            if ((not review and any(props.get(key) for key in ("revisor", "fecha_revision", "fundamento", "taxon_revisado")))
                    or (review == "inconclusa" and props.get("taxon_revisado"))):
                raise ValueError("Los datos de revisión no corresponden al resultado.")
            if review:
                if (review not in ("grupo", "especie", "inconclusa") or not props.get("revisor", "").strip()
                        or not props.get("fundamento", "").strip()
                        or (review != "inconclusa" and not props.get("taxon_revisado", "").strip())):
                    raise ValueError("Faltan datos de la revisión de la identificación.")
                date = props.get("fecha_revision", "")
                if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", date):
                    raise ValueError("Indica la fecha de la revisión con año, mes y día.")
                datetime.strptime(date, "%Y-%m-%d")
        elif props["tipo"] == "sin_deteccion" and props.get("minutos") is None:
            raise ValueError("Una parada sin detección necesita su duración.")
        elif props["tipo"] == "habitat" and not props["notas"].strip():
            raise ValueError("Una ficha de hábitat necesita una descripción.")

        for index, field in enumerate(PHOTOS, start=1):
            value = props.get(field, "")
            if value != "":
                expected = f"fotos/{uid}_{index}.jpg"
                if value != expected or expected not in names or not 0 < package.getinfo(expected).file_size <= 3 * 1024 * 1024:
                    raise ValueError(f"La foto {index} de la ficha {uid} falta o es inválida.")
                media.add(expected)
        audio = props.get("audio", "")
        if audio != "":
            if (not isinstance(audio, str) or "/" not in audio or "." not in audio
                    or audio.rsplit(".", 1)[0] != f"audios/{uid}"
                    or audio.rsplit(".", 1)[1] not in AUDIO_EXTENSIONS
                    or audio not in names or not 0 < package.getinfo(audio).file_size <= 15 * 1024 * 1024):
                raise ValueError(f"El audio de la ficha {uid} falta o es inválido.")
            media.add(audio)
        identifiers.add(uid)
        rows.append((point, props))
    if names != media | {MANIFEST, OBSERVATIONS}:
        raise ValueError("El ZIP contiene archivos ajenos a las fichas.")
    return rows, media
