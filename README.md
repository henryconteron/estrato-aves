# Estrato Aves

Cuaderno de campo para registrar observaciones de aves y exportarlas a QGIS. Guarda fichas, fotos y audios en el dispositivo durante las salidas sin señal.

[**Abrir e instalar Estrato Aves**](https://henryconteron.github.io/estrato-aves/)

## Instalar en Android

1. Abre el enlace en Chrome con conexión a internet.
2. Toca **⋮ → Instalar app**. Si aparece **Instalar y crear acceso directo**, toca esa opción y luego **Instalar**.
3. Abre Estrato Aves desde su icono y espera a que indique **Listo sin conexión** antes de salir a campo.

## Campañas privadas

En el primer inicio elige **Crear campaña** y conecta la cuenta de Google que recibirá las salidas. Escribe el nombre de la campaña y, si quieres, la zona de trabajo. Para participar en una campaña existente, elige **Unirme a una campaña**, conecta el correo invitado y escanea el QR o pega la invitación. Una vez abierta, la campaña se puede usar sin señal en ese dispositivo.

El código de campañas está en [src/campanas](src/campanas). El panel gestiona los controles y las invitaciones por QR. El registro de cuadernos conserva la selección local por carpeta y cuenta. El adaptador de Drive comprueba los permisos y verifica cada entrega. Las fichas y la cola de cada cuaderno se guardan en IndexedDB.

Al cerrar una salida, la app prepara el paquete con las fotos y los audios de las fichas seleccionadas. Marca las ubicaciones reservadas antes de cerrar la salida. Si volviste a abrir la app, conecta la misma cuenta de Google para entregar los paquetes pendientes.
