# Pliego

Editor de PDF que funciona en el navegador. Los archivos nunca se suben a un servidor: todo se procesa en tu equipo.

## Qué hace hoy (Fase 1)

- Abrir uno o varios PDF (botón, `Ctrl O` o arrastrándolos a la ventana).
- Vista **Leer**: páginas a tamaño real con zoom (`Ctrl +` / `Ctrl −`, o `Ctrl` + rueda) y miniaturas al costado.
- Vista **Ordenar**: arrastra las páginas para cambiar su orden.
- Girar, eliminar y extraer páginas; unir varios PDF en uno.
- Deshacer y rehacer todo (`Ctrl Z` / `Ctrl Shift Z`).
- Descargar el resultado (`Ctrl S`). Pulsa `?` para ver todos los atajos.

## Fase 2: anotaciones

En la vista **Leer**, la paleta de la izquierda tiene:

| Herramienta | Tecla | Qué hace |
|---|---|---|
| Seleccionar | `V` | Mueve, cambia de tamaño, duplica (`Ctrl D`) y borra (`Supr`) anotaciones. Sobre el texto de la página, lo elige para copiarlo o marcarlo |
| Texto nuevo | `T` | Clic para escribir; arrastra para fijar el ancho. Doble clic o `Enter` lo edita |
| Resaltar | `H` | Arrastra sobre el texto para resaltarlo línea por línea, o pulsa una palabra. Lejos del texto, marca un recuadro libre |
| Subrayar / Tachar | `S` / `X` | Igual que resaltar, con una línea bajo el texto o a través de él |
| Nota | `N` | Deja una nota en la página; su texto se escribe en el panel de comentarios |
| Dibujar | `D` | Trazo a mano alzada |
| Rectángulo / Elipse | `U` / `O` | Con contorno o relleno (un rectángulo blanco sirve para tapar) |
| Flecha | `A` | `Shift` la fija en ángulos de 45° |
| Imagen | `I` | PNG, JPG, WebP, GIF o SVG |
| Firma | `F` | Dibújala una vez; queda guardada en este navegador |
| Sello | `L` | Aprobado, Pagado, Rechazado… o tu propio texto, con la fecha del día si quieres |

Todo lo que ves se dibuja igual en el PDF descargado, también en páginas que ya venían giradas.

El resaltador sigue el texto de la página en cualquier dirección, también en páginas giradas. En una página escaneada, primero reconoce su texto (OCR) y después se resalta igual.

## Fase 6: revisar documentos

- **Elegir texto:** con la flecha, arrastra sobre el texto de la página o haz doble clic en una palabra. Aparece una barra para **Copiar** (`Ctrl C`), **Resaltar**, **Subrayar**, **Tachar** o **Comentar**.
- **Buscar** (`Ctrl F`): encuentra palabras en todas las páginas sin importar tildes ni mayúsculas, también en páginas escaneadas cuyo texto ya se reconoció. `Enter` y `Shift Enter` van de un resultado a otro; **Resaltar todos** marca cada uno en un solo paso que se deshace de una vez.
- **Comentarios:** el panel lista las notas y el texto marcado de todo el documento en orden de página. Desde ahí se escribe cada nota, se va a su página y se borra. Tu nombre queda como autor de las notas nuevas.
- **En el PDF descargado:** las notas son comentarios reales del PDF (con texto, autor y fecha) que cualquier lector muestra en su lista de comentarios. Subrayados, tachados y sellos se dibujan en la página.

## Fase 7: páginas y documento

Todo está en el menú **Documento** de la barra superior.

