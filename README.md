# Substack Studio

Aplicación de escritorio para Linux que permite escribir en Markdown, guardar borradores y publicar directamente en tu newsletter de Substack sin abrir el navegador.

> Proyecto no oficial e independiente. No está afiliado, respaldado ni patrocinado por Substack, Inc.

## Qué incluye

- **Modo día y modo noche**: tema claro cálido y tema oscuro con el mismo lenguaje visual. El botón sol/luna de la barra lateral (o `Ctrl+Shift+L`) cambia el tema al instante; si eliges uno manualmente se recuerda en `localStorage`, y mientras no elijas sigue en vivo la preferencia del sistema. Toda la interfaz (editor, barra lateral, modales, avisos y ajustes) usa variables de tema con contraste revisado.
- **Ajustes por pestañas**: Substack, DeepL y Mastodon separados en pestañas con indicador de conexión, en lugar de una lista larga.
- **Atajos de teclado**: `Ctrl+Shift+N` nuevo artículo, `Ctrl+Shift+L` cambiar tema y `Ctrl+Shift+P` publicar (además de `Ctrl+S`, `Ctrl+B`, `Ctrl+I`, `Ctrl+K` en el editor).
- **Accesibilidad**: los modales atrapan el foco, enfocan el primer control y lo devuelven al cerrar; la lista de artículos usa botones nativos independientes para seleccionar y eliminar, sin controles interactivos anidados.
- **Restaurar copias**: desde «Opciones de publicación → Restaurar última copia» puedes recuperar el artículo tal como estaba antes del último reemplazo por traducción (se guarda antes una copia del estado actual).
- Editor Markdown con vista previa en tiempo real (modos Escribir, Dividir y Vista previa).
- Barra de formato: negrita, cursiva, tachado, encabezados H2/H3, enlaces, citas, código en línea, bloques de código, listas, separadores e imágenes.
- Imágenes: se importan a la biblioteca local y se suben a Substack al guardar/publicar (límite de 25 MB por imagen), con caché por hash para no volver a subir la misma imagen en cada envío. Puedes insertarlas desde el selector, pegarlas desde el portapapeles o arrastrarlas al editor. Se insertan con texto alternativo vacío para no crear leyendas no deseadas; escribe `![leyenda](ruta)` si quieres una.
- Portada: se elige desde el editor y se sube como `cover_image` de la entrada.
- Guardar borradores en Substack y publicar en la web, con opción de enviar (o no) el email a suscriptores.
- Actualización de entradas ya publicadas sin reenviar email ni cambiar la fecha de publicación.
- Autoguardado local con guardado forzado al cambiar de artículo, cerrar la app o pulsar `Ctrl+S`. Las escrituras se serializan y llevan número de revisión para que una escritura antigua nunca sobrescriba una nueva.
- Indicador de «Cambios sin sincronizar» cuando el artículo local difiere de lo último enviado a Substack.
- Botón **Comprobar estado en Substack** para refrescar si la entrada está publicada o en borrador (por ejemplo, si la despublicaste desde la web).
- Slug editable (se genera a partir del título) con detección de conflictos: si ya está en uso, la app avisa, bloquea la publicación y permite corregirlo.
- Si falla un paso después de crear el borrador (publicación, red, cookie), el ID se guarda al instante y los reintentos actualizan la misma entrada en vez de duplicarla. Los POST no se reintentan ante errores ambiguos para evitar duplicados o emails dobles.
- **Traducción con DeepL**: traduce el artículo completo (título, subtítulo y cuerpo) desde el botón **Traducir** del editor. Detecta automáticamente si la clave es Free (`:fx`) o Pro, carga los idiomas disponibles y el soporte de tono desde DeepL, muestra el saldo de caracteres, permite elegir tono (formal/informal) y contexto, y ofrece una vista previa antes de aplicar. Puedes crear una copia nueva o reemplazar el artículo actual (con copia de seguridad automática). Conserva formato, código (también con varias comillas invertidas), URLs, destinos de enlaces, referencias, imágenes y tablas; agrupa párrafos multilínea, divide textos largos por bytes y permite cancelar una traducción en curso.
- **Markdown más completo**: enlaces e imágenes de referencia (`[texto][ref]`, `![alt][ref]` con su definición), código en línea con múltiples backticks, vallas de código con tildes o cuatro o más backticks, y vista previa que resuelve imágenes locales referenciadas.
- **Publicar en Mastodon**: conecta tu cuenta con la URL de tu servidor y un token de acceso. Crea la aplicación con los scopes `read:accounts`, `write:statuses` y `write:media` (o `read` y `write`); no hacen falta la clave de cliente ni el secreto. Desde el botón **Mastodon** del editor puedes publicar un estado con texto, visibilidad (público, no listado, solo seguidores, mencionados), aviso de contenido (CW), enlace opcional al artículo publicado en Substack y la portada como imagen adjunta con texto alternativo. El contador incluye el CW, cuenta los enlaces como `characters_reserved_per_url`, las menciones como `@usuario` y los emojis por grafemas, igual que Mastodon. Los reintentos usan el mismo `Idempotency-Key` para no duplicar el estado y, si no se puede confirmar el resultado, se avisa antes de reintentar. Tras publicar se guarda el enlace del estado en el artículo.
- **Inicio de sesión integrado en Substack**: en Ajustes → Substack puedes pulsar «Iniciar sesión en Substack» para abrir una ventana de login propia (con sesión persistente) en la que entrar con contraseña o proveedor; la app captura `connect.sid` automáticamente, verifica la conexión y guarda la configuración, sin abrir DevTools ni copiar la cookie. Mientras espera, puedes pulsar «Comprobar ahora», pegar un enlace de acceso recibido por email para abrirlo en esa misma ventana, o cancelar. Si el enlace se abre en Firefox, la app lee automáticamente las cookies `connect.sid`/`substack.sid` del perfil de Firefox (incluido Snap/Flatpak) cada pocos segundos, la importa y cierra la ventana sola. También acepta `substack.sid` de la propia ventana de login y descarta cookies caducadas o de una cuenta sin acceso a la publicación. Si Substack deja la sesión en `substack.com`, la app vuelve automáticamente a la página de publicación para capturar la cookie del dominio correcto. También puedes seguir pegando la cookie manualmente.
- Conexión mediante cookie de sesión `connect.sid`; la cookie, la clave de DeepL y el token de Mastodon se quedan en el proceso principal, el renderer solo recibe mensajes/errores ya validados y nunca ve sus valores.
- Limpieza de imágenes huérfanas al eliminar artículos y al iniciar la app.
- CSP estricta en producción y protocolo local limitado a imágenes de la biblioteca.

