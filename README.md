# Heladería Favela

Tienda de helados artesanales para elegir una presentación, combinar gustos según el tamaño y enviar el pedido por WhatsApp. Hecha con HTML, CSS y JavaScript sin dependencias ni compilación; no incluye pagos, reservas ni confirmación automática.

## Ejecutar en esta computadora

Instalá Node.js 18 o posterior y ejecutá desde esta carpeta:

```powershell
npm.cmd run serve
```

Abrí `http://127.0.0.1:8080/` para la heladería y `http://127.0.0.1:8080/admin/` para el panel administrativo heredado. El servidor escucha únicamente en esta computadora. Para usar otro puerto: `node tools\servidor-local.mjs 8081`. Mantené la ventana abierta mientras lo uses.

## Datos y limitaciones

- La página pública muestra únicamente el configurador de helados de `data\helados.json`; el catálogo general de almacén no aparece en la tienda.
- `data\catalog.json` y `/admin/` se conservan para administración heredada. El catálogo inicial de ese panel copia **413 productos y 12 categorías** del respaldo validado de `inventario-almacen-pdf`; no se publica en la página de la heladería.
- El pedido no reserva productos; la heladería debe confirmar gustos y disponibilidad por WhatsApp.
- El WhatsApp se configura en `js\config.js`. Usá el número internacional sin espacios ni signos. Si falta o es inválido, se ofrece copiar el pedido en lugar de enviarlo.

## Identidad visual

La tienda usa una paleta fucsia y turquesa y una ilustración genérica de helados para la portada. La imagen es ilustrativa y no garantiza que la presentación real sea idéntica.

## Administrar el catálogo

En `/admin/` podés agregar, editar y eliminar productos del catálogo heredado; editar nombre, marca, categoría, precio, imagen y galería directamente en la tabla; y activar u ocultar productos. Un precio vacío significa “a consultar”. Los precios deben ser positivos; podés usar `1250,50` o `1.250,50`. Este panel no modifica los sabores ni los precios públicos de helados.

Los cambios se guardan como **borrador en este navegador** hasta presionar **Guardar**. El administrador conserva los borradores anteriores, incluso los que tenían una eliminación pendiente. En el servidor local se escribe `data\catalog.json`; en Cloudflare Pages se pide la contraseña y se guarda en GitHub. Si otra sesión cambió el catálogo, el panel conserva el borrador y exige una confirmación explícita para reemplazar la versión actual. Exportá una copia antes de reemplazarla. El aviso de publicación solo confirma que el sitio cambió después de comprobar el archivo público.

El panel importa y exporta CSV y JSON con vista previa. El CSV combina por ID o coincidencia exacta y no elimina los productos ausentes; podés elegir cuáles desactivar. El JSON debe ser un `catalog.json` de esta tienda: puede combinarse o reemplazar el catálogo tras una confirmación. Exportá **JSON** para un respaldo completo: el CSV contiene los campos editables y no incluye datos heredados de stock. La tienda no controla existencias; los valores anteriores se conservan en el JSON sin afectar el carrito. El respaldo JSON y las rutas de imágenes del inventario original tienen otro formato; para importar esa copia utilizá el procedimiento de la sección final.

El configurador de helados está en `data\helados.json`: allí se mantienen los gustos, las cuatro presentaciones, sus precios y el límite `maxFlavors`, además de los extras. Los límites son 2 sabores para 1/4 kg, 3 para 1/2 kg, 4 para 1 kg y 8 para 2 kg. Si se reduce el tamaño con demasiados sabores seleccionados, se pide quitar gustos antes de continuar, sin borrarlos automáticamente. Las combinaciones guardadas que exceden el nuevo límite se retiran del carrito con un aviso. En móvil se presenta en pasos de tamaño, gustos y confirmación; los extras se agregan directamente al pedido. La paleta visual está en `css\styles.css`; el selector usa muestras con gradientes y textura generada desde `assets\img\helado-texturas.webp`. La selección se conserva en la consulta y se incluye en el mensaje de WhatsApp.

Al abrir la página, un formulario solicita nombre de quien retira, muelle y río obligatorios, con un enlace de Google Maps opcional. Se incluyen en WhatsApp y en la copia del pedido; se pueden editar desde el carrito. Estos datos se mantienen solo en memoria durante la visita, no en almacenamiento persistente, y se vuelven a solicitar al recargar.

**Usar mi ubicación actual** solicita permiso de geolocalización y completa el enlace con las coordenadas sin abrir ventanas emergentes. Después, **Abrir en Google Maps** permite revisar el punto en otra pestaña con un clic explícito. Requiere HTTPS (o localhost) y un navegador compatible. La búsqueda admite una ubicación aproximada para no depender de una señal GPS precisa; revisá el punto antes de enviar el pedido. Si se rechaza el permiso o falla la ubicación, se informa cómo reintentar y se conserva la opción de pegar un enlace manualmente.