- **Insertar:** una página en blanco (del tamaño de la anterior) u otro PDF después de la página que lees o de las que elegiste. **Duplicar** copia las páginas con sus anotaciones justo después de cada una.
- **Recortar:** quita márgenes en milímetros, tal como ves la página, o pulsa **Ajustar al contenido** para que cada página se recorte a lo que tiene escrito. Se aplica a la página actual, a las elegidas o a todas, y **Quitar recorte** lo deshace. Lo recortado no se borra: el PDF guarda la página entera con un marco de recorte.
- **Encabezado, pie y números:** seis lugares (arriba y abajo; izquierda, centro y derecha) con datos que se rellenan solos: número de página, total, fecha y nombre del archivo. Elige tamaño, letra, color, margen y el primer número; la portada puede ir sin número.
- **Marca de agua:** BORRADOR, CONFIDENCIAL, COPIA… o tu texto, en diagonal u horizontal, con color y transparencia. Se hace más pequeña si no cabe.
- **Marcadores:** el índice del documento. Se añaden en la página que lees (con su título como nombre), se renombran, se ordenan y se anidan hasta cinco niveles. Los marcadores de los PDF que abres se conservan, y al descargar salen como el índice que muestra cualquier lector.
- **Dividir en varios PDF:** cada N páginas, por rangos (`1-3, 4-8, 9-`), en cada marcador de primer nivel o una página por archivo. Se descarga un ZIP; cada parte lleva sus anotaciones, encabezado y marca de agua, con su propia numeración.
- **Propiedades:** título, autor, asunto y palabras clave, que se guardan dentro del PDF.

### Fuentes

- **Incluidas:** Liberation Sans, Serif y Mono (licencia OFL). Tienen las mismas medidas que Arial, Times New Roman y Courier New, y admiten tildes, ñ y signos de apertura.
- **De tu equipo:** en Chrome y Edge, elige "Usar las fuentes de mi equipo…" en la lista de fuentes y da permiso. Pliego usa tus fuentes instaladas (Arial, Calibri…) y las incrusta en el PDF al descargar; los archivos de fuente no salen de tu computadora.

## Fase 8: seguridad

- **Proteger con contraseña** (menú Documento): una contraseña para abrir el PDF y, si quieres, límites a lo que se puede hacer con él (imprimir, copiar, cambiar, comentar, rellenar formularios, ordenar páginas) con su propia contraseña. Se cifra con AES de 256 bits al descargar. Un PDF que abriste con contraseña se descarga con la misma, y el candado junto al nombre lo recuerda.
- **Censurar** (`B`): marca texto o dibuja una zona. Al descargar, lo que hay debajo se borra del archivo para siempre, letra por letra: el resto de la línea queda en su lugar y en su lugar aparece un recuadro negro. Si debajo hay una imagen o un escaneo, esa página se vuelve una imagen con lo censurado en negro, y el texto que queda sigue siendo buscable. También se quitan los comentarios, enlaces y campos que toque.
- **Buscar datos personales:** en la búsqueda (`Ctrl F`), elige **Datos personales** (o solo correos, teléfonos, DNI, RUC o tarjetas) y pulsa **Censurar todos**. Los RUC y las tarjetas se comprueban con su dígito de control.
- **Quitar datos ocultos:** muestra lo que el PDF guarda sin que se vea (propiedades, comentarios y adjuntos de otros, scripts y acciones automáticas, texto invisible, datos privados de programas) y quita lo que elijas al descargar.
- **Firmar digitalmente:** con tu certificado (.p12 o .pfx) o con uno nuevo que puedes guardar para volver a firmar. La firma puede verse en la página o no, lleva motivo y lugar, y Adobe, poppler y otros lectores la validan. Al abrir un PDF firmado, Pliego comprueba sus firmas (RSA y ECDSA) y dice si el documento cambió después.

## Fase 9: crear y editar formularios

- **Editar el formulario** (menú Documento, o **Editar campos** en la barra del formulario): dibuja campos de texto, párrafo, fecha, casilla, opción, lista desplegable, lista y firma. Se mueven arrastrando, cambian de tamaño desde sus esquinas y se mueven con las flechas (`Shift` para ir más rápido). `Ctrl D` duplica y `Supr` borra. Los campos que ya traía el PDF también se mueven, renombran o quitan.
- **Panel de campos:** la lista de campos por página, en el orden en que `Tab` los recorre (se cambia con las flechas), y los ajustes del campo elegido: nombre, texto de ayuda, obligatorio, solo lectura, valor inicial, máximo de letras, opciones, letra, alineación, borde y fondo.
- **Formatos y cálculos:** un campo puede aceptar solo números, moneda (por ejemplo, S/ 1,234.50), porcentaje, fecha, correo o teléfono, y puede ser la suma, el promedio, el producto, el mínimo o el máximo de otros campos. Funciona en Pliego mientras escribes y también en Acrobat, porque se guarda con sus scripts estándar.
- **Antes de descargar** se comprueban los campos obligatorios y los formatos: los que faltan se marcan en rojo, con la opción de descargar igual.
- **Detectar campos:** en un formulario sin campos (impreso o escaneado), busca las líneas para escribir, las cajas vacías, las celdas de tablas y las casillas, y crea los campos con el nombre del texto que tienen al lado o encima. Las líneas de fecha, firma, correo o teléfono reciben el tipo que corresponde.
- **Datos del formulario** (menú Documento): exporta las respuestas en XFDF, FDF, CSV o JSON, impórtalas desde cualquiera de esos formatos (también los que crea Acrobat) y vacía el formulario. Todo se puede deshacer.