## Artefactos ya generados

En `release/` están los paquetes listos para usar:

- `substack-studio-0.9.3-x86_64.AppImage` (~122 MB)
- `substack-studio-0.9.3-amd64.deb` (~98 MB)
- `linux-unpacked/substack-studio` (ejecutable sin empaquetar)

### AppImage

```bash
chmod +x release/substack-studio-0.9.3-x86_64.AppImage
./release/substack-studio-0.9.3-x86_64.AppImage
```

En sistemas sin FUSE 2 (algunas versiones recientes de Ubuntu) instala `libfuse2`/`libfuse2t64`, ejecuta el AppImage con `--appimage-extract-and-run`, o usa el paquete `.deb`.

### Debian / Ubuntu

```bash
sudo apt install ./release/substack-studio-0.9.3-amd64.deb
substack-studio
```

El paquete `.deb` incluye entrada de menú, iconos en varios tamaños, licencia y perfil AppArmor; el script de instalación activa el sandbox SUID solo si el sistema no soporta namespaces de usuario.

### Verificar integridad

```bash
cd release && sha256sum -c SHA256SUMS
```

## Conectar con Substack

Substack no ofrece una API pública de publicación. La app usa los mismos endpoints internos que el editor web, autenticándose con la cookie de tu sesión:

1. Abre tu publicación en el navegador con la sesión iniciada.
2. Pulsa `F12` → **Aplicación** (Chrome, Brave, Edge) o **Almacenamiento** (Firefox) → **Cookies**.
3. Selecciona el dominio de tu publicación y copia el valor de `connect.sid` (empieza por `s%3A`).
4. En la app pulsa **Sin conexión / Conectar para publicar**, escribe la URL de tu publicación (`https://tu-publicacion.substack.com` o tu dominio propio) y pega la cookie.
5. Pulsa **Conectar y verificar**.

