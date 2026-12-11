# Estrato Aves

Cuaderno de campo para registrar observaciones de aves y exportarlas a QGIS. Guarda fichas, fotos y audios en el dispositivo durante las salidas sin señal.

[**Abrir e instalar Estrato Aves**](https://henryconteron.github.io/estrato-aves/)

## Instalar en Android

1. Abre el enlace en Chrome con conexión a internet.
2. Toca **⋮ → Instalar app**. Si aparece **Instalar y crear acceso directo**, toca esa opción y luego **Instalar**.
3. Abre Estrato Aves desde su icono y espera a que indique **Listo sin conexión** antes de salir a campo.

## Campañas privadas

En el primer inicio elige **Crear campaña** y conecta la cuenta de Google que recibirá las salidas. Escribe el nombre de la campaña y, si quieres, la zona de trabajo. Para participar en una campaña existente, elige **Unirme a una campaña**, conecta el correo invitado y escanea el QR o pega la invitación. Una vez abierta, la campaña se puede usar sin señal en ese dispositivo.

Para invitar desde el celular principal, abre **Campañas**, conecta la cuenta propietaria si se solicita y escribe el correo de Google del participante. Toca **Dar acceso de edición y generar QR**. Puedes enviar el enlace por WhatsApp o correo, mostrar el QR en pantalla o guardar su imagen. Cada participante entra con el correo al que diste acceso.

Para repetir el primer inicio en un celular, abre **Campañas → Datos de este dispositivo → Empezar de cero**. Al confirmar, se eliminan los datos locales de todas sus campañas, incluidas las salidas pendientes. Las campañas y los archivos ya enviados a Drive se conservan.

El código de campañas está en [src/campanas](src/campanas). El panel gestiona los controles y las invitaciones por QR. El registro de cuadernos conserva la selección local por carpeta y cuenta. El adaptador de Drive comprueba los permisos y verifica cada entrega. Las fichas y la cola de cada cuaderno se guardan en IndexedDB.

Al sincronizar sin señal, la app prepara la salida con las fichas pendientes del cuaderno. Antes de subirla, consulta los paquetes de la carpeta de la campaña en Drive y compara el código y la revisión de cada ficha. Si ya está todo en Drive, termina sin crear otro ZIP. Si solo falta una parte, envía esa parte con sus adjuntos. Marca los sitios reservados antes de cerrar la salida. La descarga manual sigue incluyendo la selección completa.

En **Evidencia → Grabar con el micrófono**, toca **Detener y adjuntar** para escuchar la grabación y guardar la ficha sin señal. También puedes adjuntar un archivo que ya tengas en el celular.

En QGIS, abre **Complementos → Estrato Aves → Sincronizar con Drive…**. El complemento 0.8.0 ofrece dos opciones:

- **Conectar con Google…** abre el navegador de la misma computadora. Conecta una cuenta con acceso, elige la carpeta de la campaña y pulsa **Traer fichas a QGIS**. Si el navegador pide permiso de red local, permite la conexión con QGIS. Google gestiona el inicio de sesión. El complemento recibe los paquetes y conserva una copia local con sus fotos y audios. Vuelve a sincronizar para recibir las siguientes salidas.
- **Usar carpeta local…** lee la campaña desde Drive para escritorio. Activa **Recepción automática desde Drive** para que QGIS incorpore los siguientes envíos mientras esté abierto.

## Novedades de la versión 0.15.0

- Pide al navegador almacenamiento protegido y muestra el espacio usado en **Campañas → Datos de este dispositivo**.
- Avisa cuando hay una versión nueva y la activa solo cuando la persona toca **Actualizar ahora**.
- Nuevos campos **Visita**, **Punto** y **Quien observa**. Visita y observador se conservan para la ficha siguiente.
- El GPS promedia lecturas durante 20 s como máximo, guarda la altitud, marca si la coordenada vino del GPS o se escribió a mano y advierte si la precisión supera 30 m. Empieza solo al abrir una ficha nueva si el permiso ya está concedido.
- Las especies sensibles (águila andina, cóndor) marcan la ubicación como reservada también cuando se escribe el nombre.
- En campañas, las fichas reservadas se sincronizan con coordenadas generalizadas a dos decimales (unos 1,1 km) y las fichas archivadas viajan como retiro, sin evidencia, para que QGIS las oculte.
- Cada archivo de Drive lleva en su descripción el código y la revisión de sus fichas: los demás celulares ya no descargan paquetes completos para comparar.
- Las subidas a Drive van en fragmentos de 8 MB y se reanudan tras un corte.
- Las fotos se guardan hasta 2.400 px. Recuperar un respaldo trae también las revisiones más recientes.
- Complemento QGIS 0.9.0: campos nuevos, campo `fecha` de tipo fecha y hora, actualización automática de capas creadas con versiones anteriores, filtro de fichas archivadas y dirección de la app configurable con `app_page` en `drive.json`.
- Pruebas: `npm test` ejecuta las pruebas de la app y del lector de paquetes de QGIS.