## Fase 10: convertir y reducir

- **Reducir tamaño** (menú Documento): elige entre **Ligera**, **Equilibrada** y **Máxima** viendo cuánto pesará el PDF con cada una. Las fotos se vuelven a guardar a la resolución con la que se ven en la página (220, 150 o 96 ppp), las imágenes repetidas se guardan una sola vez y lo que estaba sin comprimir se comprime. El texto, los formularios y las firmas no cambian. El aviso de descarga dice cuánto pesa y cuánto se ahorró.
- **Exportar como Word, imagen o texto** (menú Documento):
  - **Word (.docx):** el texto se puede editar, con su letra, tamaño, negrita, cursiva y color, los párrafos unidos y alineados como en el PDF, las columnas con tabulaciones, las fotos en su lugar y el tamaño de cada página. Las líneas y fondos dibujados no pasan.
  - **Imágenes PNG o JPG:** una por página, a 72, 150 o 300 ppp. Si son varias, se descargan en un ZIP.
  - **Texto (.txt):** el texto línea por línea.
  - Lo escrito en el formulario y las anotaciones salen en lo exportado. Se puede exportar todo, la página actual o las páginas elegidas. Si las páginas son un escaneo sin texto, Pliego lo avisa y sugiere reconocerlo primero.
- **Fotos como páginas:** abre o suelta fotos JPG, PNG, WebP, GIF o BMP, solas o junto a PDF. Cada una se vuelve una página de sus mismas proporciones, derecha aunque el móvil la haya guardado girada. Una foto de un documento se puede pasar por **Reconocer texto**.

## Fase 11: imágenes y enlaces del PDF

- **Imágenes del PDF** (herramienta **Editar texto e imágenes**, tecla E): las fotos de la página se marcan con un recuadro punteado (no la que ocupa toda la página, como un escaneo: ahí se edita su texto reconocido). Al pulsar una se puede **mover**, **cambiar de tamaño**, **borrar**, **reemplazar** por otra (cabe en el mismo recuadro, centrada) o **guardar** como archivo, tal cual está en el PDF. Al descargar, la foto se mueve dentro del archivo sin volver a guardarla, así que no pierde calidad; borrada, sale del archivo. **Volver a como estaba** deshace los cambios de una foto.
- **Enlaces:** con la herramienta de selección, los enlaces del PDF se siguen: a una página del documento o a la web, en otra pestaña.
- **Herramienta Enlace** (tecla K): pulsa una palabra o dibuja un recuadro para enlazarlo a una página web, a un correo o a una página del documento. Los enlaces del archivo se pueden cambiar o borrar. **Enlazar direcciones escritas** convierte en enlaces todas las direcciones web y correos escritos sin enlace.
- Al reordenar, borrar o copiar páginas, los enlaces del archivo siguen llevando a su página. Un enlace a una página que ya no está se quita.

## Fase 12: comparar y preparar para entregar

Todo está en el menú **Documento**:

- **Comparar con otro PDF…**: elige el otro archivo y se abren los dos lado a lado. Lo que tenía el documento abierto y ya no está se marca en rojo; lo nuevo, en verde. La lista de cambios dice si se agregó, se quitó o se cambió cada parte y en qué página; al pulsar uno, los dos lados van a ese lugar (también con las flechas ↑ ↓). Se compara el texto palabra por palabra en todo el documento, así que un párrafo que pasó a la página siguiente sigue contando como el mismo. **Superponer** pone una página sobre la otra para planos, dibujos y escaneos: lo que comparten queda gris, lo que solo tiene uno en rojo y lo que solo tiene el otro en verde, con la lista de páginas que se ven distintas.
- **Numeración Bates…**: cada página lleva un código único, como `EXP-000123`: prefijo, número con ceros y sufijo, en la esquina, la fuente y el tamaño que elijas. Se ve en pantalla y se escribe al descargar. El siguiente documento que numeres sigue desde el último número.
- **Aplanar…**: lo escrito en el formulario y las notas y anotaciones pasan a ser parte de la página al descargar: se ven e imprimen igual, pero nadie las puede mover, cambiar ni borrar.
- **Archivos adjuntos…**: ve los archivos que lleva el PDF, guárdalos, agrega otros (hojas de cálculo, fotos, otros PDF) con una descripción, o quítalos. Viajan dentro del PDF descargado. Los adjuntos sujetos a una página (el clip) se pueden guardar desde aquí; Pliego aún no crea clips nuevos sobre la página.
- **Guardar como PDF/A…**: descarga el PDF para archivar durante años (PDF/A-2b, o PDF/A-3b si lleva adjuntos). Pliego incrusta las fuentes, también las estándar como Helvetica (con Liberation, que mide lo mismo), añade un perfil de color sRGB y los metadatos, y quita los scripts y lo que no se puede ver igual en todas partes. Si algo lo impide (una contraseña, una fuente que no está en el archivo y no tiene equivalente, colores de imprenta CMYK), lo dice y no lo declara PDF/A. Los archivos se verificaron con veraPDF, el validador de referencia.
- **Imprimir…** (`Ctrl P`): elige todas las páginas, la actual, las seleccionadas o un rango (`1-3, 5`), con o sin anotaciones y notas, ajustadas a la hoja o a tamaño real, en A4, Carta u Oficio, con una vista previa. Se imprime tal como se descargaría (encabezado, numeración, marca de agua, formulario), y cada página apaisada sale en una hoja apaisada.

## Fase 13: leer, presentar, medir y capas

El menú **Ver** (el ojo, en la vista Leer) reúne cómo se muestra el documento:

- **Una página**, **Dos páginas** o **Dos páginas, con portada** (la primera sola, como un libro). **Modo noche** oscurece las páginas para leer de noche sin cambiar el PDF. Pliego recuerda lo elegido para la próxima vez.
- **Presentación** (`F5`): el documento a pantalla completa, una página a la vez. Las flechas, la barra espaciadora, un clic o deslizar el dedo pasan de página; `Esc` sale y vuelve a la página en que quedó.
- **Leer en voz alta**: lee desde la página actual, frase por frase, y marca en la página lo que va leyendo. Se puede pausar, saltar a la frase anterior o siguiente, cambiar la velocidad y la voz. Usa las voces del sistema: el texto no sale de tu equipo. Lee también el texto reconocido con OCR.
- **Capas**: si el PDF tiene capas (planos y mapas suelen traerlas, como «Cotas» o «Mobiliario»), muestra u oculta cada una. Lo oculto tampoco se imprime ni se presenta, y el PDF descargado se abre con las mismas capas ocultas.

En la paleta, el botón **Formas** guarda el rectángulo, la elipse, la flecha y las nuevas: **Línea**, **Polígono** (`P`), **Línea quebrada**, **Nube** para señalar una zona en un plano y **Llamada** (`C`), un cuadro de texto con una línea que apunta al lugar. Un clic elige la última forma usada; otro clic abre la lista. El polígono, la nube y la línea quebrada se dibujan esquina por esquina: se terminan con doble clic, `Enter` o pulsando la primera esquina; `Retroceso` quita la última y `Esc` las descarta. `Shift` mantiene los lados rectos o a 45°. Al seleccionarlas, cada esquina se puede mover.

El botón **Medir** tiene **Distancia** (`M`), **Perímetro** y **Área**. Cada medida muestra su valor sobre la página y lo lleva al PDF descargado. Por omisión mide el papel (1 cm = 1 cm); en un plano, **Escala** fija cuánto vale un centímetro (por ejemplo, 1 cm = 0,5 m), o **Calibrar…** usa una distancia que ya conoces: mide la pared que sabes que tiene 12 m y todo lo demás se mide igual. La escala nueva se puede aplicar a todas las medidas del documento de una vez, y `Ctrl Z` la deshace.