La cookie caduca cada 2–4 semanas. Cuando eso pase, la app mostrará un error de autenticación y bastará con repetir los pasos para pegar una nueva.

## Uso

- **Nuevo artículo**: crea un artículo local vacío y lo guarda al instante.
- **Guardar borrador**: crea o actualiza la entrada en Substack como borrador (no visible en la web). En una entrada ya publicada, guarda los cambios como borrador pendiente sin tocar la versión pública.
- **Publicar**: publica ahora. El diálogo permite elegir si se envía email a los suscriptores (desmarcado por defecto).
- **Actualizar publicado**: reemplaza el contenido público por la versión actual del editor sin enviar email.
- **Opciones de publicación**: muestra el slug, el ID de Substack, la última sincronización, avisos de conflictos/cambios pendientes y los enlaces para abrir/ver la entrada o comprobar su estado en Substack.
- Atajos del editor: `Ctrl+B` negrita, `Ctrl+I` cursiva, `Ctrl+K` enlace, `Ctrl+S` guardar localmente, `Tab` / `Shift+Tab` indentar, y pegar/arrastrar imágenes.
- `<!-- paywall -->` en una línea propia se convierte en el nodo de paywall de Substack (solo se admite uno; los adicionales se omiten con un aviso).
- **Mastodon**: abre el compositor de estados. Puedes editar el texto sugerido a partir del título del artículo, elegir visibilidad y CW, incluir el enlace si el artículo ya está publicado en Substack y adjuntar la portada con texto alternativo. Al publicar se muestra el enlace del estado y queda disponible en «Opciones de publicación → Ver en Mastodon».
- **Traducir**: abre el diálogo de DeepL. Elige idioma original (o detección automática) y destino, tono y contexto opcionales, si quieres traducir también título/subtítulo, y si prefieres **crear un artículo nuevo** (por defecto, sin enlace a Substack) o **reemplazar el artículo actual**. Al traducir se muestra una vista previa con el idioma detectado; puedes volver atrás o aplicar. Si reemplazas, se guarda una copia de seguridad previa en `backups/`. La traducción se guarda en local; para enviarla a Substack usa después «Guardar borrador» o «Publicar». Puedes cancelar una traducción en curso con «Cancelar traducción».

## Dónde se guardan los datos

En Linux, dentro de `~/.config/Substack Studio/` (se respeta `XDG_CONFIG_HOME`):

- `articles/*.json`: artículos con título, subtítulo, slug, Markdown, portada, estado e IDs de Substack.
- `assets/`: imágenes y portadas importadas.
- `settings.json`: URL de la publicación, IDs, cookie de Substack, clave de API de DeepL y datos/token de Mastodon. Los secretos se guardan cifrados con `safeStorage` de Electron solo si hay un llavero real (libsecret/kwallet); si el backend es `basic_text` o no hay llavero, se guardan en el archivo con permisos `0600` y la interfaz lo indica así.
- `backups/`: copias de seguridad automáticas del artículo antes de reemplazarlo con una traducción (se conservan las 30 más recientes).

El artículo local es la fuente de verdad: los cambios se guardan primero en disco y solo se envían a Substack cuando pulsas guardar/publicar/actualizar.

## Limitaciones conocidas

