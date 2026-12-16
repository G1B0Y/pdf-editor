# Pliego

Editor de PDF que funciona en el navegador. Los archivos nunca se suben a un servidor: todo se procesa en tu equipo.

## Qué hace hoy (Fase 1)

- Abrir uno o varios PDF (botón, `Ctrl O` o arrastrándolos a la ventana).
- Vista **Leer**: páginas a tamaño real con zoom (`Ctrl +` / `Ctrl −`, o `Ctrl` + rueda) y miniaturas al costado.
- Vista **Ordenar**: arrastra las páginas para cambiar su orden.
- Girar, eliminar y extraer páginas; unir varios PDF en uno.
- Deshacer y rehacer todo (`Ctrl Z` / `Ctrl Shift Z`).
- Descargar el resultado (`Ctrl S`). Pulsa `?` para ver todos los atajos.

## Próximas fases

2. Anotaciones: texto nuevo, imágenes, firma, resaltado y formas.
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