## Fase 14: revisión en equipo, varios PDF y accesibilidad

**Conversaciones en los comentarios.** El panel **Comentarios** (el globo de la barra superior) muestra también los comentarios que el PDF ya traía, de Acrobat u otros programas, con su autor y fecha, y los lleva a su lugar en la página. Cada comentario se puede **responder**, recibir un **estado** (Aceptado, Rechazado, Cancelado, Terminado o Ninguno) y una **marca de revisado**. Las respuestas y el estado se guardan en el PDF como lo hace Acrobat, así que quien lo abra allí ve la misma conversación. Un filtro muestra todos, solo los abiertos o los de un estado.

En **Más acciones de comentarios** (los tres puntos del panel):

- **Resumir comentarios…** descarga un PDF aparte con cada comentario numerado junto a su página, o solo la lista, para leerlo o imprimirlo en una reunión.
- **Exportar comentarios (XFDF)** e **Importar comentarios…** llevan los comentarios de un PDF a otro, o los traen de Acrobat: notas, resaltados, formas, líneas, dibujos, sellos y cuadros de texto, con sus respuestas y estados. Lo que ya estaba no se duplica, y `Ctrl Z` deshace la importación entera.

**Procesar varios PDF** (en el menú **Documento** o desde la pantalla de inicio): los mismos pasos para muchos archivos a la vez, cada uno por separado: marca de agua, números de página, numeración Bates que sigue de un archivo al siguiente, reducir el tamaño, quitar los datos ocultos, aplanar, PDF/A o una contraseña. Salen en un ZIP; un archivo que no se puede procesar se explica y los demás siguen.

**Accesibilidad…** (en **Documento**) revisa lo que necesita un lector de pantalla, sobre el documento tal como se descarga: título, idioma, orden de lectura, una descripción para cada imagen (o marcarla como decoración), texto real en vez de imágenes de texto (con un botón para reconocerlo), y descripciones de campos y enlaces. Con **Aplicar al descargar**, el PDF sale etiquetado: párrafos y títulos en orden de lectura, imágenes con su descripción, lo decorativo (líneas, números de página, marcas de agua) aparte, enlaces, campos y comentarios en la estructura y `Tab` recorriéndolos en ese orden. El resultado pasa la validación PDF/UA-1 de veraPDF, también junto con PDF/A.

## Fase 15: seguir trabajando, tablas, escaneos e impresión

**Tu trabajo queda guardado en el navegador.** Mientras editas, Pliego guarda el documento con todos sus cambios, sin subir nada a ningún servidor. Si cierras la pestaña o se apaga la computadora, la pantalla de inicio lo muestra en **Seguir trabajando**: al abrirlo vuelve como estaba, con deshacer y rehacer. Un PDF con contraseña la pide otra vez. Se puede quitar cada trabajo de la lista o desmarcar **Guardar mi trabajo en este navegador** para que no se guarde nada.

**Tablas a Excel.** En **Exportar como Word, Excel, imagen o texto…** está **Tablas a Excel (.xlsx)**: cada tabla del PDF sale en su hoja, con los números como números (miles, decimales, monedas como S/ o US$, porcentajes y negativos), las fechas como fechas y la fila de títulos fija. Con texto seleccionado, **Copiar tabla** la copia lista para pegar en Excel o en Word con sus filas y columnas.

**Mejorar escaneo…** (en **Documento**) arregla fotos y escaneos de papel: encuentra la hoja en la foto y corrige la perspectiva (las esquinas se pueden mover con el mouse o con las flechas), endereza el texto inclinado, quita sombras, bordes oscuros y manchas, y deja la página en color, escala de grises o blanco y negro. Se compara antes y después, y se aplica a una página o a varias.

**Imprimir y ordenar hojas** (en **Documento**):

- **Varias páginas por hoja o folleto…** descarga un PDF nuevo con 2, 4, 6, 9 o 16 páginas por hoja, o un folleto para imprimir a doble cara y doblar por la mitad. Tu documento no cambia.
- **Tamaño del papel…** cambia todas las páginas a A4, Carta, Oficio, A5 o A3 al descargar: lo que muestran se ajusta sin deformarse, con sus notas, campos, enlaces y marcadores.
- **Intercalar caras…** junta las caras de adelante y de atrás escaneadas por separado, de la segunda mitad del documento o de otro PDF, también si las de atrás vienen en orden inverso.
- **Reemplazar páginas…** pone en su lugar las páginas de otro PDF; las notas y marcadores de esas páginas se quedan.