- **API no oficial**: si Substack cambia sus endpoints internos, alguna operación puede dejar de funcionar hasta actualizar la app.
- **Tablas**: el esquema de Substack no tiene nodo de tabla; al publicar se envían como bloque de código con un aviso (aunque DeepL sí traduce sus celdas antes).
- **HTML crudo**: se omite con un aviso porque Substack lo publicaría como texto literal.
- **Actualizar un publicado** regenera el cuerpo desde Markdown; los bloques nativos creados solo en el editor web (vídeos, incrustaciones, botones, etc.) se reemplazan.
- **Slug duplicado**: si el slug ya existe en otra entrada, Substack rechaza fijarlo; la app avisa, bloquea la publicación hasta que lo cambies y muestra la nota en «Opciones de publicación».
- El autoguardado es solo local: para enviar cambios a Substack hay que usar «Guardar borrador», «Publicar» o «Actualizar publicado».
- **DeepL**: el código, las URLs, los destinos de enlaces, las referencias, listas de tareas y notas al pie se protegen para que no se alteren; las etiquetas Markdown se reconstruyen a partir de la respuesta XML de DeepL y, si DeepL alterara el formato, la app cancela la traducción y no aplica nada. Los párrafos multilínea se traducen juntos, los textos largos se dividen por bytes y se pueden cancelar a mitad. Las tablas se traducen celda a celda (aunque al publicar Substack las sigue enviando como bloque de código). La traducción es automática pero conviene revisarla antes de publicar. El límite de caracteres depende de tu plan de DeepL y se comprueba antes de empezar. No incluye gestión de glosarios de DeepL.
- **Mastodon**: publica estados simples con una imagen adjunta; no incluye hilos, respuestas, encuestas, edición ni programación de estados. La subida de imágenes admite PNG, JPG, GIF, WEBP, AVIF y BMP (hasta 25 MB) y espera a que el servidor termine de procesarlas; si la publicación falla tras subir la imagen, se intenta borrar el medio huérfano.
- No incluye programación de publicaciones, Notes ni importación de borradores ya existentes en Substack; las listas anidadas y las tablas nativas siguen siendo limitaciones del conversor.

## Desarrollo

Requisitos: Node.js 22+ y Linux con entorno gráfico (para empaquetar, `electron-builder` descarga sus herramientas).

```bash
npm install
npm run dev         # Vite + Electron en modo desarrollo
npm test            # Tests unitarios (conversor, API, almacén, huellas)
npm run test:e2e    # Build + flujo e2e con Substack y DeepL simulados (Playwright)
npm run build       # Compila el renderer en dist/
npm run dist        # Genera AppImage y .deb en release/
```

En un entorno sin pantalla, ejecuta el e2e con `xvfb-run -a npm run test:e2e`. El e2e no toca Substack, DeepL ni Mastodon reales: levanta un servidor falso (con `SUBSTACK_STUDIO_DEEPL_BASE` apuntando a él) y comprueba autoguardado, cambios sin sincronizar, publicación, actualización, fallo a mitad con reintento sin duplicados, conflicto de slug, comprobación de estado remoto, limpieza de imágenes, traducción con DeepL (idiomas dinámicos, vista previa, copia, reemplazo con backup y cancelación) y publicación en Mastodon (texto, enlace, visibilidad, CW y guardado del enlace del estado).

Estructura:

- `electron/main.cjs`: ventana, IPC, protocolo local de imágenes y flujo de guardado/publicación.
- `electron/api.cjs`: cliente HTTP de la API interna de Substack (reintentos seguros, errores, subida de imágenes).
- `electron/deepl.cjs`: cliente de la API de DeepL (endpoint Free/Pro, uso, traducción XML por lotes y errores).
- `electron/mastodon.cjs`: cliente de la API de Mastodon (verificación de cuenta, configuración de instancia, subida de medios con sondeo, publicación con `Idempotency-Key` y errores mapeados).
- `electron/translate.cjs`: traducción de Markdown preservando formato, código, enlaces, URLs e imágenes mediante XML etiquetado y validación del resultado.
- `electron/markdown.cjs`: conversor Markdown → ProseMirror (formato que guarda Substack).
- `electron/store.cjs`: biblioteca local con control de revisión, escritura atómica, imágenes gestionadas y limpieza de huérfanos.
- `electron/settings.cjs`: conexión y almacenamiento de la cookie según el backend de cifrado real.
- `electron/fingerprint.cjs` y `src/lib/fingerprint.js`: huella de contenido para detectar cambios locales sin sincronizar.
- `electron/preload.cjs` y `src/lib/api.js`: puente IPC aislado; los errores con código/estado/datos parciales se reconstruyen en el renderer.
- `tests/`: tests unitarios (`*.test.cjs`) y flujo e2e (`e2e.cjs`).
- `src/`: interfaz React (sidebar, editor, vista previa, modales y estilos).

Repositorio: https://github.com/gallardoalba/substack-studio

Los instaladores generados no se versionan en el repositorio (están en `release/` y en `.gitignore`); si quieres distribuirlos, publícalos como artefactos de una Release de GitHub.
