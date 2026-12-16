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
| Seleccionar | `V` | Mueve, cambia de tamaño, duplica (`Ctrl D`) y borra (`Supr`) anotaciones |
| Texto | `T` | Clic para escribir; arrastra para fijar el ancho. Doble clic o `Enter` lo edita |
| Resaltar | `H` | Marcador translúcido: el texto de abajo sigue viéndose |
| Dibujar | `D` | Trazo a mano alzada |
| Rectángulo / Elipse | `U` / `O` | Con contorno o relleno (un rectángulo blanco sirve para tapar) |
| Flecha | `A` | `Shift` la fija en ángulos de 45° |
| Imagen | `I` | PNG, JPG, WebP, GIF o SVG |
| Firma | `F` | Dibújala una vez; queda guardada en este navegador |

Todo lo que ves se dibuja igual en el PDF descargado, también en páginas que ya venían giradas.

### Fuentes

- **Incluidas:** Liberation Sans, Serif y Mono (licencia OFL). Tienen las mismas medidas que Arial, Times New Roman y Courier New, y admiten tildes, ñ y signos de apertura.
- **De tu equipo:** en Chrome y Edge, elige "Usar las fuentes de mi equipo…" en la lista de fuentes y da permiso. Pliego usa tus fuentes instaladas (Arial, Calibri…) y las incrusta en el PDF al descargar; los archivos de fuente no salen de tu computadora.

## Próximas fases

3. Edición del texto original del PDF.
4. Formularios.
5. App instalable (PWA) y OCR para PDF escaneados.

## Desarrollo

Necesitas Node.js 20 o más reciente.

```bash
npm install
```

```bash
npm run dev
```

```bash
npm run build
```

## Tecnologías

React + TypeScript + Vite, [pdf.js](https://mozilla.github.io/pdf.js/) para mostrar las páginas, [pdf-lib](https://pdf-lib.js.org/) para escribir el PDF final y [dnd-kit](https://dndkit.com/) para arrastrar. Tipografía: Schibsted Grotesk.