**Numeración de páginas…** define los números que el lector muestra (i, ii, iii para el prólogo y 1, 2, 3 desde el primer capítulo, letras o un prefijo como A-1). Se ven bajo cada página y quedan en el PDF; un PDF que ya los trae los conserva. **Pasar a escala de grises** deja el PDF descargado en grises de verdad, con sus imágenes y anotaciones, y el texto se sigue pudiendo buscar y copiar. **Fondo de página…** pone un color o una imagen detrás del contenido de todas las páginas. Todo se ve en pantalla antes de descargar y se puede deshacer.

## Fase 3: editar el texto del PDF

Con **Editar texto e imágenes** (`E`) cada línea o párrafo de la página se marca suavemente. Pulsa uno para cambiarlo:

- El texto aparece listo para escribir, en su mismo lugar, con el tamaño y el color originales y la fuente más parecida (la misma, si la tienes instalada y diste permiso a las fuentes de tu equipo).
- Arriba eliges si un clic toma una **Línea** o un **Párrafo** entero; un párrafo se vuelve a acomodar a su ancho mientras escribes.
- Si borras todo el texto, el original desaparece. Para volver al original, selecciona el cambio y pulsa **Volver al texto original** (o `Supr`).
- Al descargar, el texto viejo se quita de verdad del PDF (no solo se tapa): no aparece al copiar ni al buscar. Si alguna línea no se puede quitar limpiamente (por ejemplo, texto dentro de un formulario o comparte instrucción con otro texto), se cubre con el color de fondo.

Límites: una línea con partes en negrita y partes normales queda con un solo estilo; el texto escaneado (imagen) necesita OCR, que llegará en una fase posterior.

## Fase 4: formularios

Si el PDF tiene un formulario, sus campos se marcan en celeste y se rellenan directamente en la página con la herramienta **Seleccionar** (`V`):

- Texto de una o varias líneas, casillas, opciones, listas desplegables y listas de selección múltiple. `Tab` pasa al siguiente campo.
- Los campos de firma muestran **Firmar aquí**: la firma se dibuja una vez y se coloca ajustada al recuadro.
- Deshacer (`Ctrl Z`) recorre las respuestas una por una.
- La barra superior indica cuántos campos hay, permite dejar de **Resaltar campos** y elegir cómo descargar:
  - **Editable:** el PDF sigue siendo un formulario y se puede cambiar en otros programas.
  - **Fijo:** las respuestas quedan impresas en la página y ya no se pueden modificar.

## Fase 5: PDF escaneados y app instalable

### Reconocer texto (OCR)

Cuando abres un PDF escaneado (sus páginas son imágenes), Pliego lo avisa y ofrece **Reconocer texto**. También está en la barra de **Editar texto e imágenes** (`E`) cuando la página es una imagen.