Para las fotos hay dos caminos, y ambos siguen disponibles: **Subir imagen…** abre el explorador de archivos de Windows, convierte la foto a WebP (hasta 800 px) y la sube al sitio, o podés escribir una ruta existente en `assets/products/` o una URL HTTPS sin claves ni tokens. La subida funciona con el servidor local (guarda el archivo en `assets\products`) y con Cloudflare Pages (lo guarda en GitHub y pide la contraseña del admin); en modo de exportación está deshabilitada. Cada archivo se llama `nombre-del-producto-<huella>.webp`, así que una subida nunca reemplaza otra foto, y pesa como máximo 1 MB. Cambiar una imagen o galería revoca su autorización hasta que la confirmes de nuevo. Los créditos de la imagen principal se editan en **Créditos**; incluí en modificaciones los autores, licencias y enlaces de todas las fotos adicionales cuando corresponda. Las fotografías anteriores sin confirmación explícita siguen visibles como antes y requieren revisión.

El pedido de helados permite consultar hasta 500 unidades por presentación o extra. Los gustos elegidos se conservan en el navegador y se incluyen en el mensaje de WhatsApp; el total es estimado y queda sujeto a confirmación.

## Guardar desde Cloudflare Pages

La función `functions\api\catalog.js` permite guardar el catálogo en GitHub desde una instalación de **Cloudflare Pages conectada a GitHub**. La rama debe estar configurada para publicar ese proyecto. Este código debe estar publicado en Pages antes de que el guardado remoto esté disponible.

Configurá en Cloudflare Pages → **Settings → Variables and secrets**, para el entorno de producción:

| Variable | Contenido |
|---|---|
| `ADMIN_PASSWORD` | Contraseña del administrador; guardar como secreto. |
| `GITHUB_TOKEN` | Token de GitHub con acceso de lectura y escritura a Contents únicamente en este repositorio; guardar como secreto. |
| `GITHUB_REPO` | Repositorio en formato `propietario/repositorio`. |
| `GITHUB_BRANCH` | Rama que publica Pages; opcional, por defecto `main`. |

No escribas contraseñas ni tokens en el repositorio ni los copies a entornos de vista previa. Volvé a desplegar después de cambiar las variables. Al guardar, la función verifica la contraseña y la versión del archivo antes de hacer el commit; el token permanece en el servidor. La función `functions\api\upload.js` usa las mismas variables para guardar en `assets/products/` las fotos que se suben desde el panel. Configurá Cloudflare Access u otra protección apropiada para **`/admin/*` y `/api/*`**, y aplicá límites de intentos: la contraseña de guardado por sí sola no protege la página ni limita ataques.

En un hosting estático sin la función (por ejemplo, GitHub Pages), el panel carga el catálogo en **modo de exportación** y explica que no puede guardar. Descargá el JSON y reemplazá `data\catalog.json` por el procedimiento de publicación correspondiente. El servidor local incluido solo acepta guardados del mismo origen y escucha en `127.0.0.1`; no lo expongas a Internet.

## Imágenes

La portada usa `assets\img\heladeria-favela.webp`, una imagen genérica generada para ilustrar conos, potes y texturas de helado; no representa una foto exacta del producto. `assets\products` y sus créditos corresponden al catálogo heredado del panel `/admin/`, no a la tienda pública.

## Optimizar las imágenes

Todas las fotos de `assets\products` están en WebP (máximo 800 px) y solo quedan las que usa el catálogo. Si copiás fotos a mano en esa carpeta, o reimportás el respaldo, ejecutá con Python y Pillow (`pip install pillow`):

```powershell
python tools\optimizar-imagenes.py          # informa rutas faltantes y archivos sin uso
python tools\optimizar-imagenes.py --apply  # borra lo que no se usa, convierte a WebP y actualiza data\catalog.json
```

Al convertir, las fotos con atribución agregan en sus créditos que fueron optimizadas. Guardá antes una copia (por ejemplo, un commit): el borrado no se puede deshacer desde la herramienta.

## Volver a importar el respaldo incluido

Con Python 3.9 o posterior, y la carpeta de referencia disponible:

```powershell
python tools\importar-inventario.py "C:\Users\User\Desktop\inventario-almacen-pdf"
```

El importador solo lee la carpeta de referencia y copia nombres, categorías, imágenes y créditos, sin ajustes privados. Se niega a reemplazar un catálogo existente. Para reemplazarlo deliberadamente, primero guardá una copia y agregá `--replace`: **se perderán los precios y otros datos cargados en la tienda**. El importador utiliza los archivos incluidos en la referencia; no lee ni sincroniza el IndexedDB del navegador.

Para ejecutar las pruebas: `npm.cmd test`.
