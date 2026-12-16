import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { EncryptedPDFError, PDFDocument } from "pdf-lib";
import { FilePlus2, Undo2 } from "lucide-react";
import { initialState, isDirty, reducer, uid, type SourceDoc } from "./store";
import { PdfOpenError, displaySize, openPdf } from "./lib/pdf";
import { buildPdf, downloadBytes, stripExt } from "./lib/export";
import { modKey } from "./lib/presence";
import { pagesLabel } from "./lib/format";
import { CropMarks, Welcome } from "./components/Welcome";
import { TopBar, type View } from "./components/TopBar";
import { ThumbList } from "./components/ThumbList";
import { Desk, type DeskHandle } from "./components/Desk";
import { CloseDialog, SelectionBar, ShortcutsDialog, Toast, type ToastData } from "./components/Overlays";

const PX_PER_PT = 96 / 72;
const ZOOM_STEPS = [0.25, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4];

export default function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [view, setView] = useState<View>("read");
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [deskWidth, setDeskWidth] = useState(800);
  const [current, setCurrent] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [toast, setToast] = useState<ToastData | null>(null);
  const [dealKey, setDealKey] = useState(0);
  const [showKeys, setShowKeys] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const desk = useRef<DeskHandle>(null);
  const toastSeq = useRef(0);

  const hasDoc = Object.keys(state.docs).length > 0;
  const dirty = isDirty(state);
  const { pages, docs, selected } = state;
  const firstDoc = pages[0] ? docs[pages[0].docId] : Object.values(docs)[0];
  const docName = firstDoc?.name ?? "";

  const notify = useCallback((t: Omit<ToastData, "id">) => setToast({ ...t, id: ++toastSeq.current }), []);
  const clearToast = useCallback(() => setToast(null), []);

  /* ---------- Opening files ---------- */

  const openFiles = useCallback(
    async (list: FileList | File[]) => {
      const files = Array.from(list);
      const pdfs = files.filter((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name));
      const others = files.filter((f) => !pdfs.includes(f));
      if (others.length) {
        notify({
          tone: "error",
          message:
            others.length === 1
              ? `«${others[0].name}» no es un PDF. Elige un archivo que termine en .pdf.`
              : `${others.length} archivos no son PDF y se dejaron fuera. Elige archivos que terminen en .pdf.`,
        });
      }
      if (!pdfs.length) return;

      const opened: SourceDoc[] = [];
      for (const file of pdfs) {
        setBusy(`Abriendo ${file.name}…`);
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const { proxy, sizes } = await openPdf(bytes);
          // pdf-lib reads the same bytes in the background; it writes the file at download time.
          const lib = new Promise<PDFDocument>((resolve, reject) =>
            setTimeout(() => PDFDocument.load(bytes, { updateMetadata: false }).then(resolve, reject), 50),
          );
          lib.catch((err) => {
            if (err instanceof EncryptedPDFError) {
              notify({
                tone: "error",
                message: `«${file.name}» tiene restricciones de seguridad. Puedes verlo y ordenarlo, pero aún no se puede descargar modificado.`,
              });
            }
          });
          opened.push({ id: uid("d"), name: file.name, bytes, proxy, sizes, lib });
        } catch (err) {
          const kind = err instanceof PdfOpenError ? err.kind : "unknown";
          notify({
            tone: "error",
            message:
              kind === "password"
                ? `«${file.name}» está protegido con contraseña. Quítale la contraseña y vuelve a abrirlo.`
                : kind === "invalid"
                  ? `«${file.name}» está dañado o no es un PDF válido. Prueba a exportarlo de nuevo desde el programa que lo creó.`
                  : `No se pudo abrir «${file.name}». Vuelve a intentarlo; si sigue fallando, prueba con otro archivo.`,
          });
        }
      }
      setBusy(null);
      if (!opened.length) return;

      const fresh = pages.length === 0;
      dispatch({ type: "add", docs: opened });
      if (fresh) {
        setDealKey((k) => k + 1);
        setZoom("fit");
      } else {
        const n = opened.reduce((s, d) => s + d.sizes.length, 0);
        notify({
          message:
            opened.length === 1
              ? `Se añadieron ${pagesLabel(n)} de «${opened[0].name}» al final.`
              : `Se añadieron ${pagesLabel(n)} de ${opened.length} archivos al final.`,
        });
      }
    },
    [notify, pages.length],
  );

  const pickFiles = useCallback(() => fileInput.current?.click(), []);

  /* ---------- Saving ---------- */

  const save = useCallback(
    async (which: "all" | "selection") => {
      const set = new Set(selected);
      const list = which === "all" ? pages : pages.filter((p) => set.has(p.id));
      if (!list.length) return;
      setSaving(true);
      try {
        const bytes = await buildPdf(list, docs);
        const sources = new Set(list.map((p) => p.docId)).size;
        const base = stripExt(docs[list[0].docId].name);
        const name =
          which === "selection" ? `${base} (extracto).pdf` : sources > 1 ? `${base} (unido).pdf` : `${base} (editado).pdf`;
        downloadBytes(bytes, name);
        if (which === "all") dispatch({ type: "saved" });
        notify({ message: `PDF descargado: ${name}` });
      } catch (err) {
        notify({
          tone: "error",
          message:
            err instanceof EncryptedPDFError
              ? "Uno de los archivos tiene restricciones de seguridad y no se puede guardar modificado. Quita sus páginas o usa una copia sin protección."
              : "No se pudo preparar el PDF. Vuelve a intentarlo; tus cambios siguen aquí.",
        });
      } finally {
        setSaving(false);
      }
    },
    [docs, pages, selected, notify],
  );

  /* ---------- Page actions ---------- */

  const remove = useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
      dispatch({ type: "remove", ids });
      notify({
        message: ids.length === 1 ? "Se eliminó 1 página." : `Se eliminaron ${ids.length} páginas.`,
        action: { label: "Deshacer", run: () => dispatch({ type: "undo" }) },
      });
    },
    [notify],
  );

  const targetIds = useCallback(() => (selected.length ? selected : current ? [current] : []), [selected, current]);

  const closeDoc = useCallback(() => {
    Object.values(docs).forEach((d) => d.proxy.loadingTask.destroy());
    dispatch({ type: "close" });
    setConfirmClose(false);
    setCurrent(null);
    setView("read");
  }, [docs]);

  /* ---------- Zoom ---------- */

  const maxPagePt = useMemo(() => {
    let m = 0;
    for (const p of pages) m = Math.max(m, displaySize(docs[p.docId].sizes[p.index], p.rotation).width);
    return m || 612;
  }, [pages, docs]);

  const gutter = deskWidth < 600 ? 32 : 96;
  const fitZoom = Math.min(1, Math.max(0.25, (deskWidth - gutter) / (maxPagePt * PX_PER_PT)));
  const effZoom = zoom === "fit" ? fitZoom : zoom;
  const scale = effZoom * PX_PER_PT;

  const stepZoom = useCallback(
    (dir: 1 | -1) => {
      setZoom((z) => {
        const cur = z === "fit" ? fitZoom : z;
        const next = dir > 0 ? ZOOM_STEPS.find((s) => s > cur + 0.01) : [...ZOOM_STEPS].reverse().find((s) => s < cur - 0.01);
        return next ?? cur;
      });
    },
    [fitZoom],
  );

  const openPage = useCallback((id: string) => {
    setView("read");
    requestAnimationFrame(() => requestAnimationFrame(() => desk.current?.scrollTo(id)));
  }, []);

  /* ---------- Keyboard ---------- */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, [contenteditable='true']") || document.querySelector("dialog[open]")) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();

      if (mod && k === "o") {
        e.preventDefault();
        pickFiles();
        return;
      }
      if (!hasDoc) return;
      if (mod && k === "s") {
        e.preventDefault();
        save("all");
      } else if (mod && k === "z") {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "redo" : "undo" });
      } else if (mod && k === "y") {
        e.preventDefault();
        dispatch({ type: "redo" });
      } else if (mod && k === "a") {
        e.preventDefault();
        dispatch({ type: "selectAll" });
      } else if (mod && (k === "=" || k === "+")) {
        e.preventDefault();
        stepZoom(1);
      } else if (mod && k === "-") {
        e.preventDefault();
        stepZoom(-1);
      } else if (mod && k === "0") {
        e.preventDefault();
        setZoom("fit");
      } else if (mod || e.altKey) {
        return;
      } else if (k === "delete" || k === "backspace") {
        e.preventDefault();
        remove(targetIds());
      } else if (k === "r") {
        e.preventDefault();
        dispatch({ type: "rotate", ids: targetIds(), delta: e.shiftKey ? -90 : 90 });
      } else if (k === "v") {
        setView((v) => (v === "read" ? "organize" : "read"));
      } else if (k === "escape") {
        dispatch({ type: "clearSelection" });
      } else if (e.key === "?") {
        setShowKeys(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasDoc, pickFiles, save, stepZoom, remove, targetIds]);

  /* ---------- Files dropped anywhere on the window ---------- */

  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if (e.dataTransfer?.files.length) openFiles(e.dataTransfer.files);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [openFiles]);

  // Warn before leaving with changes that were never downloaded.
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  useEffect(() => {
    document.title = docName ? `${docName} | Pliego` : "Pliego, editor de PDF";
  }, [docName]);

  const input = (
    <input
      ref={fileInput}
      type="file"
      accept="application/pdf,.pdf"
      multiple
      hidden
      onChange={(e) => {
        if (e.target.files?.length) openFiles(e.target.files);
        e.target.value = "";
      }}
    />
  );

  const overlays = (
    <>
      <Toast toast={toast} onDone={clearToast} />
      <ShortcutsDialog open={showKeys} onClose={() => setShowKeys(false)} mod={modKey} />
    </>
  );

  if (!hasDoc) {
    return (
      <>
        <Welcome dragging={dragging} busy={busy} onPick={pickFiles} />
        {input}
        {overlays}
      </>
    );
  }

  return (
    <div className="app" data-view={view}>
      <TopBar
        name={docName}
        pageCount={pages.length}
        dirty={dirty}
        view={view}
        zoomLabel={`${Math.round(effZoom * 100)} %`}
        canUndo={state.past.length > 0}
        canRedo={state.future.length > 0}
        saving={saving}
        onView={setView}
        onUndo={() => dispatch({ type: "undo" })}
        onRedo={() => dispatch({ type: "redo" })}
        onZoom={stepZoom}
        onZoomFit={() => setZoom("fit")}
        onAdd={pickFiles}
        onDownload={() => save("all")}
        onClose={() => (dirty ? setConfirmClose(true) : closeDoc())}
        onShortcuts={() => setShowKeys(true)}
      />

      <div className="workspace">
        {pages.length === 0 ? (
          <div className="desk desk-empty">
            <div className="empty">
              <h2>No quedan páginas.</h2>
              <p>Deshaz el último paso para recuperarlas o añade otro PDF.</p>
              <div className="empty-actions">
                <button type="button" className="btn btn-quiet" onClick={() => dispatch({ type: "undo" })}>
                  <Undo2 size={16} aria-hidden="true" /> Deshacer
                </button>
                <button type="button" className="btn btn-primary" onClick={pickFiles}>
                  <FilePlus2 size={16} aria-hidden="true" /> Añadir PDF
                </button>
              </div>
            </div>
          </div>
        ) : view === "read" ? (
          <>
            <aside className="rail" aria-label="Miniaturas">
              <ThumbList
                layout="rail"
                pages={pages}
                docs={docs}
                selected={selected}
                current={current}
                dealKey={dealKey}
                dispatch={dispatch}
                onOpen={openPage}
              />
            </aside>
            <Desk
              ref={desk}
              pages={pages}
              docs={docs}
              scale={scale}
              selected={selected}
              dealKey={dealKey}
              onCurrent={setCurrent}
              onWidth={setDeskWidth}
              onZoomStep={stepZoom}
            />
          </>
        ) : (
          <div className="desk desk-grid">
            <div className="grid-frame">
            <p className="desk-hint">
              Arrastra las páginas para cambiar su orden. Doble clic abre una página para leerla.
            </p>
            <ThumbList
              layout="grid"
              pages={pages}
              docs={docs}
              selected={selected}
              current={current}
              dealKey={dealKey}
              dispatch={dispatch}
              onOpen={openPage}
            />
            </div>
          </div>
        )}

        {dragging && (
          <div className="drop-veil" aria-hidden="true">
            <div className="drop-target">
              <CropMarks />
              <p>Suelta para añadir sus páginas al final</p>
            </div>
          </div>
        )}
        {busy && (
          <p className="busy" role="status">
            <span className="progress" aria-hidden="true" />
            {busy}
          </p>
        )}
      </div>

      <SelectionBar
        count={selected.length}
        onRotate={(d) => dispatch({ type: "rotate", ids: selected, delta: d })}
        onExtract={() => save("selection")}
        onRemove={() => remove(selected)}
        onClear={() => dispatch({ type: "clearSelection" })}
      />

      <CloseDialog
        open={confirmClose}
        name={docName}
        pages={pages.length}
        onCancel={() => setConfirmClose(false)}
        onConfirm={closeDoc}
      />
      {input}
      {overlays}
    </div>
  );
}
