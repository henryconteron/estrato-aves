# Guía de campo de Estrato Aves

[Volver a la portada](../README.md) · [Abrir la aplicación](https://henryconteron.github.io/estrato-aves/)

Usa **Campañas → Probar el visor sin cuenta** para practicar con datos simulados. Para una salida propia, abre tu campaña con conexión antes de ir al campo.

1. [Instalar y actualizar](#instalar-y-actualizar)
2. [Campañas privadas](#campañas-privadas)
3. [Planificar una salida sin señal](#planificar-una-salida-sin-señal)
4. [Trabajo de campo](#trabajo-de-campo)
5. [Visor institucional privado](#visor-institucional-privado)
6. [Correspondencia con Darwin Core](#correspondencia-con-darwin-core)
7. [Comprobaciones de mantenimiento](#comprobaciones-de-mantenimiento)

## Instalar y actualizar

Consulta los [pasos para Android y iPhone](../README.md#instalar-en-el-celular). Para usar la aplicación sin señal, abre primero el cuaderno desde el icono instalado y comprueba que puedas volver a entrar en modo avión.

**0.23.2 · En mantenimiento.** El desarrollo de nuevas funciones queda en pausa. Esta versión protege las coordenadas escritas a mano frente a lecturas tardías del GPS y conserva las fotos originales cuando cancelas una edición. El complemento de QGIS sigue en la versión 0.14.0.

Si ya la instalaste, termina la ficha abierta, descarga un respaldo privado y abre la app con conexión. Pulsa **Actualizar ahora** si aparece el aviso. Verifica la versión en **Campañas → Datos de este dispositivo** y vuelve a abrirla en modo avión antes de salir. No borres los datos del navegador para actualizar.

El acceso a Drive depende de la cuenta autorizada de cada campaña. Para conservar copias independientes, guarda el respaldo JSON del cuaderno y los ZIP para QGIS en un lugar protegido. El respaldo de fichas no sustituye las copias de los mapas y ortofotos.

## Campañas privadas

En el primer inicio elige **Crear campaña** y conecta la cuenta de Google que recibirá las salidas. Escribe el nombre de la campaña y, si quieres, la zona de trabajo. Para participar en una campaña existente, elige **Unirme a una campaña**, conecta el correo invitado y escanea el QR o pega la invitación. Una vez abierta, la campaña se puede usar sin señal en ese dispositivo.

Para invitar desde el celular principal, abre **Campañas**, conecta la cuenta propietaria si se solicita y escribe el correo de Google del participante. Toca **Dar acceso de edición y generar QR**. Puedes enviar el enlace por WhatsApp o correo, mostrar el QR en pantalla o guardar su imagen. Cada participante entra con el correo al que diste acceso.

Para entrar desde la app instalada, abre **Campañas → Unirme a una campaña → Escanear en vivo**. La cámara intenta leer el QR automáticamente. Centra el código con el borde blanco visible. Si la cámara no está disponible, usa **Tomar foto del QR**, **Elegir imagen** o pega el enlace. El lector procesa las imágenes en el dispositivo y cierra la cámara cuando termina. Puedes leer el código sin señal, pero necesitas conexión y una cuenta con acceso para pulsar **Unirme y abrir cuaderno**. El propietario también puede entrar desde otro teléfono con su cuenta.

Para repetir el primer inicio en un celular, abre **Campañas → Datos de este dispositivo → Empezar de cero**. Al confirmar, se eliminan los datos locales de todas sus campañas, incluidas las salidas pendientes. Las campañas y los archivos ya enviados a Drive se conservan.

El código de campañas está en [src/campanas](../src/campanas). El panel gestiona los controles y las invitaciones por QR. El registro de cuadernos conserva la selección local por carpeta y cuenta. El adaptador de Drive comprueba los permisos y verifica cada entrega. Las fichas y la cola de cada cuaderno se guardan en IndexedDB.

Al sincronizar sin señal, la app prepara la salida con las fichas pendientes del cuaderno. Antes de subirla, consulta los paquetes de la carpeta de la campaña en Drive y compara el código y la revisión de cada ficha. Si ya está todo en Drive, termina sin crear otro ZIP. Si solo falta una parte, envía esa parte con sus adjuntos. Marca los sitios reservados antes de cerrar la salida. La descarga manual sigue incluyendo la selección completa.

En **Evidencia → Grabar audio**, toca **Detener y adjuntar** para escuchar la grabación y guardar la ficha sin señal. También puedes adjuntar un archivo que ya tengas en el celular.

En QGIS, abre **Complementos → Estrato Aves → Sincronizar con Drive…**. El complemento 0.14.0 ofrece dos opciones.

- **Conectar con Google…** abre el navegador de la misma computadora. Conecta una cuenta con acceso, elige la carpeta de la campaña y pulsa **Traer fichas a QGIS**. Si el navegador pide permiso de red local, permite la conexión con QGIS. Google gestiona el inicio de sesión. El complemento recibe los paquetes y conserva una copia local con sus fotos y audios. Vuelve a sincronizar para recibir las siguientes salidas.
- **Usar carpeta local…** lee la campaña desde Drive para escritorio. Activa **Recepción automática desde Drive** para que QGIS incorpore los siguientes envíos mientras esté abierto.

## Planificar una salida sin señal

1. En QGIS usa el [complemento 0.14.0](../qgis/Estrato_Aves_QGIS.zip). Prepara en capas separadas las líneas de los recorridos y los puntos de parada. Identifica cada parada con un código único por recorrido. Usa el campo `recorrido` en ambas capas y `punto` en la de paradas. Para cada visita registra también su número en la ficha.
2. Carga una imagen satelital georreferenciada local, por ejemplo un GeoTIFF autorizado de Sentinel-2. Revisa fecha, nubes, sombras, permisos de redistribución y encuadre. En **Estrato Aves → Exportar plan de campo** selecciona las capas que vas a llevar. Se exportan todos los elementos de esas capas vectoriales, incluso fuera del encuadre. Recorta antes las capas si solo necesitas una parte. La imagen se limita al área de la vista. Registra su fuente y fecha.
3. Al finalizar la exportación, abre la conexión a Drive, elige la cuenta propietaria y la campaña y confirma **Compartir plan con la campaña**. También puedes cargar un .geojson desde **Mapa → Planificar salida → Cargar plan** y compartirlo desde la app. Conserva el archivo original aparte del respaldo de fichas. Cada miembro debe conectar su cuenta, abrir el mapa y comprobarlo en modo avión antes de la salida.
4. Toca un rombo o elige una parada en la lista. **Usar en ficha** copia los identificadores disponibles. Confirma el recorrido, mide la ubicación real y registra la visita. La línea es una referencia preparada en QGIS. Confirma la transitabilidad y el acceso con un guía. No se calcula una probabilidad de avistamiento.
5. En **Hábitat y perturbaciones** anota la cobertura dominante, el cierre aproximado del dosel, los indicios de perturbación y el cambio frente a una visita anterior. Deja vacío lo no registrado. Distingue «No evaluable» de una evaluación sin indicios. Describe en notas y fotografías lo que sustenta el registro. En QGIS se conservan los campos `cobertura`, `dosel`, `perturbacion`, `cambio_habitat` y `amenaza`. Usa el ZIP privado para trabajar con los originales reservados.

El plan admite un GeoJSON en WGS 84 (longitud y latitud, en ese orden) con Point, LineString y MultiLineString. El complemento acepta capas vectoriales en otros sistemas y las transforma. Si se omite el código de un punto, se usa su orden en el archivo (P1, P2…). Para visitas repetidas asigna códigos estables en QGIS. El límite por archivo es 10 MiB, con 100 líneas, 500 puntos y 30.000 vértices en total. La imagen de referencia se guarda con el norte arriba, sus límites, el crédito y la fecha. En el modo de imagen única el JPEG tiene hasta 2048 px por lado. Para análisis de cobertura, usa las bandas y máscaras del producto original en QGIS. Nunca compartas planes que revelen sitios sensibles.

### Mapas por teselas sin conexión

En **Exportar plan de campo**, elige un ráster local que tengas permiso de compartir. Encuadra tu área, comprueba el crédito y activa **Añadir teselas para ver más detalle sin señal**. Se incluye una vista previa y se divide la imagen en piezas de hasta 256 × 256 píxeles. El plan es un solo GeoJSON. Cada nivel duplica el tamaño de la vista anterior hasta un máximo de cuatro niveles y 8192 píxeles por lado. El límite de 10 MiB incluye las rutas, la imagen y la capa de cálculo. Si falta espacio o la imagen ya es pequeña, el complemento avisa y puede entregar menos niveles o una imagen única.

En **Mapa**, revisa el número de teselas del plan guardado, pon el dispositivo en modo avión, vuelve a abrirlo y acerca la zona de trabajo. La app lee las piezas visibles desde el equipo. El detalle disponible depende de la resolución original. Los valores de las mediciones proceden de la capa de cálculo, independiente del zoom. Si una descarga está incompleta, la app conserva el último plan válido.

La versión 0.20.0 admite los planes anteriores. Para compartir un plan con teselas usa el complemento 0.13.0 y la app 0.20.0 o posteriores en todo el equipo. Una versión antigua puede mostrar solo la vista previa y perder el detalle al volver a compartir el plan.

### Dos fondos sin conexión · ortofoto y Sentinel-2

La app 0.21.0 y el complemento 0.14.0 permiten guardar una ortofoto local junto al plan de cada campaña.

1. Prepara el plan habitual con Sentinel-2 y las capas de campo. Comprueba que la zona de interés aparezca al abrir **Mapa**.
2. En **Complementos → Estrato Aves → Exportar ortofoto sin conexión** elige una o varias hojas GeoTIFF o JP2 georreferenciadas. Deben estar orientadas al norte, en RGB de 8 bits con transparencia opcional, con la misma proyección, resolución y número de bandas. Para limitar el peso, encuadra el sector de trabajo antes de abrir la herramienta y marca **Limitar a la vista actual de QGIS**.
3. Registra el crédito y la fecha de la toma. Si hay varias fechas, escribe el intervalo en el crédito y la última fecha como referencia. Conserva los originales y respeta sus condiciones de uso.
4. En la app 0.22.0, la cuenta propietaria abre **Mapa → Ortofoto → Cargar ortofoto** y elige el archivo `.eaves` exportado en QGIS. Espera la confirmación de guardado. El archivo permanece local hasta pulsar **Compartir con la campaña** y confirmar la publicación en la carpeta privada de esa campaña. Comprueba antes las condiciones de distribución de la imagen y las ubicaciones sensibles. También puedes llevar el archivo a cada dispositivo por separado.
5. Cada invitado abre la campaña y conecta su cuenta de Google. Desde la versión 0.22.1, si faltan mapas, pulsa **Mapa → Autorizar mapas de Drive** y selecciona `estrato-mapa.geojson` y `estrato-ortofoto.eaves`, juntos o por separado. Google puede solicitar primero la carpeta y después los archivos. [El permiso limitado de Drive](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) evita solicitar acceso general. Una vez autorizado el archivo, pulsa **Mapa → Ortofoto → Descargar de Drive**. Comprueba el tamaño antes de aceptar. Usa wifi y mantén la app abierta hasta que confirme el guardado. Para comprobar si hay una nueva versión, pulsa el mismo botón. Si el archivo ya coincide, se evita otra descarga. Esta operación es independiente de la sincronización de fichas y del plan.
6. Activa el modo avión y vuelve a abrir el mapa. **Fondo** muestra el plan. **Ortofoto** superpone la imagen donde hay cobertura. **Comparar** permite deslizar la división entre la ortofoto a la izquierda y el fondo a la derecha. **Encuadrar** centra la ortofoto. **Quitar de aquí** conserva el plan, las fichas y la copia de Drive.

La app comprueba propietario, último editor, carpeta, tamaño y SHA-256 de `estrato-ortofoto.eaves`. Las actualizaciones usan el mismo archivo de Drive. La app solo ofrece publicar a la cuenta propietaria y rechaza cambios hechos por otros editores. Los permisos de edición de la carpeta en Drive se mantienen. Retirar una invitación impide nuevas descargas desde la carpeta, pero las copias ya guardadas permanecen en los dispositivos.

Al actualizar se necesita espacio adicional para la copia nueva. Si se interrumpe la descarga o los datos no coinciden, la versión anterior seguirá disponible. Vuelve a pulsar **Descargar de Drive** para reiniciar la descarga. Guarda aparte los originales porque borrar los datos del navegador también borra la copia local.

El archivo incluye varios niveles de detalle en teselas PNG de hasta 256 × 256 píxeles. El tamaño del píxel del nivel más detallado se calcula a partir del original. La transformación a WGS 84 usa vecino más cercano. Puede cambiar qué píxeles corresponden a la cuadrícula de salida. La compresión PNG es sin pérdida. No se añade detalle a Sentinel-2 ni se modifican los valores de la capa de cálculo. Para análisis de precisión usa los archivos fuente en QGIS.

El límite por ortofoto es de 2 GiB, 65 536 teselas y 65 536 píxeles por lado. El espacio disponible en el dispositivo puede ser menor. Si se supera algún límite, recorta el sector en QGIS. La herramienta evita reducir la resolución para que quepa.

### Capas y mediciones en el teléfono

Elige capas locales de referencia para componer un fondo plano en el orden del proyecto. Pueden ser polígonos, líneas u otras imágenes. No se transfieren el archivo de proyecto, los atributos arbitrarios ni las etiquetas. Las paradas y recorridos se eligen aparte y conservan su geometría y códigos. Los nombres se limitan a lo que se debe compartir. No uses capas de referencia con sitios sensibles.

Para cálculos añade un ráster local georreferenciado de una banda, su nombre y unidad. `estratoGrid` contiene una malla norte arriba en WGS 84, de hasta 192 × 192 valores por vecino más cercano, con factor de escala y desplazamiento aplicados. Las celdas sin valor se guardan como null. En **Mapa → Medir y consultar capas** mueve el mapa bajo la cruz y añade puntos o elige una línea. Longitud y área son medidas esféricas aproximadas. El área cierra el contorno. La media, el mínimo y el máximo corresponden a los vértices con dato. La diferencia se calcula entre los extremos. El cálculo temporal se pierde al recargar. Para análisis de precisión usa los originales en QGIS.

### Compartir un mapa y consultar fichas

El archivo `estrato-mapa.geojson` pertenece a la cuenta que creó la carpeta. Solo esa cuenta puede publicarlo desde Estrato. Los invitados conservan permisos de edición de la carpeta en Drive. La app comprueba propiedad, última modificación, tamaño y suma SHA-256. Si alguien cambia el archivo desde fuera de la app, se puede rechazar la actualización. Evita editarlo a mano. El plan compartido se actualiza con la cuenta conectada. Un plan local distinto solo se reemplaza con confirmación. Si quitas el plan, usa **Actualizar desde Drive** para recuperarlo.

El visor combina fichas propias y recibidas por identificador y revisión, filtra por origen y conserva las fotos y audios de las fichas ordinarias para consultarlas sin internet. Archivar o reservar una ficha y enviar la revisión la oculta en los visores de otros equipos al sincronizar. Las copias históricas y otros dispositivos sin conexión no se borran a distancia. La actualización requiere la app abierta y la cuenta conectada. Revisa el espacio libre y mantén copias privadas.

**Enviar al guardar en este cuaderno** es opcional e independiente para cada campaña, cuenta y equipo. Al activarlo se ponen en cola nuevas fichas, ediciones y retiros desde ese momento. Para enviar fichas anteriores usa Enviar. Al reabrir la app o caducar la sesión de Google, reconecta la misma cuenta. El permiso sigue siendo `drive.file`.

## Trabajo de campo

Espera a que la cabecera muestre **Listo sin conexión**. Guarda una ficha y abre **Enviar**. Elige el recorrido y toca **Poner en cola** sin señal o **Enviar** con Drive conectado. Con el envío manual, si editas una ficha en cola, repite el envío para incluir la nueva versión. Al reabrir o caducar la sesión, conecta la misma cuenta de Google. La cola compara cada revisión con el cuaderno y Drive antes de transferirla.

Los sitios reservados llegan a la campaña con ubicación aproximada y hora sustituida por las 12:00 UTC, sin nombres, texto libre ni archivos multimedia. Guarda el respaldo privado con los originales. Para un análisis autorizado en QGIS, descarga el ZIP marcando **Incluir fichas de ubicación reservada** y usa una carpeta de trabajo privada distinta de la campaña compartida. Los datos completos y los resúmenes pueden tener el mismo código y revisión.

Cada ficha debe tener un solo dispositivo de edición. Si recuperas una copia en otro teléfono, verifica las revisiones y gestiona los retiros desde el dispositivo de origen. La cuadrícula aproximada no garantiza anonimato. Evita subir cualquier registro que permita inferir un sitio sensible. Una edición no puede retirar un paquete que ya salió del dispositivo. Archivar y enviar oculta la ficha en la capa consolidada tras actualizar QGIS. Revisa aparte los permisos y las copias históricas de Drive, las descargas y los respaldos.

### Revisar una ficha

En **Fichas** busca por especie, recorrido o rasgos y pulsa **Editar y ver evidencia**. Revisa los adjuntos y guarda los cambios antes de enviar. Si cancelas la edición, se conserva la ficha guardada.

<img src="capturas/fichas.png" width="310" alt="Listado de ejemplo con una identificación probable de águila andina y una ficha de hábitat">

*Datos ficticios. Foto de referencia del águila andina de [Hugo Hulsberg](https://commons.wikimedia.org/wiki/File:Spizaetus_isidori_289601747.jpg), CC0.*

## Visor institucional privado

En **Campañas → Probar el visor sin cuenta** puedes comparar dos visitas simuladas. En V2 hay cinco puntos con ficha de seis previstos, dos con indicios y cuatro pares con foto. Elige una acción para ver el razonamiento. La práctica funciona sin señal después de la primera carga y no escribe en el cuaderno. Para probar el ZIP abre un proyecto vacío en QGIS.

La [regla R1](../revision.mjs) distingue una señal repetida de una comparación incierta. Requiere una ficha visible por visita, dos fotos, posiciones GPS a ≤15 m con precisión indicada ≤15 m, siete días completos de separación, cobertura definida coincidente, primera visita y repetición sin cambio visible. Si los indicios coinciden, dos «sí» sugieren valorar una nueva visita y dos «no» dejan el punto sin acción adicional por perturbación. Todo lo demás requiere revisión. El equipo debe comprobar legibilidad, rumbo, referencia e identidad del indicio y documentar su decisión fuera de la app. Son umbrales operativos del piloto. La regla no estima la presencia de aves.

Al actualizar desde Drive por primera vez con esta versión, se vuelven a leer los paquetes para recuperar el origen del GPS. Hazlo con conexión antes de salir. Las copias anteriores sin ese dato requieren revisión.

### Con datos de tu campaña

1. Guarda el plan con sus puntos en **Mapa** y usa los mismos códigos de recorrido, punto y visita en las fichas. Las visitas V1 y V2 están disponibles de entrada. Otros nombres se incorporan al registro de la primera ficha con códigos completos. Se respetan mayúsculas y acentos.
2. Abre **Mapa → Visor institucional**. Elige el recorrido, la visita principal y la visita con la que quieres comparar. Las opciones del visor son independientes de los filtros del mapa. El plan se puede ocultar en el mapa sin perder sus puntos en el panel.
3. Revisa las alertas y elige un punto. Las fichas de hábitat y parada sin detección se cuentan por punto y visita. Las de aves se consultan en el mapa por separado. Si hay varias fichas en la misma parada, coteja la principal con el control. Una parada sin ficha visible queda sin confirmar. Puede haber información reservada o pendiente de sincronización.
4. Cuando hay una sola ficha por visita, el visor muestra la primera foto de cada una si está disponible. **Ver en mapa** centra el registro y permite consultar sus adjuntos. Comprueba los encuadres y el control de campo antes de interpretar un cambio. En una segunda visita registra primero lo observado y deja la comparación para después.
5. **Descargar totales privados** guarda localmente un CSV de la visita y comparación seleccionadas. El filtro de alertas solo cambia la lista. El CSV omite códigos y texto libre. Lleva por separado una referencia privada de qué selección generó cada archivo.

El visor funciona con datos ya guardados en el dispositivo. Para recibir nuevas observaciones hace falta conexión y acceso a la campaña. El visor respeta el cuaderno abierto y excluye las fichas reservadas. No crea un rol de auditor, una cuenta institucional ni una página de acceso público. Protege tanto el equipo como las exportaciones. La lectura del panel es provisional. La proporción recuperada en QGIS requiere cotejar también las paradas que fallaron. La decisión sobre una nueva visita corresponde al equipo, según el protocolo.

## Historial de versiones

### Versión 0.16.0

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

### Versión 0.15.0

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
## Comprobaciones de mantenimiento

Desde la raíz del proyecto, ejecuta `node --test pruebas/*.test.mjs` y `python -I -m unittest discover -s pruebas -p "test_*.py"`. Si tu sistema usa `python3`, puedes ejecutar ambas con `npm test`.

La prueba opcional `node pruebas/campo.cjs` requiere Playwright y Chromium. Usa un perfil temporal y datos ficticios para probar sin red el GPS, el borrador, los adjuntos, la edición, el respaldo y la exportación. No accede a una cuenta real de Drive. Para usar Edge define `ESTRATO_CHANNEL=msedge`. Para la segunda prueba puedes indicar la ruta de otro navegador Chromium en `ESTRATO_SECOND_BROWSER`.