- El reconocimiento se hace en tu navegador con [Tesseract](https://github.com/naptha/tesseract.js) y el modelo de español: ninguna página sale de tu equipo.
- Después puedes cambiar el texto del escaneo como en cualquier PDF: Pliego tapa la línea original con el color del papel y escribe la nueva con un tamaño y un color parecidos.
- En el PDF descargado, el texto reconocido va invisible sobre la imagen: se puede buscar (`Ctrl F`) y copiar.
- `Ctrl Z` deshace el reconocimiento.

### App instalable y sin conexión

- En Chrome y Edge, la pantalla de inicio muestra **Instalar Pliego**. Instalada, se abre en su propia ventana y puede abrir archivos PDF desde el explorador de archivos.
- Funciona sin internet después de la primera visita, también el OCR una vez usado.
- Cuando hay una versión nueva, Pliego lo avisa y se actualiza al pulsar **Actualizar**.

Para instalarla, la app tiene que estar publicada en una dirección `https` (por ejemplo, GitHub Pages).

## Desarrollo

Necesitas Node.js 22 o más reciente.

```bash
npm install
```

```bash
npm run dev
```

```bash
npm run build
```

## Pruebas

```bash
npm run check
```

Corre todo en orden: tipos, lint, pruebas unitarias, compilación y pruebas en el navegador. Cada parte también se puede correr sola:

- **`npm test`**: pruebas unitarias con Vitest (`tests/unit`). Cubren el historial de cambios, el ajuste de líneas, la lectura y escritura del texto original, el descifrado de PDF protegidos y el PDF que se descarga en cada caso: unir, girar, extraer, anotaciones, texto reemplazado, capa de OCR y formularios. También la búsqueda, el subrayado y tachado en cualquier dirección, los sellos y las notas como comentarios del PDF, el recorte en páginas giradas, la numeración, la marca de agua, los marcadores como índice del PDF, la división en partes y las propiedades. Y el formulario: formatos, cálculos, campos obligatorios, el diseño de campos, los campos escritos en el PDF con sus scripts de Acrobat, los datos en FDF, XFDF, CSV y JSON, y la detección de campos. Y la conversión: la reducción de imágenes según el tamaño con que se dibujan, las imágenes repetidas, los párrafos, columnas, colores y fotos que pasan a Word y a texto, y las fotos que se abren como páginas. Y las imágenes y enlaces del PDF: dónde está cada foto en páginas giradas, la foto movida o borrada sin volver a guardarla, los enlaces que siguen a su página al reordenar, y las direcciones escritas que se convierten en enlaces. Y la entrega: la numeración Bates, el aplanado de anotaciones, los adjuntos que se leen, se agregan y se quitan, el perfil de color y los metadatos de PDF/A con las fuentes estándar incrustadas, lo que impide cumplirlo, las páginas que se imprimen sin anotaciones, y la comparación palabra por palabra con la superposición de páginas. Y la lectura: las frases para leer en voz alta (abreviaturas, palabras cortadas al final de la línea, títulos), el orden de las voces, el paso de página en la presentación; las áreas, los perímetros, la escala y la calibración de las medidas, la nube y la llamada, las figuras nuevas escritas en el PDF; y las capas que se leen y se conservan al descargar, como el usuario las dejó. Y la revisión en equipo: los comentarios del archivo con sus respuestas y estados, la ida y vuelta por XFDF de cada tipo de anotación (también en páginas giradas y desde Acrobat), el resumen de comentarios; los varios PDF procesados de una vez con la numeración Bates seguida; y la accesibilidad: lo que la revisión encuentra, la estructura en orden de lectura con títulos, párrafos, imágenes descritas o decorativas, enlaces y campos, y los metadatos de PDF/UA solos o con PDF/A. Y lo nuevo de la fase 15: el trabajo guardado y recuperado del navegador, las tablas encontradas en la página con sus números y fechas, el Excel que se escribe, el enderezado, la perspectiva y la limpieza de escaneos, las hojas con varias páginas y el folleto en orden, el cambio de papel con anotaciones y enlaces, intercalar y reemplazar páginas, la numeración que se escribe y se vuelve a leer, la escala de grises y el fondo de página.
- **`npm run test:e2e`**: pruebas en Chromium con Playwright (`tests/e2e`), sobre la app compilada. Abren PDF reales de `tests/fixtures`, hacen lo que haría una persona y revisan el archivo descargado. También prueban el uso sin conexión, el aviso de versión nueva, la accesibilidad con axe, el teclado, varios anchos de pantalla y un teléfono (Pixel 7). Una prueba falla si aparece cualquier error en la consola.
- **`npm run lint`** y **`npm run typecheck`**.

La primera vez, instala Chromium para Playwright:

```bash
npx playwright install --with-deps chromium
```

GitHub Actions corre `.github/workflows/check.yml` con cada push y guarda el informe de Playwright cuando algo falla.

## Tecnologías

React + TypeScript + Vite, [pdf.js](https://mozilla.github.io/pdf.js/) para mostrar las páginas, [pdf-lib](https://pdf-lib.js.org/) para escribir el PDF final, [tesseract.js](https://tesseract.projectnaptha.com/) para el OCR (licencia Apache 2.0, servido por la propia app), [dnd-kit](https://dndkit.com/) para arrastrar, [fflate](https://github.com/101arrowz/fflate) para el ZIP de las partes y [node-forge](https://github.com/digitalbazaar/forge) para los certificados y las firmas digitales. Tipografía: Schibsted Grotesk.
