# Estrato Aves

Cuaderno de campo para registrar observaciones de aves y exportarlas a QGIS. Guarda fichas, fotos y audios en el dispositivo durante las salidas sin señal.

[**Abrir e instalar Estrato Aves**](https://henryconteron.github.io/estrato-aves/)

## Instalar en Android

1. Abre el enlace en Chrome con conexión a internet.
2. Toca **⋮ → Instalar app**. Si aparece **Instalar y crear acceso directo**, toca esa opción y luego **Instalar**.
3. Abre Estrato Aves desde su icono y espera a que indique **Listo sin conexión** antes de salir a campo.

## Planificar una salida sin señal · 0.19.0

1. En QGIS usa el [complemento 0.12.0](qgis/Estrato_Aves_QGIS.zip). Prepara en capas separadas las líneas de los recorridos y los puntos de parada. Identifica cada parada con un código único por recorrido. Usa el campo `recorrido` en ambas capas y `punto` en la de paradas. Para cada visita registra también su número en la ficha.
2. Carga una imagen satelital georreferenciada local, por ejemplo un GeoTIFF autorizado de Sentinel-2. Revisa fecha, nubes, sombras, permisos de redistribución y encuadre. En **Estrato Aves → Exportar plan de campo** selecciona las capas que vas a llevar. Se exportan todos los elementos de esas capas vectoriales, incluso fuera del encuadre. Recorta antes las capas si solo necesitas una parte. La imagen se limita al área de la vista. Registra su fuente y fecha.
3. Al finalizar la exportación, abre la conexión a Drive, elige la cuenta propietaria y la campaña y confirma **Compartir plan con la campaña**. También puedes cargar un .geojson desde **Mapa → Planificar salida → Cargar plan** y compartirlo desde la app. Conserva el archivo original aparte del respaldo de fichas. Cada miembro debe conectar su cuenta, abrir el mapa y comprobarlo en modo avión antes de la salida.
4. Toca un rombo o elige una parada en la lista. **Usar en ficha** copia los identificadores disponibles. Confirma el recorrido, mide la ubicación real y registra la visita. La línea es una referencia preparada en QGIS. Confirma la transitabilidad y el acceso con un guía. No se calcula una probabilidad de avistamiento.
5. En **Hábitat y perturbaciones** anota la cobertura dominante, el cierre aproximado del dosel, los indicios de perturbación y el cambio frente a una visita anterior. Deja vacío lo no registrado. Distingue «No evaluable» de una evaluación sin indicios. Describe en notas y fotografías lo que sustenta el registro. En QGIS se conservan los campos `cobertura`, `dosel`, `perturbacion`, `cambio_habitat` y `amenaza`. Usa el ZIP privado para trabajar con los originales reservados.

El plan admite un GeoJSON en WGS 84 (longitud y latitud, en ese orden) con Point, LineString y MultiLineString. El complemento acepta capas vectoriales en otros sistemas y las transforma. Si se omite el código de un punto, se usa su orden en el archivo (P1, P2…). Para visitas repetidas asigna códigos estables en QGIS. El límite por archivo es 10 MiB, con 100 líneas, 500 puntos y 30.000 vértices en total. El complemento incrusta una sola imagen JPEG orientada al norte, de hasta 2048 px por lado, con sus límites, crédito y fecha. Es una referencia visual. Para análisis de cobertura, usa las bandas y máscaras del producto original en QGIS. Nunca compartas planes que revelen sitios sensibles.

### Capas y mediciones en el teléfono

Elige capas locales de referencia para componer un fondo plano en el orden del proyecto. Pueden ser polígonos, líneas u otras imágenes. No se transfieren el archivo de proyecto, los atributos arbitrarios ni las etiquetas. Las paradas y recorridos se eligen aparte y conservan su geometría y códigos. Los nombres se limitan a lo que se debe compartir. No uses capas de referencia con sitios sensibles.

Para cálculos añade un ráster local georreferenciado de una banda, su nombre y unidad. `estratoGrid` contiene una malla norte arriba en WGS 84, de hasta 192 × 192 valores por vecino más cercano, con factor de escala y desplazamiento aplicados. Las celdas sin valor se guardan como null. En **Mapa → Medir y consultar capas** mueve el mapa bajo la cruz y añade puntos o elige una línea. Longitud y área son medidas esféricas aproximadas. El área cierra el contorno. La media, el mínimo y el máximo corresponden a los vértices con dato. La diferencia se calcula entre los extremos. El cálculo temporal se pierde al recargar. Para análisis de precisión usa los originales en QGIS.

### Compartir un mapa y consultar fichas

El archivo `estrato-mapa.geojson` pertenece a la cuenta que creó la carpeta. Solo esa cuenta puede publicarlo desde Estrato. Los invitados conservan permisos de edición de la carpeta en Drive. La app comprueba propiedad, última modificación, tamaño y suma SHA-256. Si alguien cambia el archivo desde fuera de la app, se puede rechazar la actualización. Evita editarlo a mano. El plan compartido se actualiza con la cuenta conectada. Un plan local distinto solo se reemplaza con confirmación. Si quitas el plan, usa **Actualizar desde Drive** para recuperarlo.

El visor combina fichas propias y recibidas por identificador y revisión, filtra por origen y conserva las fotos y audios de las fichas ordinarias para consultarlas sin internet. Archivar o reservar una ficha y enviar la revisión la oculta en los visores de otros equipos al sincronizar. Las copias históricas y otros dispositivos sin conexión no se borran a distancia. La actualización requiere la app abierta y la cuenta conectada. Revisa el espacio libre y mantén copias privadas.

**Enviar al guardar en este cuaderno** es opcional e independiente para cada campaña, cuenta y equipo. Al activarlo se ponen en cola nuevas fichas, ediciones y retiros desde ese momento. Para enviar fichas anteriores usa Enviar. Al reabrir la app o caducar la sesión de Google, reconecta la misma cuenta. El permiso sigue siendo `drive.file`.

## Campañas privadas

En el primer inicio elige **Crear campaña** y conecta la cuenta de Google que recibirá las salidas. Escribe el nombre de la campaña y, si quieres, la zona de trabajo. Para participar en una campaña existente, elige **Unirme a una campaña**, conecta el correo invitado y escanea el QR o pega la invitación. Una vez abierta, la campaña se puede usar sin señal en ese dispositivo.

Para invitar desde el celular principal, abre **Campañas**, conecta la cuenta propietaria si se solicita y escribe el correo de Google del participante. Toca **Dar acceso de edición y generar QR**. Puedes enviar el enlace por WhatsApp o correo, mostrar el QR en pantalla o guardar su imagen. Cada participante entra con el correo al que diste acceso.

Para entrar desde la app instalada, abre **Campañas → Unirme a una campaña → Escanear en vivo**. La cámara intenta leer el QR automáticamente. Centra el código con el borde blanco visible. Si la cámara no está disponible, usa **Tomar foto del QR**, **Elegir imagen** o pega el enlace. El lector procesa las imágenes en el dispositivo y cierra la cámara cuando termina. Puedes leer el código sin señal, pero necesitas conexión y una cuenta con acceso para pulsar **Unirme y abrir cuaderno**. El propietario también puede entrar desde otro teléfono con su cuenta.

Para repetir el primer inicio en un celular, abre **Campañas → Datos de este dispositivo → Empezar de cero**. Al confirmar, se eliminan los datos locales de todas sus campañas, incluidas las salidas pendientes. Las campañas y los archivos ya enviados a Drive se conservan.

El código de campañas está en [src/campanas](src/campanas). El panel gestiona los controles y las invitaciones por QR. El registro de cuadernos conserva la selección local por carpeta y cuenta. El adaptador de Drive comprueba los permisos y verifica cada entrega. Las fichas y la cola de cada cuaderno se guardan en IndexedDB.

Al sincronizar sin señal, la app prepara la salida con las fichas pendientes del cuaderno. Antes de subirla, consulta los paquetes de la carpeta de la campaña en Drive y compara el código y la revisión de cada ficha. Si ya está todo en Drive, termina sin crear otro ZIP. Si solo falta una parte, envía esa parte con sus adjuntos. Marca los sitios reservados antes de cerrar la salida. La descarga manual sigue incluyendo la selección completa.

En **Evidencia → Grabar con el micrófono**, toca **Detener y adjuntar** para escuchar la grabación y guardar la ficha sin señal. También puedes adjuntar un archivo que ya tengas en el celular.

En QGIS, abre **Complementos → Estrato Aves → Sincronizar con Drive…**. El complemento 0.12.0 ofrece dos opciones.

- **Conectar con Google…** abre el navegador de la misma computadora. Conecta una cuenta con acceso, elige la carpeta de la campaña y pulsa **Traer fichas a QGIS**. Si el navegador pide permiso de red local, permite la conexión con QGIS. Google gestiona el inicio de sesión. El complemento recibe los paquetes y conserva una copia local con sus fotos y audios. Vuelve a sincronizar para recibir las siguientes salidas.
- **Usar carpeta local…** lee la campaña desde Drive para escritorio. Activa **Recepción automática desde Drive** para que QGIS incorpore los siguientes envíos mientras esté abierto.

## Trabajo de campo

Espera a que la cabecera muestre **Listo sin conexión**. Guarda una ficha y abre **Enviar**. Elige el recorrido y toca **Poner en cola** sin señal o **Enviar** con Drive conectado. Con el envío manual, si editas una ficha en cola, repite el envío para incluir la nueva versión. Al reabrir o caducar la sesión, conecta la misma cuenta de Google. La cola compara cada revisión con el cuaderno y Drive antes de transferirla.

Los sitios reservados llegan a la campaña con ubicación aproximada y hora sustituida por las 12:00 UTC, sin nombres, texto libre ni archivos multimedia. Guarda el respaldo privado con los originales. Para un análisis autorizado en QGIS, descarga el ZIP marcando **Incluir fichas de ubicación reservada** y usa una carpeta de trabajo privada distinta de la campaña compartida. Los datos completos y los resúmenes pueden tener el mismo código y revisión.

Cada ficha debe tener un solo dispositivo de edición. Si recuperas una copia en otro teléfono, verifica las revisiones y gestiona los retiros desde el dispositivo de origen. La cuadrícula aproximada no garantiza anonimato. Evita subir cualquier registro que permita inferir un sitio sensible. Una edición no puede retirar un paquete que ya salió del dispositivo. Archivar y enviar oculta la ficha en la capa consolidada tras actualizar QGIS. Revisa aparte los permisos y las copias históricas de Drive, las descargas y los respaldos.

## Novedades de la versión 0.16.0

La ficha sigue ahora los métodos con los que se registra en campo a las aves, y en especial a las rapaces:

- **Datos de la salida**, que se repiten en cada ficha hasta empezar otra salida: protocolo (conteo en punto fijo, recorrido, vigilancia desde mirador o dormidero, registro ocasional), hora de inicio, duración, distancia recorrida, número de personas, lista completa y condiciones. Visibilidad, lluvia, neblina y nubosidad usan la escala de 1 a 3 de la hoja nacional de conteo del cóndor andino. Avisa cuando la lluvia, la neblina, el viento o el ruido reducen la detección (Ralph et al. 1995).
- **Datos de cada detección**: banda de distancia (menos de 25 m, 25 a 50 m, 50 a 100 m, más de 100 m, sobrevuelo), minuto del conteo (0 a 3, 3 a 5, 5 a 10), actividad, dirección y altura de vuelo, número por edad (adultos, subadultos, juveniles, sin determinar), sexo, código de reproducción de eBird y marcas o transmisores.
- **Hábitat o amenaza** con tipo de amenaza (tala, quema, cacería, persecución, envenenamiento, ataques a animales domésticos, tendidos eléctricos, perros, minería, vías).
- **Reserva automática** de la ubicación, como piden las bases de los Fondos FCAE 2027 (sección 21): especies sensibles, nidos y dormideros, códigos de reproducción que revelan un nido, aves marcadas o con transmisor, y conflictos o persecución.
- Interfaz: la campaña abierta aparece primero en Campañas; el menú muestra cuántas fichas faltan por enviar; cada ficha indica si está sin enviar, en cola o enviada, con su primera foto; archivar se puede deshacer; el mapa muestra tu ubicación; la sección Enviar separa el envío, QGIS, el respaldo y los datos de prueba.
- El complemento de QGIS 0.10.0 añade los campos nuevos al GeoPackage y muestra los códigos con su nombre en el formulario. Los paquetes y GeoPackages anteriores siguen siendo válidos.

### Correspondencia con Darwin Core

| Campo del paquete | Darwin Core |
| --- | --- |
| `uid` | `occurrenceID` |
| `recorrido`, `visita`, `punto`, `hora_inicio` | `eventID` (combinados), `locality`, `eventTime` |
| `protocolo` | `samplingProtocol` |
| `minutos`, `distancia_km` | `samplingEffort` |
| `observador`, `observadores` | `recordedBy`, número de personas en `samplingEffort` |
| `cantidad` | `individualCount` |
| `adultos`, `subadultos`, `juveniles`, `edad_nd` | `lifeStage` (una fila por clase al publicar) |
| `sexo` | `sex` |
| `actividad`, `reproduccion` | `behavior`, `reproductiveCondition` |
| `especie`, `nombre_cientifico` | `vernacularName`, `scientificName` |
| `certeza`, `revisor`, `fecha_revision` | `identificationVerificationStatus`, `identifiedBy`, `dateIdentified` |
| `precision_m`, `altitud_m` | `coordinateUncertaintyInMeters`, `minimumElevationInMeters` |
| `coordenada_generalizada` | `dataGeneralizations` e `informationWithheld` |
| `tipo` = `sin_deteccion` | `occurrenceStatus` = `absent` |

Fuentes: Ralph, Droege y Sauer (1995), *Managing and monitoring birds using point counts* (PSW-GTR-149); protocolos y códigos de reproducción de eBird; Darwin Core (TDWG); protocolo nacional de conteo simultáneo del cóndor andino (MAE); bases de los Fondos FCAE de Investigación 2027.

## Novedades de la versión 0.15.0

- Pide al navegador almacenamiento protegido y muestra el espacio usado en **Campañas → Datos de este dispositivo**.
- Avisa cuando hay una versión nueva y la activa solo cuando la persona toca **Actualizar ahora**.
- Nuevos campos **Visita**, **Punto** y **Quien observa**. Visita y observador se conservan para la ficha siguiente.
- El GPS promedia lecturas durante 20 s como máximo, guarda la altitud, marca si la coordenada vino del GPS o se escribió a mano y advierte si la precisión supera 30 m. Si ya diste permiso, empieza al anotar el primer dato de la observación. La hora se fija en ese momento. Puedes corregirla o usar «Vaciar ficha» antes de empezar otra.
- Las especies sensibles (águila andina, cóndor) marcan la ubicación como reservada también cuando se escribe el nombre.
- En campañas, las fichas reservadas se sincronizan con coordenadas generalizadas a dos decimales (unos 1,1 km) y las fichas archivadas viajan como retiro, sin evidencia, para que QGIS las oculte.
- Cada archivo de Drive lleva en su descripción el código y la revisión de sus fichas: los demás celulares ya no descargan paquetes completos para comparar.
- Las subidas a Drive van en fragmentos de 8 MB y se reanudan tras un corte.
- Las fotos se guardan hasta 2.400 px. Recuperar un respaldo trae también las revisiones más recientes.
- Complemento QGIS 0.9.0: campos nuevos, campo `fecha` de tipo fecha y hora, actualización automática de capas creadas con versiones anteriores, filtro de fichas archivadas y dirección de la app configurable con `app_page` en `drive.json`.
- Pruebas: `npm test` ejecuta las pruebas de la app y del lector de paquetes de QGIS.
