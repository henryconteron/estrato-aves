# Estrato Aves

**Cuaderno de campo sin conexión para el monitoreo de aves y su hábitat.** Registra una observación en el celular y abre ese mismo punto en QGIS con su ubicación, fotos y audio.

[**Abrir e instalar Estrato Aves**](https://henryconteron.github.io/estrato-aves/) · [Descargar el complemento de QGIS](https://henryconteron.github.io/estrato-aves/qgis/Estrato_Aves_QGIS.zip) · [Guía de campo](docs/guia.md)

<p align="center">
  <a href="docs/capturas/campanas.png"><img src="docs/capturas/campanas.png" width="32%" alt="Campañas. Crear una campaña, aceptar una invitación o practicar sin cuenta"></a>
  <a href="docs/capturas/registro.png"><img src="docs/capturas/registro.png" width="32%" alt="Nueva ficha en Sumaco. Conteo de diez minutos con el borrador guardado sin señal"></a>
  <a href="docs/capturas/recorrido.png"><img src="docs/capturas/recorrido.png" width="32%" alt="Mapa sin conexión con siete fichas y una ruta de ejemplo sobre una imagen de Sentinel-2"></a>
</p>

*Campaña, ficha y mapa en vista móvil. Los registros y el recorrido son ficticios. El fondo de Pacto Sumaco, Ecuador, procede de Sentinel-2.*

## Prueba el visor sin cuenta

Abre [Estrato Aves](https://henryconteron.github.io/estrato-aves/) y elige **Campañas → Probar el visor sin cuenta**. Compara dos visitas a seis puntos sin modificar ningún cuaderno.

- En **P01**, revisa las dos imágenes y elige qué harías. El visor explica su recomendación a partir de los indicios, la distancia entre posiciones y los días transcurridos.
- En **P02**, el equipo registró una parada sin detectar aves. En **P03**, falta una ficha visible y la visita queda sin confirmar.

[![Comparación de las visitas V2 y V1 en P01. El visor propone valorar otra visita y comprobar si se trata del mismo indicio.](docs/capturas/comparacion.png)](docs/capturas/comparacion.png)

### Abrir la práctica en QGIS

1. [Descarga el complemento](https://henryconteron.github.io/estrato-aves/qgis/Estrato_Aves_QGIS.zip) e instálalo en QGIS desde **Complementos → Administrar e instalar complementos → Instalar a partir de ZIP**.
2. En el visor de Estrato Aves, pulsa **Descargar práctica para QGIS**. Este segundo ZIP contiene las fichas de ejemplo.
3. En un proyecto vacío, elige **Estrato Aves → Importar paquete** y abre el ZIP de la práctica. En **P01 · V2** encontrarás una imagen y un audio simulado.

## Del mapa al campo y de vuelta

| Etapa | Qué puedes hacer |
| --- | --- |
| Preparar | Exportar desde QGIS recorridos, paradas, imágenes satelitales y ortofotos para consultarlos sin señal. |
| Coordinar | Crear una campaña privada en Google Drive e invitar al equipo por QR o enlace. Cada integrante usa una cuenta autorizada. |
| Registrar | Guardar el GPS, el esfuerzo de observación, los rasgos del ave y las evidencias. En campañas de Sumaco puedes comparar rasgos con el catálogo local. |
| Sincronizar | Al recuperar señal, abrir la app, conectar Drive y enviar las fichas nuevas o editadas. También puedes transferir un ZIP directamente a QGIS. |
| Revisar | Comparar visitas, consultar fotos y audios en el mapa y descargar totales en CSV. El equipo decide si conviene volver. |

## Instalar en el celular

Abre **[henryconteron.github.io/estrato-aves](https://henryconteron.github.io/estrato-aves/)** con conexión desde el navegador del teléfono.

- **[Android · Chrome](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=es)** — Abre el menú ⋮, elige **Instalar y crear acceso directo** y pulsa **Instalar**.
- **[iPhone · Safari](https://support.apple.com/es-lamr/guide/iphone/iphea86e5236/ios)** — Pulsa **Compartir → Agregar a Inicio**, activa **Abrir como app web** y toca **Agregar**.

Antes de salir, abre la campaña desde el icono, guarda el mapa y espera a que aparezca **Listo sin conexión**. Comprueba que puedes volver a abrirlo en modo avión.

## Desarrollo

[**Henry Patricio Conteron Moreta**](https://github.com/henryconteron) · Ingeniero en Geociencias

Diseñé el flujo de trabajo de campo, desarrollé la aplicación y escribí el complemento de QGIS. Cada ficha conserva un identificador y un número de revisión para que el equipo pueda actualizar una observación sin duplicar el punto.

- [Aplicación web instalable](aves.mjs) · JavaScript, almacenamiento local en [IndexedDB](cuaderno.mjs) y [caché sin conexión](sw.js).
- [Campañas](src/campanas/) · Google Drive con el permiso `drive.file` y control de revisiones.
- [Complemento de QGIS](qgis/estrato_aves/) · Python, PyQGIS, GeoJSON y GeoPackage.
- [Regla de comparación](revision.mjs) · Criterios de revisión y [pruebas reproducibles](pruebas/).

**Estado** · Aplicación 0.23.2 en mantenimiento · Complemento experimental 0.14.0. La validación de campo con usuarios de Sumaco sigue pendiente.

**Privacidad** · Las fichas reservadas se comparten con ubicación aproximada y sin adjuntos. El respaldo privado conserva los originales. [Consulta las precauciones de campo](docs/guia.md#trabajo-de-campo).

<sub>Fondo cartográfico de la captura del mapa · Contains modified Copernicus Sentinel data (2025, 2026).</sub>
