import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { PDFDocument } from "pdf-lib";
import { FilePlus2, Undo2 } from "lucide-react";
import { initialState, isDirty, reducer, uid, type PageRef, type SourceDoc } from "./store";
import { PdfOpenError, openPdf } from "./lib/pdf";
import { buildPdf, downloadBytes, RedactionError, stripExt, type SignRequest } from "./lib/export";
import { rasterizeRedacted } from "./security/raster";
import { loadWritable } from "./lib/decrypt";
import { modKey, prefersReducedMotion } from "./lib/presence";
import { fileSize, pagesLabel } from "./lib/format";
import { CropMarks, Welcome } from "./components/Welcome";
import { TopBar, type View } from "./components/TopBar";
import { ThumbList } from "./components/ThumbList";
import { Desk, type DeskHandle, type Layout } from "./components/Desk";
import { CloseDialog, PasswordDialog, SelectionBar, ShortcutsDialog, Toast, type ToastData } from "./components/Overlays";
import { DEFAULT_PROPS, MEASURE_TOOLS, NOTE_SIZE, REDACT_COLOR, STAMPS, TOOL_KEYS, onText, type Ann, type AnnKind, type LinkAnn, type MarkKind, type MeasureAnn, type Tool, type ToolProps, type TextSel } from "./annotations/types";
import type { FilePin, LayerControl, SearchMark } from "./annotations/AnnotationLayer";
import { ToolPalette } from "./annotations/ToolPalette";
import { PropsBar, type LinkActions, type MeasureActions, type TextActions } from "./annotations/PropsBar";
import { SearchBar } from "./search/SearchBar";
import type { Hit } from "./search/search";
import { CommentsPanel, commentItems, summaryEntry, type CommentItem } from "./components/CommentsPanel";
import { hasThread, readComments, type FileComment } from "./review/threads";
import type { Thread } from "./annotations/types";
import { stampDate, stampScale, stampSize } from "./annotations/stamps";
import { screenMeasure } from "./annotations/text";
import { readInfo, readOutline } from "./pages/outline";
import { batesCode, todayLabel } from "./pages/decor";
import { pageView } from "./pages/geometry";
import { blankDoc, pageTitle } from "./pages/blank";
import { BookmarksPanel, insertBookmark } from "./pages/BookmarksPanel";
import { BATES_KEY, BatesDialog, CropDialog, HeaderDialog, PropertiesDialog, SplitDialog, WatermarkDialog, type BatesMemory } from "./pages/PageDialogs";
import { partName, type Part } from "./pages/split";
import type { MenuItem } from "./components/Menu";
import { zipSync } from "fflate";
import { MoreHorizontal, ListChecks, MessageSquareShare, MessageSquarePlus } from "lucide-react";
import { Menu } from "./components/Menu";
import { SummaryDialog } from "./review/SummaryDialog";
import { BatchDialog } from "./batch/BatchDialog";
import { Accessibility, Files, ScanLine, LayoutGrid, Replace, Scaling, ArrowDownUp, ListOrdered, PaintBucket, Contrast } from "lucide-react";
import { BackgroundDialog, LabelsDialog } from "./pages/StyleDialogs";
import { labelsFor } from "./pages/labels";
import { ImposeDialog, InterleaveDialog, PaperDialog, ReplaceDialog } from "./pages/ImposeDialogs";
import { impose, sheetOf, SHEETS, type ImposeOptions } from "./pages/impose";
import { likelyPaper } from "./deliver/print";
import { ScanDialog, PREVIEW_DPI, type ScanRequest } from "./scan/ScanDialog";
import { enhance, toRgba, type Enhanced, type Rgba } from "./scan/enhance";
import { scanPdf } from "./scan/pdf";
import { AccessDialog } from "./access/AccessDialog";
import { useAutosave } from "./session/useAutosave";
import { loadSession } from "./session/db";
import { Recent } from "./session/Recent";
import { inspectAccess, type AccessFacts } from "./access/check";
import type { Access } from "./pages/types";
import { buildSummary, type SummaryMode } from "./review/summary";
import { importXfdf, pageSpaces, readXfdf, writeXfdf, XfdfError } from "./review/xfdf";
import { BookMarked, Copy as CopyIcon, Crop, Droplets, Archive, BookOpen, Columns2, GitCompareArrows, Hash, Layers, Moon, Presentation as PresentationIcon, Printer, RectangleVertical, Volume2, Paperclip, FileInput, FilePlus, Info, LockKeyhole, PanelTop, ScanEye, Scissors, FileSignature, ShieldCheck, FormInput, FileUp, FileDown, Eraser, Shrink, FileOutput } from "lucide-react";
import { SecurityDialog } from "./security/SecurityDialog";
import { HiddenDataDialog } from "./security/HiddenDataDialog";
import { addFindings, hasSignatures, inspectPage, NO_FINDINGS, type Findings } from "./security/sanitize";
import { SignDialog, type SignForm } from "./security/SignDialog";
import { SignaturesDialog } from "./security/SignaturesDialog";
import type { SignatureCheck, Signer } from "./security/signature";
import { SignatureDialog, type SavedSignature } from "./annotations/SignatureDialog";
import { FormBar } from "./forms/FormBar";
import { FormValues } from "./forms/context";
import type { FieldValue } from "./forms/fields";
import { useFormModel } from "./forms/useFormModel";
import { designKey, formProblems, newField, uniqueFields, uniqueName, type FieldDef, type FieldTool } from "./forms/model";
import { adopt, duplicateField, moveField, removeField, reorderField, updateField, type Change } from "./forms/design";
import { DesignBar, FIELD_KEYS, FieldPalette } from "./forms/DesignBars";
import { FieldPanel } from "./forms/FieldPanel";
import { DataDialog } from "./forms/DataDialog";
import { OptimizeDialog } from "./convert/OptimizeDialog";
import { imageFileToPdf, isImageFile } from "./convert/images";
import { ConvertDialog, type ConvertRequest } from "./convert/ConvertDialog";
import { canvasCodec } from "./convert/codec";
import { pdfaProblems } from "./deliver/pdfa";
import { PdfaDialog } from "./deliver/PdfaDialog";
import { CompareView } from "./compare/CompareView";
import { Presentation } from "./view/Presentation";
import { LayersPanel } from "./view/LayersPanel";
import { choicesFor, LayersContext, readLayers, type Layer } from "./view/layerContext";
import { ScaleDialog } from "./annotations/ScaleDialog";
import { pathLength, scaleLabel, type Scale } from "./annotations/shapes";
import { canSpeak, ReadAloud, type ReadMark } from "./view/ReadAloud";
import { closeComparison, compareDocs, type Comparison } from "./compare/compare";
import { PrintDialog } from "./deliver/PrintDialog";
import { isMarkup, stripMarkup } from "./deliver/print";
import { LEVELS, type OptimizeLevel } from "./convert/optimize";
import { DATA_FORMATS, DataError, applyData, clearedValues, dataBytes, formEntries, readData, writeData, type DataFormat } from "./forms/data";
import { nudge, type DesignControl } from "./forms/DesignLayer";
import { canvasMeasure, glyphsFromLines, pageGlyphs } from "./annotations/highlightText";
import { piecesFromGlyphs, tableIn, toHtml, toTsv } from "./convert/tables";
import { LinkDialog } from "./links/LinkDialog";
import { FlattenDialog } from "./deliver/FlattenDialog";
import { AttachmentsDialog } from "./deliver/AttachmentsDialog";
import { freeName, guessMime, mergeAttachments, readAttachments, type Attachment } from "./deliver/attachments";
import { countFlattenable } from "./lib/flatten";
import { linksOf } from "./links/pageLinks";
import { imagesOf, saveImage } from "./imageedit/picture";
import { indexPage } from "./search/search";
import { convertPdf } from "./convert/convert";
import { safeUrl } from "./links/links";
import type { FormControl } from "./components/Desk";
import type { Box } from "./annotations/types";
import { EMPTY_META } from "./pages/types";
import { hasNoText, recognizePage } from "./ocr/ocr";
import type { Ocr } from "./store";
import { onLaunchFiles, usePwa } from "./lib/pwa";
import { translate, union } from "./annotations/geometry";
import { loadBundledFonts, localFamilies, prepareLocalFont, requestLocalFonts } from "./annotations/fonts";

const PROPS_KEY = "pliego.toolProps";

const FLATTEN_KEY = "pliego.flattenForm";
const VIEW_KEY = "pliego.view";
/** How pages are laid out to read, and whether at night: remembered from one visit to the next. */
function rememberedView(): { layout: Layout; night: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "{}");
    return { layout: ["single", "spread", "cover"].includes(v.layout) ? v.layout : "single", night: v.night === true };
  } catch {
    return { layout: "single", night: false };
  }
}
/** Ways a single download differs from the usual one. */
type SaveOptions = { pdfa?: boolean };

const AUTHOR_KEY = "pliego.author";

function loadProps(): ToolProps {
  try {
    return { ...DEFAULT_PROPS, ...JSON.parse(localStorage.getItem(PROPS_KEY) ?? "{}") };
  } catch {
    return DEFAULT_PROPS;
  }
}

/** Reads an image file; formats the PDF cannot hold (WebP, GIF, SVG…) are converted to PNG. */
async function readImage(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || 300;
    const h = img.naturalHeight || 200;
    if (file.type === "image/png" || file.type === "image/jpeg") {
      const src = await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result));
        r.onerror = rej;
        r.readAsDataURL(file);
      });
      return { src, mime: file.type as "image/png" | "image/jpeg", w, h };
    }
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d")!.drawImage(img, 0, 0, w, h);
    return { src: c.toDataURL("image/png"), mime: "image/png" as const, w, h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const DRAW_TOOLS: Partial<Record<Tool, AnnKind>> = {
  text: "text",
  highlight: "highlight",
  ink: "ink",
  rect: "rect",
  ellipse: "ellipse",
  arrow: "arrow",
  underline: "underline",
  strike: "strike",
  redact: "redact",
  note: "note",
  stamp: "stamp",
  link: "link",
  line: "line",
  polygon: "polygon",
  polyline: "polyline",
  cloud: "cloud",
  callout: "callout",
  distance: "measure",
  perimeter: "measure",
  area: "measure",
};

const stampMeasure = (t: string, size: number) => screenMeasure({ font: "sans", size, bold: true, italic: false })(t);

const PX_PER_PT = 96 / 72;
const ZOOM_STEPS = [0.25, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4];

/** What a failed download says: why, when it is known, and that nothing was lost. */
function failMessage(err: unknown, what: string) {
  if (err instanceof RedactionError)
    return "No se pudo borrar lo censurado de una página, así que no se descargó nada. Vuelve a intentarlo; tus cambios siguen aquí.";
  return `${what} Vuelve a intentarlo; tus cambios siguen aquí.`;
}

/** Phones and narrow windows, where side panels become sheets over the page. */
const narrowScreen = () => window.matchMedia("(max-width: 860px)").matches;

/** A cleaned page as JPEG, through a canvas. */
async function jpegOf(e: Enhanced): Promise<Uint8Array> {
  const px = toRgba(e);
  const canvas = document.createElement("canvas");
  canvas.width = px.width;
  canvas.height = px.height;
  canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height), 0, 0);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error("the page could not be saved");
  return new Uint8Array(await blob.arrayBuffer());
}

export default function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [view, setView] = useState<View>("read");
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [deskWidth, setDeskWidth] = useState(800);
  const [reading, setReading] = useState(rememberedView);
  const setReadingView = useCallback((patch: Partial<{ layout: Layout; night: boolean }>) => {
    setReading((r) => {
      const next = { ...r, ...patch };
      localStorage.setItem(VIEW_KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  /** The page reading aloud started at, while it reads; and the sentence being read. */
  const [reader, setReader] = useState<{ start: number; key: number } | null>(null);
  const [readMark, setReadMark] = useState<ReadMark | null>(null);
  /** The page the presentation starts at, while it shows. */
  const [presenting, setPresenting] = useState<number | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [toast, setToast] = useState<ToastData | null>(null);
  const [dealKey, setDealKey] = useState(0);
  const [showKeys, setShowKeys] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [tool, setTool] = useState<Tool>("select");
  const [toolProps, setToolProps] = useState<ToolProps>(loadProps);
  const [fontsReady, setFontsReady] = useState(false);
  const [localFonts, setLocalFonts] = useState<string[]>([]);
  const [showSignature, setShowSignature] = useState(false);
  /** A signature field that asked for a signature: it goes there instead of the middle of the page. */
  const [sigTarget, setSigTarget] = useState<{ pageId: string; box: Box } | null>(null);
  const [highlightFields, setHighlightFields] = useState(true);
  /** Whether the page being read is a scan without text, for the edit-text bar. */
  const [currentScanned, setCurrentScanned] = useState(false);
  const [ocrRunning, setOcrRunning] = useState(false);
  const pwa = usePwa();
  const [flattenForm, setFlattenForm] = useState(() => localStorage.getItem(FLATTEN_KEY) === "1");
  /** Text chosen with the selection tool. */
  const [textSel, setTextSel] = useState<TextSel | null>(null);
  const [showComments, setShowCommentsRaw] = useState(false);
  const [showBookmarks, setShowBookmarksRaw] = useState(false);
  const [showLayers, setShowLayersRaw] = useState(false);
  // One side panel at a time.
  const setShowComments = useCallback((v: boolean | ((x: boolean) => boolean)) => {
    setShowCommentsRaw((cur) => {
      const next = typeof v === "function" ? v(cur) : v;
      if (next) {
        setShowBookmarksRaw(false);
        setShowLayersRaw(false);
      }
      return next;
    });
  }, []);
  const setShowLayers = useCallback((v: boolean | ((x: boolean) => boolean)) => {
    setShowLayersRaw((cur) => {
      const next = typeof v === "function" ? v(cur) : v;
      if (next) {
        setShowBookmarksRaw(false);
        setShowCommentsRaw(false);
      }
      return next;
    });
  }, []);
  const setShowBookmarks = useCallback((v: boolean | ((x: boolean) => boolean)) => {
    setShowBookmarksRaw((cur) => {
      const next = typeof v === "function" ? v(cur) : v;
      if (next) {
        setShowCommentsRaw(false);
        setShowLayersRaw(false);
      }
      return next;
    });
  }, []);
  const [bookmarkFocus, setBookmarkFocus] = useState<string | null>(null);
  /** The scale dialog: open to set the scale, or to calibrate from a distance of this many points. */
  const [scaleDialog, setScaleDialog] = useState<{ calibrating: number | null } | null>(null);
  const [dialog, setDialog] = useState<"crop" | "header" | "watermark" | "bates" | "flatten" | "attachments" | "pdfa" | "print" | "split" | "props" | "security" | "hidden" | "sign" | "signatures" | "data" | "optimize" | "convert" | "summary" | "batch" | "access" | "scan" | "impose" | "paper" | "interleave" | "replace" | "labels" | "background" | null>(null);
  /** The certificate used to sign in this session, kept in memory only. */
  const signerRef = useRef<Signer | null>(null);
  /** The signatures each open file came with, checked once when it opened. */
  const [sigChecks, setSigChecks] = useState<Record<string, SignatureCheck[]>>({});
  const sigChecked = useRef(new Set<string>());
  /** What the document hides, read when the Datos ocultos dialog opens. */
  const [findings, setFindings] = useState<Findings | null>(null);
  const [splitBusy, setSplitBusy] = useState<string | null>(null);
  const [convertBusy, setConvertBusy] = useState<string | null>(null);
  const [scanBusy, setScanBusy] = useState<string | null>(null);
  const [imposeBusy, setImposeBusy] = useState<string | null>(null);
  /** The note whose text is written next in the comments panel. */
  const [noteFocus, setNoteFocus] = useState<string | null>(null);
  const [author, setAuthor] = useState(() => localStorage.getItem(AUTHOR_KEY) ?? "");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFocusKey, setSearchFocusKey] = useState(0);
  const [hits, setHits] = useState<Hit[]>([]);
  const [currentHit, setCurrentHit] = useState(-1);
  const fileInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const dataInput = useRef<HTMLInputElement>(null);
  const compareInput = useRef<HTMLInputElement>(null);
  /** Printing, for the keyboard (Ctrl P), which is set up before it. */
  const openPrintRef = useRef(() => {});
  const startPresentationRef = useRef(() => {});
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [comparing, setComparing] = useState(false);
  const desk = useRef<DeskHandle>(null);
  const toastSeq = useRef(0);
  const savingRef = useRef(false);
  /** The position of pages about to be inserted, to bring them into view once they exist. */
  const scrollToIndex = useRef<number | null>(null);

  const hasDoc = Object.keys(state.docs).length > 0;
  const dirty = isDirty(state);
  const { pages, docs, selected } = state;

  /* ---------- Layers ---------- */

  const [layers, setLayers] = useState<Layer[]>([]);
  // The open files' layers, read again when a file is added or closed.
  useEffect(() => {
    let gone = false;
    Promise.all(Object.values(docs).map((d) => readLayers(d.id, d.proxy).catch(() => [] as Layer[]))).then((all) => {
      if (!gone) setLayers(all.flat());
    });
    return () => {
      gone = true;
    };
  }, [docs]);
  const layerChoices = state.doc.layers;
  const layersByDoc = useMemo(() => {
    const m: Record<string, Record<string, boolean>> = {};
    for (const id of Object.keys(docs)) {
      const mine = choicesFor(id, layerChoices);
      if (mine) m[id] = mine;
    }
    return m;
  }, [docs, layerChoices]);
  const firstDoc =
    pages.map((p) => docs[p.docId]).find((d) => d && !d.blank) ?? (pages[0] ? docs[pages[0].docId] : Object.values(docs)[0]);
  const docName = firstDoc?.name ?? "";

  const annsByPage = useMemo(() => {
    const m = new Map<string, Ann[]>();
    for (const a of state.anns) {
      const l = m.get(a.pageId);
      if (l) l.push(a);
      else m.set(a.pageId, [a]);
    }
    return m;
  }, [state.anns]);
  const selectedAnn = state.annSel ? (state.anns.find((a) => a.id === state.annSel) ?? null) : null;

  /* ---------- Form ---------- */

  const formModel = useFormModel(docs, pages, state.doc.form, state.fields);
  const formFields = useMemo(() => uniqueFields(formModel.all).filter((f) => f.kind !== "signature").length, [formModel.all]);
  /** Designing the form: fields are boxes to place and set up. */
  const [designing, setDesigning] = useState(false);
  const [fieldTool, setFieldTool] = useState<FieldTool | "select">("select");
  const [fieldSel, setFieldSel] = useState<string | null>(null);
  const [showFieldPanel, setShowFieldPanel] = useState(true);
  const [detecting, setDetecting] = useState(false);
  /** Fields a download found missing or wrong, marked on the page until they are filled. */
  const [flagged, setFlagged] = useState<Set<string>>(() => new Set());
  const selectedField = fieldSel ? (formModel.all.find((f) => f.id === fieldSel) ?? null) : null;
  const formRef = useRef({ form: state.doc.form, all: formModel.all, values: state.fields });
  formRef.current = { form: state.doc.form, all: formModel.all, values: state.fields };
  const applyForm = useCallback((c: Change) => dispatch({ type: "setForm", form: c.form, values: c.values }), []);
  // A field an undo took away is no longer selected.
  useEffect(() => {
    if (fieldSel && !formModel.all.some((f) => f.id === fieldSel)) setFieldSel(null);
  }, [fieldSel, formModel.all]);

  useEffect(() => {
    if (hasDoc && !fontsReady) loadBundledFonts().then(() => setFontsReady(true));
  }, [hasDoc, fontsReady]);

  /** The file asking for a password, and how to answer it. */
  const [pwRequest, setPwRequest] = useState<{ name: string; wrong: boolean; answer: (p: string | null) => void } | null>(null);
  const askPassword = useCallback(
    (name: string, wrong: boolean) =>
      new Promise<string | null>((resolve) =>
        setPwRequest({
          name,
          wrong,
          answer: (p) => {
            setPwRequest(null);
            resolve(p);
          },
        }),
      ),
    [],
  );

  const notify = useCallback((t: Omit<ToastData, "id">) => setToast({ ...t, id: ++toastSeq.current }), []);
  const work = useAutosave(state, docName, notify);
  useEffect(() => {
    setToast((t) => (t?.version !== undefined && t.version !== state.version ? null : t));
  }, [state.version]);
  const clearToast = useCallback(() => setToast(null), []);

  /* ---------- Opening files ---------- */

  /** Opens a file's bytes, asking for its password if it has one; null if the user gave up. */
  const loadBytes = useCallback(
    async (bytes: Uint8Array, name: string, id = uid("d")): Promise<SourceDoc | null> => {
      let password: string | undefined;
      let loaded: Awaited<ReturnType<typeof openPdf>> | null = null;
      while (!loaded) {
        try {
          loaded = await openPdf(bytes, password);
        } catch (err) {
          if (!(err instanceof PdfOpenError && err.kind === "password")) throw err;
          const status = busyRef.current;
          setBusy(null);
          const answer = await askPassword(name, password !== undefined);
          if (answer == null) return null;
          password = answer;
          setBusy(status);
        }
      }
      const { proxy, sizes } = loaded;
      // pdf-lib reads the same bytes in the background; it writes the file at download time.
      // Encrypted files are decrypted for it, with the password given if there was one.
      const lib = new Promise<PDFDocument>((resolve, reject) => setTimeout(() => loadWritable(bytes, password).then(resolve, reject), 50));
      lib.catch(() => {
        notify({
          tone: "error",
          message: `«${name}» se puede ver y ordenar, pero su estructura interna no permite descargarlo modificado. Prueba a imprimirlo como PDF desde el navegador y abrir esa copia.`,
        });
      });
      const [outline, info, labels] = await Promise.all([readOutline(proxy), readInfo(proxy), proxy.getPageLabels().catch(() => null)]);
      return { id, name, bytes, password, proxy, sizes, lib, outline, info, ...(labels?.length ? { labels } : {}) };
    },
    [askPassword, notify],
  );

  const openFiles = useCallback(
    /** `at`: where in the document the pages go; at the end if not given. */
    async (list: FileList | File[], at?: number) => {
      const files = Array.from(list);
      const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
      const usable = files.filter((f) => isPdf(f) || isImageFile(f));
      const others = files.filter((f) => !usable.includes(f));
      if (others.length) {
        notify({
          tone: "error",
          message:
            others.length === 1
              ? `«${others[0].name}» no es un PDF ni una imagen. Elige un PDF o una foto en JPG, PNG, WebP, GIF o BMP.`
              : `${others.length} archivos no son PDF ni imágenes y se dejaron fuera. Elige PDF o fotos en JPG, PNG, WebP, GIF o BMP.`,
        });
      }
      if (!usable.length) return;

      const opened: SourceDoc[] = [];
      for (const original of usable) {
        setBusy(`Abriendo ${original.name}…`);
        let file = original;
        if (!isPdf(original)) {
          // A picture becomes a page of its own proportions, then opens like any PDF.
          try {
            const pdf = await imageFileToPdf(original);
            file = new File([pdf as BlobPart], original.name.replace(/\.[^.]+$/, "") + ".pdf", { type: "application/pdf" });
          } catch (err) {
            console.warn(err);
            notify({
              tone: "error",
              message: `No se pudo leer la imagen «${original.name}». Puede estar dañada; prueba a guardarla de nuevo como JPG o PNG.`,
            });
            continue;
          }
        }
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const doc = await loadBytes(bytes, file.name);
          if (doc) opened.push(doc);
        } catch (err) {
          const kind = err instanceof PdfOpenError ? err.kind : "unknown";
          notify({
            tone: "error",
            message:
              kind === "invalid"
                ? `«${file.name}» está dañado o no es un PDF válido. Prueba a exportarlo de nuevo desde el programa que lo creó.`
                : `No se pudo abrir «${file.name}». Vuelve a intentarlo; si sigue fallando, prueba con otro archivo.`,
          });
        }
      }
      setBusy(null);
      if (!opened.length) return;

      const fresh = pages.length === 0;
      const inside = at !== undefined && at < pages.length;
      dispatch({ type: "add", docs: opened, at: inside ? at : undefined });
      if (fresh) {
        setDealKey((k) => k + 1);
        setZoom("fit");
      } else {
        if (inside) scrollToIndex.current = at;
        const n = opened.reduce((s, d) => s + d.sizes.length, 0);
        const where = inside ? (at === 0 ? "al principio" : `después de la página ${at}`) : "al final";
        notify({
          message:
            opened.length === 1
              ? `Se añadieron ${pagesLabel(n)} de «${opened[0].name}» ${where}.`
              : `Se añadieron ${pagesLabel(n)} de ${opened.length} archivos ${where}.`,
        });
      }
    },
    [notify, pages.length, loadBytes],
  );

  /** Where the next file picked goes, when it was asked for from the Documento menu. */
  const insertAt = useRef<number | undefined>(undefined);
  const pickFiles = useCallback(() => {
    insertAt.current = undefined;
    fileInput.current?.click();
  }, []);

  /* ---------- Saving ---------- */

  /** Pages whose censored parts cannot be cut out of the content are redrawn as a picture. */
  const rasterize = useCallback(
    (docId: string, index: number, areas: Box[]) => rasterizeRedacted(docs[docId], index, areas),
    [docs],
  );

  /** The latest save, for the offer to download anyway (made by save itself). */
  const saveRef = useRef<
    (which: "all" | "selection", sign?: { request: SignRequest; p12?: Uint8Array }, force?: boolean, opts?: SaveOptions) => Promise<boolean>
  >(async () => false);
  const save = useCallback(
    async (which: "all" | "selection", sign?: { request: SignRequest; p12?: Uint8Array }, force = false, opts: SaveOptions = {}): Promise<boolean> => {
      const set = new Set(selected);
      const list = which === "all" ? pages : pages.filter((p) => set.has(p.id));
      if (!list.length || savingRef.current) return false;
      // Required fields left empty and answers in the wrong form are pointed out before the file goes.
      if (which === "all" && !force) {
        const problems = formProblems(formModel.all, state.fields, formModel.computed);
        if (problems.length) {
          setFlagged(new Set(problems.map((p) => p.key)));
          const missing = problems.filter((p) => p.reason === "required").length;
          const wrong = problems.length - missing;
          const parts = [
            missing ? (missing === 1 ? "1 campo obligatorio está vacío" : `${missing} campos obligatorios están vacíos`) : "",
            wrong ? (wrong === 1 ? "1 campo no tiene el formato pedido" : `${wrong} campos no tienen el formato pedido`) : "",
          ].filter(Boolean);
          const first = problems[0];
          desk.current?.scrollTo(first.pageId);
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              // Keys hold a NUL separator, which selectors cannot match: compare the attribute instead.
              const box = [...document.querySelectorAll<HTMLElement>(".desk [data-field]")].find((e) => e.dataset.field === first.key);
              const el = box?.querySelector<HTMLElement>("input, textarea, select");
              el?.focus({ preventScroll: true });
              el?.scrollIntoView({ block: "center" });
            }),
          );
          notify({
            tone: "error",
            message: `${parts.join(" y ")}: «${first.name}»${problems.length > 1 ? " y otros" : ""}. Están marcados en rojo.`,
            action: { label: "Descargar igual", run: () => void saveRef.current(which, sign, true, opts) },
            sticky: true,
          });
          return false;
        }
      }
      savingRef.current = true;
      setSaving(true);
      try {
        const ids = new Set(list.map((p) => p.id));
        const { bytes, fontFallback, flattenFailed, redacted, optimized, pdfa } = await buildPdf(
          list,
          docs,
          state.anns.filter((a) => ids.has(a.pageId)),
          { fields: { ...state.fields, ...formModel.computed }, flatten: flattenForm, ocr: state.ocr },
          { settings: opts.pdfa ? { ...state.doc, pdfa: true } : state.doc, rasterize, sign: sign?.request, codec: canvasCodec, author },
        );
        if (flattenFailed) {
          notify({
            tone: "error",
            message: "Algunos campos no se pudieron fijar en la página; el PDF se descargó con el formulario editable.",
          });
        }
        if (fontFallback) {
          notify({
            tone: "error",
            message: "Una fuente de tu equipo no se pudo incrustar y se usó Sans en su lugar. Revisa el texto en el PDF descargado.",
          });
        }
        // Blank pages Pliego added are not a second source: they neither rename nor "merge" the file.
        const real = list.filter((p) => !docs[p.docId].blank);
        const sources = new Set(real.map((p) => p.docId)).size;
        const base = stripExt(docs[(real[0] ?? list[0]).docId].name);
        if (pdfa && pdfa.part === null) {
          // Not PDF/A: said plainly, and the file is there for whoever wants it as it is.
          notify({
            tone: "error",
            message: `No se pudo guardar como PDF/A: ${pdfaProblems(pdfa.problems)}.`,
            action: { label: "Descargar sin PDF/A", run: () => downloadBytes(bytes, `${base} (editado).pdf`) },
            sticky: true,
          });
          return false;
        }
        const name = pdfa
          ? `${base} (PDF-A).pdf`
          : sign
          ? `${base} (firmado).pdf`
          : which === "selection"
            ? `${base} (extracto).pdf`
            : sources > 1
              ? `${base} (unido).pdf`
              : `${base} (editado).pdf`;
        downloadBytes(bytes, name);
        const bates = state.doc.bates;
        const numbered = bates ? `. Numerado de ${batesCode(bates, 0)} a ${batesCode(bates, list.length - 1)}` : "";
        if (bates) {
          // The next document numbered goes on from here.
          const memory: BatesMemory = { ...bates, next: bates.start + list.length, last: batesCode(bates, list.length - 1) };
          localStorage.setItem(BATES_KEY, JSON.stringify(memory));
        }
        if (which === "all") {
          dispatch({ type: "saved" });
          setFlagged(new Set());
        }
        if (pdfa) {
          const fonts = pdfa.fontsEmbedded.length;
          notify({
            message: `PDF/A-${pdfa.part}b descargado: ${name}${numbered}${fonts ? `. Se incrustaron ${fonts === 1 ? "1 fuente" : `${fonts} fuentes`}` : ""}.`,
          });
        } else if (sign) {
          const p12 = sign.p12;
          notify({
            message: `PDF firmado y descargado: ${name}`,
            ...(p12
              ? {
                  action: {
                    label: "Guardar el certificado",
                    run: () => downloadBytes(p12, `${stripExt(sign.request.signer.name) || "certificado"}.p12`, "application/x-pkcs12"),
                  },
                }
              : {}),
          });
        } else if (!fontFallback && !flattenFailed) {
          const gone = redacted
            ? `. Lo censurado se borró del archivo en ${redacted.pages === 1 ? "1 página" : `${redacted.pages} páginas`}.`
            : "";
          const lighter =
            optimized && optimized.saved > 1024
              ? `. Pesa ${fileSize(bytes.length)}, ${Math.round((optimized.saved / (bytes.length + optimized.saved)) * 100)} % menos.`
              : "";
          notify({ message: `PDF descargado: ${name}${numbered}${gone}${lighter}` });
        }
      } catch (err) {
        console.error(err);
        notify({ tone: "error", message: failMessage(err, sign ? "No se pudo firmar el PDF." : "No se pudo preparar el PDF.") });
        return false;
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
      return true;
    },
    [docs, pages, selected, notify, state.anns, state.fields, state.ocr, state.doc, flattenForm, rasterize, formModel, author],
  );
  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  /** What the downloaded file would weigh with a level of reduction (no password: it adds next to nothing). */
  const estimateSize = useCallback(
    async (level: OptimizeLevel | null) => {
      const { bytes } = await buildPdf(
        pages,
        docs,
        state.anns,
        { fields: { ...state.fields, ...formModel.computed }, flatten: flattenForm, ocr: state.ocr },
        { settings: { ...state.doc, optimize: level, security: null }, rasterize, codec: canvasCodec },
      );
      return bytes.length;
    },
    [pages, docs, state.anns, state.fields, state.ocr, state.doc, formModel.computed, flattenForm, rasterize],
  );

  /* ---------- Page actions ---------- */

  const remove = useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
      dispatch({ type: "remove", ids });
      // The offer undoes this removal only: once anything else changes, it no longer applies.
      const version = state.version + 1;
      notify({
        message: ids.length === 1 ? "Se eliminó 1 página." : `Se eliminaron ${ids.length} páginas.`,
        action: { label: "Deshacer", run: () => dispatch({ type: "undo", ifVersion: version }) },
        version,
      });
    },
    [notify, state.version],
  );

  /* ---------- Annotations ---------- */

  /** The page new images and signatures go to: the one being read. */
  const targetPage = useCallback(() => {
    const ref = pages.find((p) => p.id === current) ?? pages[0];
    if (!ref) return null;
    // What shows of it: a cropped page is placed on in its kept part.
    const { kept } = pageView(docs[ref.docId].sizes[ref.index], 0, ref.crop);
    return { ref, X: kept.x, Y: kept.y, W: kept.w, H: kept.h };
  }, [pages, current, docs]);

  const chooseTool = useCallback(
    (t: Tool) => {
      if (t === "image") {
        imageInput.current?.click();
        return;
      }
      if (t === "signature") {
        setShowSignature(true);
        return;
      }
      setTool(t);
      if (t !== "select") dispatch({ type: "selectAnn", id: null });
      if (view !== "read") setView("read");
    },
    [view],
  );

  const placeImage = useCallback(
    async (file: File) => {
      const page = targetPage();
      if (!page) return;
      try {
        const img = await readImage(file);
        // Natural size, but never more than 60 % of the page's width or 70 % of its height.
        const k = Math.min((72 / 96), (page.W * 0.6) / img.w, (page.H * 0.7) / img.h);
        const w = img.w * k;
        const h = img.h * k;
        dispatch({
          type: "addAnn",
          ann: { id: uid("a"), pageId: page.ref.id, kind: "image", x: page.X + (page.W - w) / 2, y: page.Y + (page.H - h) / 2, w, h, src: img.src, mime: img.mime },
        });
        setTool("select");
      } catch {
        notify({ tone: "error", message: `No se pudo leer «${file.name}». Prueba con una imagen PNG o JPG.` });
      }
    },
    [targetPage, notify],
  );

  /** The picture a file chosen next goes in place of. */
  const replacing = useRef<string | null>(null);

  const replaceImage = useCallback(
    async (id: string, file: File) => {
      const a = state.anns.find((x) => x.id === id);
      if (!a || a.kind !== "image") return;
      try {
        const img = await readImage(file);
        // The new picture fits in the old one's box, centred, keeping its own proportions.
        const k = Math.min(a.w / img.w, a.h / img.h);
        const w = img.w * k;
        const h = img.h * k;
        const next: Ann = { ...a, x: a.x + (a.w - w) / 2, y: a.y + (a.h - h) / 2, w, h, src: img.src, mime: img.mime };
        if (a.origin) next.origin = { ...a.origin, replaced: true };
        dispatch({ type: "updateAnn", ann: next });
        notify({ message: "Imagen reemplazada." });
      } catch {
        notify({ tone: "error", message: `No se pudo leer «${file.name}». Prueba con una imagen PNG o JPG.` });
      }
    },
    [state.anns, notify],
  );

  const saveSelectedImage = useCallback(async () => {
    const a = selectedAnn;
    if (!a || a.kind !== "image") return;
    const base = stripExt(docName) || "documento";
    try {
      const ref = pages.find((p) => p.id === a.pageId);
      if (a.origin && !a.origin.replaced && ref) {
        const doc = docs[ref.docId];
        const img = (await imagesOf(doc, ref.index)).find((x) => x.n === a.origin!.n);
        if (img) {
          const out = await saveImage(doc, ref.index, img);
          downloadBytes(out.bytes, `${base} (imagen ${img.n + 1}).${out.ext}`, out.mime);
          return;
        }
      }
      const bytes = new Uint8Array(await (await fetch(a.src)).arrayBuffer());
      downloadBytes(bytes, `${base} (imagen).${a.mime === "image/jpeg" ? "jpg" : "png"}`, a.mime);
    } catch (err) {
      console.error(err);
      notify({ tone: "error", message: "No se pudo guardar la imagen. Vuelve a intentarlo." });
    }
  }, [selectedAnn, docName, pages, docs, notify]);

  const imageActions = useMemo(
    () =>
      selectedAnn?.kind === "image"
        ? {
            replace: () => {
              replacing.current = selectedAnn.id;
              imageInput.current?.click();
            },
            save: () => void saveSelectedImage(),
            restore: selectedAnn.origin ? () => dispatch({ type: "restoreImage", id: selectedAnn.id }) : undefined,
          }
        : undefined,
    [selectedAnn, saveSelectedImage],
  );

  // ---------- Links ----------
  const [linkDraft, setLinkDraft] = useState<{ ann: LinkAnn; isNew: boolean } | null>(null);
  const [linkDetecting, setLinkDetecting] = useState(false);
  const pageIdFor = useCallback(
    (docId: string, index: number) => pages.find((p) => p.docId === docId && p.index === index)?.id ?? null,
    [pages],
  );
  const pageLabel = useCallback(
    (id: string) => {
      const i = pages.findIndex((p) => p.id === id);
      return i < 0 ? null : `página ${i + 1}`;
    },
    [pages],
  );
  const goToPage = useCallback((id: string) => desk.current?.scrollTo(id), []);
  const saveLink = useCallback((ann: LinkAnn) => {
    setLinkDraft((d) => {
      if (d) dispatch(d.isNew ? { type: "addAnn", ann } : { type: "updateAnn", ann });
      return null;
    });
  }, []);

  /** Turns every web address and e-mail written on the pages without a link into one. */
  const detectLinks = useCallback(async () => {
    if (linkDetecting) return;
    setLinkDetecting(true);
    try {
      const { findLinks } = await import("./links/detect");
      const made: LinkAnn[] = [];
      const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      for (const p of pages) {
        const doc = docs[p.docId];
        const glyphs = await pageGlyphs(doc.id, doc.proxy, p.index).catch(() => []);
        if (!glyphs.length) continue;
        const have: Box[] = [
          ...(await linksOf(doc, p.index)).map((l) => l.box),
          ...state.anns.filter((a): a is LinkAnn => a.kind === "link" && a.pageId === p.id && !a.origin?.removed),
        ];
        for (const f of findLinks(indexPage(glyphs), glyphs)) {
          if (f.rects.some((r) => have.some((h) => overlaps(r, h)))) continue;
          for (const r of f.rects) made.push({ id: uid("a"), pageId: p.id, kind: "link", x: r.x, y: r.y, w: r.w, h: r.h, url: f.url });
        }
      }
      if (!made.length) {
        notify({ message: "No hay direcciones web ni correos sin enlace en el documento." });
        return;
      }
      dispatch({ type: "addAnns", anns: made });
      const n = new Set(made.map((m) => `${m.pageId}|${m.url}`)).size;
      notify({ message: n === 1 ? "Se enlazó 1 dirección." : `Se enlazaron ${n} direcciones.` });
    } catch (err) {
      console.error(err);
      notify({ tone: "error", message: "No se pudieron buscar las direcciones. Vuelve a intentarlo." });
    } finally {
      setLinkDetecting(false);
    }
  }, [linkDetecting, pages, docs, state.anns, notify]);

  const linkActions = useMemo<LinkActions>(() => {
    const a = selectedAnn?.kind === "link" ? selectedAnn : null;
    if (!a) return { detect: () => void detectLinks(), detecting: linkDetecting };
    const label = a.page ? pageLabel(a.page) : null;
    const where = a.url ? `Lleva a ${a.url.replace(/^mailto:/, "")}` : label ? `Lleva a la ${label}` : undefined;
    return {
      detect: () => void detectLinks(),
      detecting: linkDetecting,
      where,
      edit: () => setLinkDraft({ ann: a, isNew: false }),
      open: a.url && safeUrl(a.url) ? () => window.open(a.url, "_blank", "noopener,noreferrer") : a.page && label ? () => goToPage(a.page!) : undefined,
      restore: a.origin && !a.origin.removed ? () => dispatch({ type: "restoreImage", id: a.id }) : undefined,
    };
  }, [selectedAnn, detectLinks, linkDetecting, pageLabel, goToPage]);

  const placeSignature = useCallback(
    (sig: SavedSignature) => {
      setShowSignature(false);
      setSigTarget(null);
      const page = sigTarget ? { ref: pages.find((p) => p.id === sigTarget.pageId)! } : targetPage();
      if (!page?.ref) return;
      let s: number, x: number, y: number;
      if (sigTarget) {
        // Fit the signature inside the field, centred.
        const b = sigTarget.box;
        s = Math.min((b.w * 0.92) / sig.w, (b.h * 0.85) / sig.h);
        x = b.x + (b.w - sig.w * s) / 2;
        y = b.y + (b.h - sig.h * s) / 2;
      } else {
        const t = targetPage()!;
        s = Math.min(160, t.W * 0.4) / sig.w;
        x = t.X + (t.W - sig.w * s) / 2;
        y = t.Y + t.H * 0.7 - (sig.h * s) / 2;
      }
      dispatch({
        type: "addAnn",
        ann: {
          id: uid("a"),
          pageId: page.ref.id,
          kind: "ink",
          color: sig.color,
          width: Math.max(1, 2.6 * s),
          paths: sig.paths.map((p) => p.map(([px, py]) => [x + px * s, y + py * s])),
        },
      });
      setTool("select");
    },
    [targetPage, sigTarget, pages],
  );

  /* ---------- OCR ---------- */

  const runOcr = useCallback(
    async (targets: { docId: string; index: number }[]) => {
      const todo = targets.filter((t) => !state.ocr[`${t.docId}:${t.index}`]);
      if (!todo.length || ocrRunning) return;
      setOcrRunning(true);
      const entries: Ocr = {};
      let found = 0;
      try {
        for (let i = 0; i < todo.length; i++) {
          const t = todo[i];
          const label = todo.length === 1 ? "Reconociendo el texto de la página" : `Reconociendo el texto: página ${i + 1} de ${todo.length}`;
          setBusy(`${label}…`);
          const lines = await recognizePage(docs[t.docId], t.index, (p) => setBusy(`${label}… ${Math.round(p * 100)} %`));
          if (lines.length) entries[`${t.docId}:${t.index}`] = lines;
          found += lines.length;
        }
        dispatch({ type: "setOcr", entries });
        notify(
          found
            ? {
                message: `Texto reconocido: ${found === 1 ? "1 línea" : `${found} líneas`}. Cámbialo con Editar texto (E); en el PDF descargado se podrá buscar y copiar.`,
              }
            : { tone: "error", message: "No se encontró texto en la imagen. Prueba con un escaneo más nítido o mejor iluminado." },
        );
      } catch (err) {
        console.warn("Pliego: text recognition failed", err);
        notify({
          tone: "error",
          message: navigator.onLine
            ? "No se pudo reconocer el texto. Vuelve a intentarlo; si sigue fallando, recarga la página."
            : "Sin conexión no se puede preparar el reconocimiento de texto la primera vez. Conéctate y vuelve a intentarlo; después funciona sin internet.",
        });
      } finally {
        setBusy(null);
        setOcrRunning(false);
      }
    },
    [docs, notify, ocrRunning, state.ocr],
  );

  /** Every page of a file that has no text of its own. */
  const ocrDoc = useCallback(
    async (docId: string) => {
      const list = pages.filter((p) => p.docId === docId);
      const scanned = await Promise.all(list.map((p) => hasNoText(docs[docId], p.index).catch(() => false)));
      runOcr(list.filter((_, i) => scanned[i]).map((p) => ({ docId, index: p.index })));
    },
    [pages, docs, runOcr],
  );
  const ocrDocRef = useRef(ocrDoc);
  ocrDocRef.current = ocrDoc;

  // A file whose first pages have no text is most likely a scan: say what OCR can do for it.
  const checkedDocs = useRef(new Set<string>());
  useEffect(() => {
    for (const d of Object.values(docs)) {
      if (checkedDocs.current.has(d.id)) continue;
      checkedDocs.current.add(d.id);
      if (d.blank) continue;
      const sample = d.sizes.slice(0, 3).map((_, i) => i);
      Promise.all(sample.map((i) => hasNoText(d, i)))
        .then((res) => {
          if (!res.every(Boolean)) return;
          notify({
            message: `«${d.name}» parece escaneado: su texto es una imagen. Reconócelo para poder editarlo, buscarlo y copiarlo.`,
            action: { label: "Reconocer texto", run: () => ocrDocRef.current(d.id) },
            sticky: true,
          });
        })
        .catch(() => undefined);
    }
  }, [docs, notify]);

  const runOcrRef = useRef(runOcr);
  runOcrRef.current = runOcr;

  const currentRef = pages.find((p) => p.id === current) ?? pages[0];
  const currentKey = currentRef ? `${currentRef.docId}:${currentRef.index}` : "";
  useEffect(() => {
    if (!currentRef) return;
    let live = true;
    hasNoText(docs[currentRef.docId], currentRef.index).then(
      (v) => live && setCurrentScanned(v),
      () => live && setCurrentScanned(false),
    );
    return () => {
      live = false;
    };
  }, [currentKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const pageOcr =
    currentScanned && currentRef && !state.ocr[currentKey]
      ? { running: ocrRunning, run: () => runOcr([{ docId: currentRef.docId, index: currentRef.index }]) }
      : null;

  /* ---------- Installed app ---------- */

  useEffect(() => {
    if (!pwa.updateReady) return;
    notify({
      message: dirty
        ? "Hay una versión nueva de Pliego. Al actualizar se recarga la página: descarga antes tus cambios."
        : "Hay una versión nueva de Pliego.",
      action: { label: "Actualizar", run: pwa.update },
      sticky: true,
    });
  }, [pwa.updateReady]); // eslint-disable-line react-hooks/exhaustive-deps

  const openFilesRef = useRef(openFiles);
  openFilesRef.current = openFiles;
  useEffect(() => onLaunchFiles((files) => openFilesRef.current(files)), []);



  const designControl = useMemo<DesignControl | null>(
    () =>
      designing
        ? {
            tool: fieldTool,
            selectedId: fieldSel,
            onSelect: (id) => {
              setFieldSel(id);
              // On a phone the panel covers the lower page: it opens when a field is picked.
              if (id && narrowScreen()) setShowFieldPanel(true);
            },
            onBox: (field, box) => {
              const { form, all, values } = formRef.current;
              applyForm(moveField(form, all, values, field.id, box));
            },
            onCreate: (pageId, t, box) => {
              const { form, all, values } = formRef.current;
              let c: Change = { form };
              let group: FieldDef[] | undefined;
              const base = all.find((f) => f.id === fieldSel);
              if (t === "radio" && base?.kind === "radio") {
                c = adopt(form, all, values, base.key);
                const key = c.form.defs.find((d) => d.id === base.id)?.key;
                group = c.form.defs.filter((d) => d.key === key);
              }
              const taken = new Set([...all.map((f) => f.name), ...c.form.defs.map((d) => d.name)]);
              const def = newField(t, uid("w"), pageId, box, taken, group);
              applyForm({ form: { ...c.form, defs: [...c.form.defs, def] }, values: c.values });
              setFieldSel(def.id);
              if (t !== "radio") setFieldTool("select");
            },
          }
        : null,
    [designing, fieldTool, fieldSel, applyForm],
  );

  const changeField = useCallback(
    (id: string, patch: Partial<FieldDef>) => {
      const { form, all, values } = formRef.current;
      applyForm(updateField(form, all, values, id, patch));
    },
    [applyForm],
  );
  const deleteField = useCallback(
    (id: string) => {
      const { form, all, values } = formRef.current;
      applyForm(removeField(form, all, values, id));
      setFieldSel(null);
    },
    [applyForm],
  );
  const copyField = useCallback(
    (id: string) => {
      const { form, all, values } = formRef.current;
      const c = duplicateField(form, all, values, id, uid("w"));
      applyForm(c);
      if (c.id) setFieldSel(c.id);
    },
    [applyForm],
  );
  const stepField = useCallback(
    (id: string, dir: -1 | 1) => {
      const { form, all, values } = formRef.current;
      applyForm(reorderField(form, all, values, id, dir));
    },
    [applyForm],
  );
  const startDesign = useCallback(() => {
    setView("read");
    setTool("select");
    dispatch({ type: "selectAnn", id: null });
    setShowCommentsRaw(false);
    setShowBookmarksRaw(false);
    setFieldTool("select");
    setFieldSel(null);
    setShowFieldPanel(!narrowScreen());
    setDesigning(true);
  }, []);
  const endDesign = useCallback(() => {
    setDesigning(false);
    setFieldSel(null);
    setFieldTool("select");
  }, []);
  const goToField = useCallback((id: string) => {
    setFieldSel(id);
    const f = formRef.current.all.find((x) => x.id === id);
    if (!f) return;
    let tries = 0;
    const show = () => {
      const el = document.querySelector(`[data-def="${CSS.escape(id)}"]`);
      if (el) el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
      else if (++tries < 20) requestAnimationFrame(show);
    };
    requestAnimationFrame(show);
  }, []);

  /** Looks for lines, boxes and squares on every page and turns them into fields, as one step. */
  const detectFields = useCallback(async () => {
    if (detecting) return;
    setDetecting(true);
    try {
      const { detectPage, purpose } = await import("./forms/detect");
      const { form, all } = formRef.current;
      const taken = new Set([...all.map((f) => f.name), ...form.defs.map((d) => d.name)]);
      const defs: FieldDef[] = [];
      for (const p of pages) {
        const doc = docs[p.docId];
        const glyphs = await pageGlyphs(doc.id, doc.proxy, p.index).catch(() => []);
        const existing = [...all, ...defs].filter((f) => f.pageId === p.id).map((f) => f.box);
        const found = await detectPage(doc.proxy, p.index, glyphs, existing);
        for (const s of found) {
          // The label tells what the line is for: a date, a signature, an email or a phone number.
          const kind = s.kind === "text" ? purpose(s.label) : null;
          const tool: FieldTool =
            s.kind === "checkbox" ? "checkbox" : kind === "date" ? "date" : kind === "signature" ? "signature" : s.multiline ? "paragraph" : "text";
          const def = newField(tool, uid("w"), p.id, s.box, taken);
          const name = s.label ? uniqueName(s.label.slice(0, 60), taken) : def.name;
          taken.add(name);
          const format = kind === "email" ? ({ type: "email" } as const) : kind === "phone" ? ({ type: "phone" } as const) : def.format;
          defs.push({ ...def, name, key: designKey(name), format });
        }
      }
      if (!defs.length) {
        notify({ message: "No se encontraron líneas, cajas ni casillas vacías que convertir en campos." });
        return;
      }
      const version = state.version + 1;
      applyForm({ form: { ...form, defs: [...form.defs, ...defs] } });
      setShowFieldPanel(true);
      setFieldSel(null);
      notify({
        message: `Se añadieron ${defs.length === 1 ? "1 campo" : `${defs.length} campos`}. Revisa sus nombres y tipos en el panel.`,
        action: { label: "Deshacer", run: () => dispatch({ type: "undo", ifVersion: version }) },
        version,
      });
    } catch (err) {
      console.error(err);
      notify({ tone: "error", message: "No se pudieron buscar los campos. Vuelve a intentarlo." });
    } finally {
      setDetecting(false);
    }
  }, [detecting, pages, docs, notify, state.version, applyForm]);

  const exportData = useCallback(
    (format: DataFormat) => {
      const f = DATA_FORMATS.find((x) => x.format === format)!;
      const base = stripExt(docName) || "formulario";
      const text = writeData(formEntries(formModel.all, state.fields, formModel.computed), format, `${base}.pdf`);
      downloadBytes(dataBytes(text, format), `${base} (datos).${f.ext}`, f.mime);
      setDialog(null);
      notify({ message: `Datos descargados: ${base} (datos).${f.ext}` });
    },
    [docName, formModel, state.fields, notify],
  );
  const importData = useCallback(
    async (file: File) => {
      let applied;
      try {
        applied = applyData(formModel.all, readData(new Uint8Array(await file.arrayBuffer())));
      } catch (err) {
        if (!(err instanceof DataError)) console.error(err);
        notify({ tone: "error", message: "Ese archivo no tiene datos de formulario que Pliego pueda leer. Usa un archivo FDF, XFDF, JSON o CSV." });
        return;
      }
      if (!applied.matched) {
        notify({ tone: "error", message: "Ninguno de los campos de ese archivo está en este formulario: revisa que sea el de este PDF." });
        return;
      }
      const version = state.version + 1;
      dispatch({ type: "setFields", values: applied.values });
      const extra = applied.unknown.length
        ? ` ${applied.unknown.length === 1 ? "1 dato no tenía" : `${applied.unknown.length} datos no tenían`} campo en este formulario.`
        : "";
      notify({
        message: `Se cargaron ${applied.matched === 1 ? "1 respuesta" : `${applied.matched} respuestas`}.${extra}`,
        action: { label: "Deshacer", run: () => dispatch({ type: "undo", ifVersion: version }) },
        version,
      });
    },
    [formModel.all, notify, state.version],
  );
  const clearForm = useCallback(() => {
    const values = clearedValues(formModel.all);
    const version = state.version + 1;
    dispatch({ type: "setFields", values });
    setFlagged(new Set());
    notify({
      message: "Se vaciaron las respuestas del formulario.",
      action: { label: "Deshacer", run: () => dispatch({ type: "undo", ifVersion: version }) },
      version,
    });
  }, [formModel.all, notify, state.version]);

  const formView = useMemo(
    () => ({ values: state.fields, computed: formModel.computed, byPage: formModel.byPage }),
    [state.fields, formModel.computed, formModel.byPage],
  );
  const formControl = useMemo<FormControl>(
    () => ({
      values: state.fields,
      computed: formModel.computed,
      byPage: formModel.byPage,
      onChange: (key: string, value: FieldValue) => dispatch({ type: "setField", key, value }),
      highlight: highlightFields,
      flagged,
      onSign: (pageId, box) => {
        setSigTarget({ pageId, box });
        setShowSignature(true);
      },
      design: designControl,
    }),
    [state.fields, formModel.computed, formModel.byPage, highlightFields, flagged, designControl],
  );
  /** The properties shown: those of the selected annotation, or of the tool about to draw. */
  const propsCtx: AnnKind | "edittext" | "textsel" | null = selectedAnn
    ? selectedAnn.kind
    : view === "read"
      ? tool === "edittext"
        ? "edittext"
        : textSel && tool === "select"
          ? "textsel"
          : (DRAW_TOOLS[tool] ?? null)
      : null;
  const propsValues = useMemo<ToolProps>(() => {
    const a = selectedAnn;
    if (!a) return toolProps;
    const v = { ...toolProps };
    if (a.kind === "highlight") v.marker = a.color;
    else if (a.kind === "note") v.note = a.color;
    else if ("color" in a) v.color = a.color;
    if (a.kind === "stamp") Object.assign(v, { stamp: a.label, stampDate: !!a.date });
    if ("width" in a && typeof a.width === "number") v.width = a.width;
    if (a.kind === "rect" || a.kind === "ellipse" || a.kind === "polygon" || a.kind === "cloud") v.fill = a.fill;
    if (a.kind === "text") Object.assign(v, { font: a.font, size: a.size, bold: a.bold, italic: a.italic });
    if (a.kind === "callout") v.size = a.size;
    if (a.kind === "measure") v.scale = a.scale;
    return v;
  }, [selectedAnn, toolProps]);

  const changeProps = useCallback(
    async (patch: Partial<ToolProps>) => {
      if (patch.font) await prepareLocalFont(patch.font);
      setToolProps((p) => {
        const next = { ...p, ...patch };
        localStorage.setItem(PROPS_KEY, JSON.stringify(next));
        return next;
      });
      const a = selectedAnn;
      if (!a) return;
      const n: Record<string, unknown> = { ...a };
      if (patch.marker && a.kind === "highlight") n.color = patch.marker;
      if (patch.color && a.kind !== "highlight" && a.kind !== "image" && a.kind !== "note") n.color = patch.color;
      if (patch.note && a.kind === "note") n.color = patch.note;
      if (a.kind === "stamp" && (patch.stamp !== undefined || patch.stampDate !== undefined)) {
        const label = patch.stamp ?? a.label;
        const date = (patch.stampDate ?? !!a.date) ? (a.date ?? stampDate()) : undefined;
        const size = stampSize(label, date, stampMeasure, stampScale(a));
        Object.assign(n, { label, date, x: a.x + (a.w - size.w) / 2, y: a.y + (a.h - size.h) / 2, w: size.w, h: size.h });
        // A stamp still in its preset colour takes the colour of the new preset.
        const preset = STAMPS.find((x) => x.label === label);
        if (preset && STAMPS.some((x) => x.label === a.label && x.color === a.color)) n.color = preset.color;
      }
      if (patch.width && "width" in a) n.width = patch.width;
      if (patch.fill !== undefined && (a.kind === "rect" || a.kind === "ellipse" || a.kind === "polygon" || a.kind === "cloud")) n.fill = patch.fill;
      if (patch.size !== undefined && a.kind === "callout") n.size = Math.min(24, patch.size);
      if (a.kind === "text") for (const k of ["font", "size", "bold", "italic"] as const) if (patch[k] !== undefined) n[k] = patch[k];
      dispatch({ type: "updateAnn", ann: n as unknown as Ann });
    },
    [selectedAnn],
  );

  const measureActions = useMemo<MeasureActions>(() => {
    const a = selectedAnn?.kind === "measure" ? selectedAnn : null;
    const mode = a?.mode ?? MEASURE_TOOLS[tool];
    return {
      scale: scaleLabel(a?.scale ?? toolProps.scale),
      setScale: () => setScaleDialog({ calibrating: null }),
      calibrate: a?.mode === "distance" ? () => setScaleDialog({ calibrating: pathLength(a.points, false) }) : undefined,
      hint: a
        ? undefined
        : mode === "distance"
          ? "Arrastra de un punto a otro."
          : mode === "area"
            ? "Pulsa cada esquina; termina pulsando dos veces o en la primera."
            : "Pulsa cada punto del recorrido; termina pulsando dos veces.",
    };
  }, [selectedAnn, tool, toolProps.scale]);

  /** A new scale: for the next measurements, the one chosen, and the rest of the document's if asked. */
  const applyScale = useCallback(
    (scale: Scale, everywhere: boolean) => {
      setScaleDialog(null);
      setToolProps((p) => {
        const next = { ...p, scale };
        localStorage.setItem(PROPS_KEY, JSON.stringify(next));
        return next;
      });
      const changed = state.anns.filter((a): a is MeasureAnn => a.kind === "measure" && (everywhere || a.id === selectedAnn?.id));
      if (changed.length) dispatch({ type: "updateAnns", anns: changed.map((a) => ({ ...a, scale })) });
      notify({ message: `Escala ${scaleLabel(scale)}.${changed.length > 1 ? ` Se actualizaron ${changed.length} medidas.` : ""}` });
    },
    [state.anns, selectedAnn, notify],
  );

  const askLocalFonts = useCallback(async () => {
    try {
      const fams = await requestLocalFonts();
      setLocalFonts(fams);
      notify({ message: `Ya puedes usar ${fams.length} fuentes de tu equipo. Elígelas en la lista de fuentes.` });
    } catch (err) {
      const denied = (err as { name?: string })?.name === "NotAllowedError" || (err as { name?: string })?.name === "SecurityError";
      notify({
        tone: "error",
        message: denied
          ? "El navegador no dio permiso para leer tus fuentes. Puedes activarlo en la configuración del sitio (icono junto a la dirección)."
          : "Este navegador no permite usar las fuentes de tu equipo. Ábrelo en Chrome o Edge para usarlas.",
      });
    }
  }, [notify]);

  useEffect(() => {
    // If the browser already granted access in an earlier visit, the list loads without asking.
    if (!hasDoc || localFonts.length) return;
    const perms = navigator.permissions as unknown as { query: (d: { name: string }) => Promise<PermissionStatus> } | undefined;
    perms
      ?.query({ name: "local-fonts" })
      .then((s) => {
        if (s.state === "granted") requestLocalFonts().then(setLocalFonts, () => undefined);
      })
      .catch(() => undefined);
    setLocalFonts(localFamilies());
  }, [hasDoc, localFonts.length]);

  /** Opens the comments panel on a note, to write in it. */
  const openNote = useCallback((id: string) => {
    setShowComments(true);
    setNoteFocus(id);
    dispatch({ type: "selectAnn", id });
  }, [setShowComments]);

  // The chosen text goes away with a change of tool or view, and when an annotation is picked.
  useEffect(() => {
    setTextSel(null);
  }, [tool, view, state.annSel]);

  const changeAuthor = useCallback((name: string) => {
    setAuthor(name);
    localStorage.setItem(AUTHOR_KEY, name);
  }, []);

  const copyText = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        notify({ message: "Texto copiado." });
      } catch {
        notify({ tone: "error", message: "El navegador no dejó copiar el texto. Usa Ctrl C de nuevo o copia desde el PDF descargado." });
      }
    },
    [notify],
  );

  /** The selected text in rows and columns: tabs for spreadsheets, an HTML table for word processors. */
  const copyTable = useCallback(
    async (sel: TextSel) => {
      const ref = pages.find((p) => p.id === sel.pageId);
      if (!ref) return;
      const doc = docs[ref.docId];
      const ocr = state.ocr[`${ref.docId}:${ref.index}`];
      const glyphs = [...(await pageGlyphs(doc.id, doc.proxy, ref.index).catch(() => [])), ...(ocr?.length ? glyphsFromLines(ocr, canvasMeasure) : [])];
      const rows = tableIn(piecesFromGlyphs(glyphs), union(sel.rects));
      if (!rows.length) {
        notify({ tone: "error", message: "No se pudo leer el texto elegido en filas y columnas. Usa Copiar para llevarlo como texto." });
        return;
      }
      const tsv = toTsv(rows);
      try {
        if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
          await navigator.clipboard.write([
            new ClipboardItem({
              "text/plain": new Blob([tsv], { type: "text/plain" }),
              "text/html": new Blob([toHtml(rows)], { type: "text/html" }),
            }),
          ]);
        } else await navigator.clipboard.writeText(tsv);
        const cols = Math.max(...rows.map((r) => r.length));
        notify({ message: `Tabla copiada: ${rows.length === 1 ? "1 fila" : `${rows.length} filas`} y ${cols === 1 ? "1 columna" : `${cols} columnas`}. Pégala en Excel o en Word.` });
      } catch {
        notify({ tone: "error", message: "El navegador no dejó copiar la tabla. Prueba otra vez, o expórtala con Documento, Exportar como Word, Excel, imagen o texto." });
      }
    },
    [pages, docs, state.ocr, notify],
  );

  const markText = useCallback(
    (sel: TextSel, kind: MarkKind) => {
      const ann = {
        id: uid("a"),
        pageId: sel.pageId,
        kind,
        ...union(sel.rects),
        rects: sel.rects,
        text: sel.text,
        color: kind === "highlight" ? toolProps.marker : kind === "redact" ? REDACT_COLOR : toolProps.color,
        ...(sel.dir[0] !== 1 || sel.dir[1] !== 0 ? { dir: sel.dir } : {}),
      } as Ann;
      return ann;
    },
    [toolProps.marker, toolProps.color],
  );

  const textActions = useMemo<TextActions | undefined>(() => {
    if (!textSel) return undefined;
    return {
      copy: () => copyText(textSel.text),
      copyTable: () => copyTable(textSel),
      mark: (kind) => {
        dispatch({ type: "addAnn", ann: markText(textSel, kind) });
        setTextSel(null);
      },
      comment: () => {
        const ref = pages.find((p) => p.id === textSel.pageId);
        if (!ref) return;
        const { kept } = pageView(docs[ref.docId].sizes[ref.index], 0, ref.crop);
        const mark = markText(textSel, "highlight");
        const b = union(textSel.rects);
        // The note goes in the right margin of what shows, level with the text, so it covers none of it.
        const right = kept.x + kept.w - NOTE_SIZE - 12;
        const note: Ann = {
          id: uid("a"),
          pageId: textSel.pageId,
          kind: "note",
          x: Math.max(kept.x, right),
          y: Math.max(kept.y, Math.min(kept.y + kept.h - NOTE_SIZE, b.y + b.h / 2 - NOTE_SIZE / 2)),
          text: "",
          color: toolProps.note,
          author,
          date: new Date().toISOString(),
          quote: textSel.text,
        };
        dispatch({ type: "addAnns", anns: [mark, note] });
        setTextSel(null);
        openNote(note.id);
      },
    };
  }, [textSel, copyText, copyTable, markText, pages, docs, toolProps.note, author, openNote]);

  const duplicateAnn = useCallback(() => {
    if (!selectedAnn) return;
    const copy = { ...translate(selectedAnn, 12, 12), id: uid("a") } as Ann;
    // A copy of a replacement is plain text: the original text is taken out only once.
    if (copy.kind === "text") delete copy.replace;
    // A copy of a picture of the page is a picture of Pliego's: the original stays where it is.
    if (copy.kind === "image" || copy.kind === "link") delete copy.origin;
    dispatch({ type: "addAnn", ann: copy });
  }, [selectedAnn]);

  const control = useMemo<LayerControl>(
    () => ({
      tool,
      props: toolProps,
      selectedId: state.annSel,
      dispatch,
      onPlaced: () => setTool("select"),
      localFonts,
      textSel,
      onTextSel: setTextSel,
      onOpenNote: openNote,
      author,
      onEditLink: (ann, isNew) => setLinkDraft({ ann, isNew }),
      onGoToPage: goToPage,
      pageIdFor,
      pageLabel,
    }),
    [tool, toolProps, state.annSel, localFonts, textSel, openNote, author, goToPage, pageIdFor, pageLabel],
  );

  const targetIds = useCallback(() => (selected.length ? selected : current ? [current] : []), [selected, current]);

  const closeDoc = useCallback(() => {
    // What was waiting to be kept is kept, so the work can be taken up again from the list.
    void work.flush();
    Object.values(docs).forEach((d) => d.proxy.loadingTask.destroy());
    dispatch({ type: "close" });
    setConfirmClose(false);
    setCurrent(null);
    setView("read");
  }, [docs, work]);

  /** Takes up work kept in the browser: its files, and the editing where it stood. */
  const resume = useCallback(
    async (id: string) => {
      setBusy("Abriendo tu trabajo…");
      const opened: SourceDoc[] = [];
      try {
        const got = await loadSession(id);
        if (!got) {
          notify({ tone: "error", message: "Ese trabajo ya no está guardado en este navegador." });
          work.refresh();
          return;
        }
        for (const d of got.rec.docs) {
          const doc = await loadBytes(got.files.get(d.id)!, d.name, d.id);
          if (!doc) {
            opened.forEach((o) => o.proxy.loadingTask.destroy());
            return;
          }
          opened.push(d.blank ? { ...doc, blank: true } : doc);
        }
        const st = got.rec.state;
        dispatch({
          type: "restore",
          docs: opened,
          snapshot: { pages: st.pages, anns: st.anns, fields: st.fields, ocr: st.ocr, doc: st.doc },
          past: st.past,
          future: st.future,
          saved: st.saved,
        });
        work.adopt(id, opened.map((d) => d.id));
        setDealKey((k) => k + 1);
        setZoom("fit");
      } catch (err) {
        console.warn(err);
        opened.forEach((o) => o.proxy.loadingTask.destroy());
        notify({ tone: "error", message: "No se pudo abrir ese trabajo. Puedes quitarlo de la lista y abrir el PDF de nuevo." });
      } finally {
        setBusy(null);
      }
    },
    [loadBytes, notify, work],
  );

  /* ---------- Zoom ---------- */

  const maxPagePt = useMemo(() => {
    let m = 0;
    for (const p of pages) m = Math.max(m, pageView(docs[p.docId].sizes[p.index], p.rotation, p.crop).seen.width);
    return m || 612;
  }, [pages, docs]);

  const gutter = deskWidth < 600 ? 32 : 96;
  // Side by side, two pages share the width (and the gap between them).
  const across = reading.layout === "single" ? 1 : 2;
  const spreadGutter = across > 1 && deskWidth >= 600 ? 40 : 0;
  const fitZoom = Math.min(1, Math.max(0.25, (deskWidth - gutter - spreadGutter - (across - 1) * 8) / across / (maxPagePt * PX_PER_PT)));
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
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest("input, textarea, select, [contenteditable='true']") || document.querySelector("dialog[open]")) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();

      if (mod && k === "o") {
        e.preventDefault();
        pickFiles();
        return;
      }
      if (!hasDoc) return;
      if (mod && k === "c" && textSel) {
        e.preventDefault();
        copyText(textSel.text);
      } else if (mod && k === "s") {
        e.preventDefault();
        save("all");
      } else if (e.key === "F5" && !mod) {
        e.preventDefault();
        startPresentationRef.current();
      } else if (mod && k === "p") {
        e.preventDefault();
        openPrintRef.current();
      } else if (mod && k === "z") {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "redo" : "undo" });
      } else if (mod && k === "y") {
        e.preventDefault();
        dispatch({ type: "redo" });
      } else if (mod && k === "d" && designing && fieldSel) {
        e.preventDefault();
        copyField(fieldSel);
      } else if (mod && k === "d" && selectedAnn) {
        e.preventDefault();
        duplicateAnn();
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
      } else if (designing) {
        const f = fieldSel ? formRef.current.all.find((x) => x.id === fieldSel) : null;
        const page = f ? pages.find((p) => p.id === f.pageId) : null;
        const step = f && page ? nudge(e.key, e.shiftKey, page.rotation) : null;
        if ((k === "delete" || k === "backspace") && f) {
          e.preventDefault();
          deleteField(f.id);
        } else if (step && f) {
          e.preventDefault();
          const { form, all, values } = formRef.current;
          applyForm(moveField(form, all, values, f.id, { ...f.box, x: f.box.x + step[0], y: f.box.y + step[1] }));
        } else if (!e.shiftKey && FIELD_KEYS[k]) {
          e.preventDefault();
          setFieldTool(FIELD_KEYS[k]);
        } else if (k === "escape") {
          if (fieldTool !== "select") setFieldTool("select");
          else if (fieldSel) setFieldSel(null);
        } else if (e.key === "?") {
          setShowKeys(true);
        }
      } else if ((k === "delete" || k === "backspace") && selectedAnn) {
        e.preventDefault();
        dispatch({ type: "removeAnn", id: selectedAnn.id });
      } else if ((k === "delete" || k === "backspace") && selected.length) {
        // Only pages chosen on purpose: a stray key never takes away the page being read.
        e.preventDefault();
        remove(selected);
      } else if (selectedAnn && k.startsWith("arrow")) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = k === "arrowleft" ? -step : k === "arrowright" ? step : 0;
        const dy = k === "arrowup" ? -step : k === "arrowdown" ? step : 0;
        dispatch({ type: "updateAnn", ann: translate(selectedAnn, dx, dy) });
      } else if (selectedAnn?.kind === "text" && k === "enter") {
        e.preventDefault();
        document
          .querySelector(`[data-page-layer="${selectedAnn.pageId}"]`)
          ?.dispatchEvent(new CustomEvent("pliego:edit", { detail: selectedAnn.id }));
      } else if (view === "read" && !e.shiftKey && TOOL_KEYS[k]) {
        e.preventDefault();
        chooseTool(TOOL_KEYS[k]);
      } else if (k === "r") {
        e.preventDefault();
        dispatch({ type: "rotate", ids: targetIds(), delta: e.shiftKey ? -90 : 90 });
      } else if (k === "g") {
        setTool("select");
        setView((v) => (v === "read" ? "organize" : "read"));
      } else if (k === "escape") {
        // Out of a drawing tool first (what was just drawn stays selected), then out of the selection.
        if (textSel) setTextSel(null);
        else if (tool !== "select") setTool("select");
        else if (selectedAnn) dispatch({ type: "selectAnn", id: null });
        else dispatch({ type: "clearSelection" });
      } else if (e.key === "?") {
        setShowKeys(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasDoc, pickFiles, save, stepZoom, remove, targetIds, selected, selectedAnn, duplicateAnn, view, chooseTool, tool, textSel, copyText, designing, fieldSel, fieldTool, pages, copyField, deleteField, applyForm]);

  const openSearch = useCallback(() => {
    setView("read");
    setSearchOpen(true);
    setSearchFocusKey((k) => k + 1);
  }, []);

  // Ctrl F searches the document, from anywhere, the search field included (it selects what was typed).
  useEffect(() => {
    if (!hasDoc) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "f" || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      openSearch();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasDoc, openSearch]);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setHits([]);
    setCurrentHit(-1);
  }, []);

  /** A comment of the file shown on its page for a moment, when it is chosen in the list. */
  const [commentMark, setCommentMark] = useState<{ pageId: string; rect: Box; key: string } | null>(null);
  useEffect(() => {
    if (!commentMark) return;
    const t = setTimeout(() => setCommentMark(null), 2400);
    return () => clearTimeout(t);
  }, [commentMark]);
  const hitsByPage = useMemo(() => {
    const m = new Map<string, SearchMark[]>();
    hits.forEach((h, i) => {
      const l = m.get(h.pageId) ?? [];
      l.push({ rects: h.rects, current: i === currentHit });
      m.set(h.pageId, l);
    });
    if (readMark) m.set(readMark.pageId, [...(m.get(readMark.pageId) ?? []), { rects: readMark.rects, current: false, tone: "read" }]);
    if (commentMark) m.set(commentMark.pageId, [...(m.get(commentMark.pageId) ?? []), { rects: [commentMark.rect], current: false, tone: "comment" }]);
    return m;
  }, [hits, currentHit, readMark, commentMark]);

  // The sentence read aloud stays in view: its page comes in, then the sentence, if it is off screen.
  useEffect(() => {
    if (!readMark) return;
    const t = setTimeout(() => {
      const el = document.querySelector<HTMLElement>(".search-hit[data-tone=read]");
      if (!el) return desk.current?.scrollTo(readMark.pageId);
      const r = el.getBoundingClientRect();
      const box = document.querySelector(".desk")?.getBoundingClientRect();
      if (box && (r.top < box.top + 40 || r.bottom > box.bottom - 80)) el.scrollIntoView({ block: "center", inline: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }, 60);
    return () => clearTimeout(t);
  }, [readMark]);

  const showResults = useCallback((list: Hit[], at: number) => {
    setHits(list);
    setCurrentHit(at);
    const h = list[at];
    if (!h) return;
    // Bring the page in, then centre the word once it is drawn.
    desk.current?.scrollTo(h.pageId);
    let tries = 0;
    const centre = () => {
      const el = document.querySelector('.search-hit[data-current="true"]');
      if (el) el.scrollIntoView({ block: "center", inline: "nearest" });
      else if (++tries < 20) requestAnimationFrame(centre);
    };
    requestAnimationFrame(centre);
  }, []);

  const markAll = useCallback(
    (list: Hit[], how: "highlight" | "redact") => {
      if (!list.length) return;
      dispatch({ type: "addAnns", anns: list.map((h) => markText({ pageId: h.pageId, rects: h.rects, text: h.text, dir: h.dir }, how)) });
      const n = list.length === 1 ? "1 resultado" : `${list.length} resultados`;
      notify({
        message:
          how === "redact"
            ? `Se censuraron ${n}. Al descargar, lo que hay debajo se borra del archivo.`
            : list.length === 1
              ? "Se resaltó 1 resultado."
              : `Se resaltaron ${list.length} resultados.`,
      });
    },
    [markText, notify],
  );

  // The file's own comments, read once each file is open.
  const [fileComments, setFileComments] = useState<FileComment[]>([]);
  useEffect(() => {
    let gone = false;
    Promise.all(
      Object.values(docs).map(async (d) => {
        if (d.blank) return [] as FileComment[];
        try {
          const lib = await d.lib;
          return d.sizes.flatMap((size, i) => readComments(lib, d.id, i, size.rotate));
        } catch {
          return [] as FileComment[];
        }
      }),
    ).then((all) => {
      if (!gone) setFileComments(all.flat());
    });
    return () => {
      gone = true;
    };
  }, [docs]);
  const comments = useMemo(() => commentItems(state.anns, pages, fileComments), [state.anns, pages, fileComments]);
  // The file's notes that bring no look of their own are drawn by Pliego, on every copy of their page.
  const pinsByPage = useMemo(() => {
    const m = new Map<string, FilePin[]>();
    const notes = fileComments.filter((c) => c.subtype === "Text" && !c.drawn);
    if (!notes.length) return m;
    for (const p of pages) {
      const here = notes.filter((c) => c.docId === p.docId && c.index === p.index);
      if (here.length)
        m.set(
          p.id,
          here.map((c) => ({ key: c.key, x: c.box.x, y: c.box.y, color: c.color ?? "#f5c542", title: c.text ? `${c.author ? `${c.author}: ` : ""}${c.text}` : "Nota" })),
        );
    }
    return m;
  }, [fileComments, pages]);
  const changeThread = useCallback(
    (item: CommentItem, thread: Thread) => {
      if (item.from === "own") {
        const a = state.anns.find((x) => x.id === item.ann.id);
        if (a) dispatch({ type: "updateAnn", ann: { ...a, ...thread } as Ann });
        return;
      }
      const all = { ...state.doc.threads };
      if (hasThread(thread)) all[item.comment.key] = thread;
      else delete all[item.comment.key];
      dispatch({ type: "setDoc", patch: { threads: Object.keys(all).length ? all : undefined } });
    },
    [state.anns, state.doc.threads],
  );

  /* ---------- Comments to and from other readers ---------- */

  const commentsInput = useRef<HTMLInputElement>(null);
  const [summarizing, setSummarizing] = useState(false);
  const exportComments = useCallback(async () => {
    const base = stripExt(docName) || "documento";
    try {
      const out = await writeXfdf({ file: `${base}.pdf`, pages, docs, anns: state.anns, fileComments, added: state.doc.threads, author });
      if (!out.count) {
        notify({ message: "No hay comentarios que exportar. Agrega una nota o un resaltado y vuelve a intentarlo." });
        return;
      }
      downloadBytes(new TextEncoder().encode(out.text), `${base} (comentarios).xfdf`, "application/vnd.adobe.xfdf");
      notify({ message: `${out.count === 1 ? "1 comentario descargado" : `${out.count} comentarios descargados`}: ${base} (comentarios).xfdf` });
    } catch (err) {
      console.error(err);
      notify({ tone: "error", message: "No se pudieron exportar los comentarios. Vuelve a intentarlo." });
    }
  }, [docName, pages, docs, state.anns, fileComments, state.doc.threads, author, notify]);

  const importComments = useCallback(
    async (file: File) => {
      let list;
      try {
        list = readXfdf(await file.text());
      } catch (err) {
        if (!(err instanceof XfdfError)) console.error(err);
        notify({ tone: "error", message: "Ese archivo no es un XFDF de comentarios. Expórtalos como XFDF desde el otro programa y vuelve a intentarlo." });
        return;
      }
      const got = importXfdf(
        list,
        await pageSpaces(pages, docs),
        { anns: state.anns, fileComments, added: state.doc.threads, docName: (id) => docs[id]?.name ?? "" },
        uid,
      );
      const answered = got.updated.length + Object.keys(got.threads).length;
      const skipped = got.skipped ? ` ${got.skipped === 1 ? "1 no se pudo traer" : `${got.skipped} no se pudieron traer`} (sonidos, archivos o páginas que no están).` : "";
      if (!got.anns.length && !answered) {
        notify({ message: list.length ? `Esos comentarios ya están en el documento.${skipped}` : "Ese archivo no tiene comentarios." });
        return;
      }
      const version = state.version + 1;
      dispatch({ type: "importComments", anns: got.anns, updated: got.updated, threads: got.threads });
      setShowComments(true);
      setShowLayers(false);
      const parts = [
        got.anns.length ? (got.anns.length === 1 ? "1 comentario nuevo" : `${got.anns.length} comentarios nuevos`) : "",
        answered ? (answered === 1 ? "respuestas o estado para 1 que ya estaba" : `respuestas o estado para ${answered} que ya estaban`) : "",
      ].filter(Boolean);
      notify({
        message: `Se agregaron ${parts.join(" y ")}.${skipped}`,
        action: { label: "Deshacer", run: () => dispatch({ type: "undo", ifVersion: version }) },
        version,
      });
    },
    [pages, docs, state.anns, fileComments, state.doc.threads, state.version, notify, setShowComments, setShowLayers],
  );

  const makeSummary = useCallback(
    async ({ mode, onlyCommented }: { mode: SummaryMode; onlyCommented: boolean }) => {
      setSummarizing(true);
      try {
        // The pages as they download, with every comment drawn on them.
        const { bytes } = await buildPdf(
          pages,
          docs,
          state.anns,
          { fields: { ...state.fields, ...formModel.computed }, flatten: true, ocr: state.ocr },
          { settings: { ...state.doc, flattenAnnots: true, threads: undefined, security: null, pdfa: false, optimize: null, attachments: [], access: null }, rasterize },
        );
        const libs = new Map<string, Awaited<SourceDoc["lib"]>>();
        for (const id of new Set(pages.map((p) => p.docId))) libs.set(id, await docs[id].lib);
        const byPage = new Map<number, ReturnType<typeof summaryEntry>[]>();
        for (const c of comments) byPage.set(c.page, [...(byPage.get(c.page) ?? []), summaryEntry(c, state.doc.threads)]);
        const out = await buildSummary({
          title: stripExt(docName) || "Documento",
          built: bytes,
          mode,
          onlyCommented,
          pages: pages.map((p, i) => ({ number: i + 1, entries: byPage.get(i) ?? [], source: { doc: libs.get(p.docId)!, index: p.index, rotate: docs[p.docId].sizes[p.index].rotate } })),
        });
        const name = `${stripExt(docName) || "documento"} (resumen de comentarios).pdf`;
        downloadBytes(out, name);
        setDialog(null);
        notify({ message: `Resumen descargado: ${name}` });
      } catch (err) {
        console.error(err);
        notify({ tone: "error", message: "No se pudo preparar el resumen. Vuelve a intentarlo." });
      } finally {
        setSummarizing(false);
      }
    },
    [pages, docs, state.anns, state.fields, state.ocr, state.doc, formModel.computed, rasterize, comments, docName, notify],
  );

  /* ---------- Accessibility ---------- */

  const [accessRead, setAccessRead] = useState<{ facts: AccessFacts; bytes: Uint8Array } | null>(null);
  /** Builds the document as it downloads (without tags, password or PDF/A) and reads what a screen reader would get. */
  const readAccess = useCallback(async () => {
    const { bytes } = await buildPdf(
      pages,
      docs,
      state.anns,
      { fields: { ...state.fields, ...formModel.computed }, flatten: flattenForm, ocr: state.ocr },
      { settings: { ...state.doc, access: null, security: null, pdfa: false, optimize: null }, rasterize, author },
    );
    const { PDFDocument } = await import("pdf-lib");
    return { facts: inspectAccess(await PDFDocument.load(bytes)), bytes };
  }, [pages, docs, state.anns, state.fields, state.ocr, state.doc, formModel.computed, flattenForm, rasterize, author]);
  const readAccessRef = useRef(readAccess);
  readAccessRef.current = readAccess;
  // Read when the dialog opens, and again once text is recognized from it.
  useEffect(() => {
    if (dialog !== "access") return;
    let live = true;
    setAccessRead(null);
    readAccessRef
      .current()
      .then((r) => live && setAccessRead(r))
      .catch((err) => {
        console.error(err);
        if (!live) return;
        setDialog(null);
        notify({ tone: "error", message: "No se pudo revisar el documento. Vuelve a intentarlo." });
      });
    return () => {
      live = false;
    };
  }, [dialog, state.ocr, notify]);

  const applyAccess = useCallback(
    (access: Access, title: string) => {
      dispatch({ type: "setDoc", patch: { access, meta: { ...state.doc.meta, title } } });
      setDialog(null);
      notify({ message: "Listo: el PDF se descargará preparado para lectores de pantalla." });
    },
    [state.doc.meta, notify],
  );

  const commentTools: MenuItem[] = [
    { label: "Resumir comentarios…", icon: <ListChecks size={16} aria-hidden="true" />, run: () => setDialog("summary"), disabled: !comments.length },
    { label: "Exportar comentarios (XFDF)", icon: <MessageSquareShare size={16} aria-hidden="true" />, run: () => void exportComments(), disabled: !comments.length },
    { label: "Importar comentarios…", icon: <MessageSquarePlus size={16} aria-hidden="true" />, run: () => commentsInput.current?.click(), separatorBefore: true },
  ];

  /* ---------- Pages and the document as a whole ---------- */

  const curIndex = Math.max(0, pages.findIndex((p) => p.id === current));
  const curPage = pages[curIndex];
  /** Where inserted pages go: after the last chosen page, or after the one being read. */
  const insertIndex = useCallback(() => {
    if (selected.length) return Math.max(...selected.map((id) => pages.findIndex((p) => p.id === id))) + 1;
    return pages.length ? curIndex + 1 : 0;
  }, [selected, pages, curIndex]);

  // A page that is about to be added is shown once it exists.
  useEffect(() => {
    const at = scrollToIndex.current;
    if (at === null || !pages[at]) return;
    scrollToIndex.current = null;
    const id = pages[at].id;
    requestAnimationFrame(() => requestAnimationFrame(() => desk.current?.scrollTo(id)));
  }, [pages]);

  const insertBlank = useCallback(async () => {
    const at = insertIndex();
    const ref = pages[Math.max(0, at - 1)];
    // As big as the page before it, as that page shows.
    const seen = ref ? pageView(docs[ref.docId].sizes[ref.index], ref.rotation, ref.crop).seen : { width: 595.28, height: 841.89 };
    try {
      const doc = await blankDoc(uid("d"), seen.width, seen.height);
      const version = state.version + 1;
      dispatch({ type: "add", docs: [doc], at });
      scrollToIndex.current = at;
      notify({
        message: at === 0 ? "Se insertó una página en blanco al principio." : `Se insertó una página en blanco después de la página ${at}.`,
        action: { label: "Deshacer", run: () => dispatch({ type: "undo", ifVersion: version }) },
        version,
      });
    } catch (err) {
      console.error(err);
      notify({ tone: "error", message: "No se pudo crear la página en blanco. Vuelve a intentarlo." });
    }
  }, [insertIndex, pages, docs, state.version, notify]);

  const insertPdf = useCallback(() => {
    insertAt.current = insertIndex();
    fileInput.current?.click();
  }, [insertIndex]);

  const duplicatePages = useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
      const version = state.version + 1;
      dispatch({ type: "duplicate", ids });
      notify({
        message: ids.length === 1 ? "Página duplicada: la copia va justo después." : `Se duplicaron ${ids.length} páginas: cada copia va después de su original.`,
        action: { label: "Deshacer", run: () => dispatch({ type: "undo", ifVersion: version }) },
        version,
      });
    },
    [notify, state.version],
  );

  const addBookmark = useCallback(async () => {
    const ref = curPage;
    if (!ref) return;
    const title = (await pageTitle(docs[ref.docId], ref.index)) ?? `Página ${curIndex + 1}`;
    const b = { id: uid("b"), title, pageId: ref.id, level: 0 };
    dispatch({ type: "setDoc", patch: { bookmarks: insertBookmark(state.doc.bookmarks, pages, b) } });
    setBookmarkFocus(b.id);
  }, [curPage, curIndex, docs, state.doc.bookmarks, pages]);

  const splitDoc = useCallback(
    async (parts: Part[]) => {
      const base = stripExt(docName);
      setSplitBusy("Preparando…");
      try {
        const files: Record<string, Uint8Array> = {};
        for (const [i, part] of parts.entries()) {
          setSplitBusy(`Preparando la parte ${i + 1} de ${parts.length}…`);
          const list = pages.slice(part.from, part.to + 1);
          const ids = new Set(list.map((p) => p.id));
          const { bytes } = await buildPdf(
            list,
            docs,
            state.anns.filter((a) => ids.has(a.pageId)),
            { fields: { ...state.fields, ...formModel.computed }, flatten: flattenForm, ocr: state.ocr },
            { settings: { ...state.doc, meta: { ...state.doc.meta, title: part.title ?? state.doc.meta.title } }, rasterize },
          );
          files[partName(base, part, i, parts.length)] = bytes;
        }
        const zip = zipSync(files, { level: 0 });
        downloadBytes(zip, `${base} (dividido).zip`, "application/zip");
        setDialog(null);
        notify({ message: `Se descargaron ${parts.length} PDF en «${base} (dividido).zip».` });
      } catch (err) {
        console.error(err);
        notify({ tone: "error", message: failMessage(err, "No se pudo dividir el documento.") });
      } finally {
        setSplitBusy(null);
      }
    },
    [docName, pages, docs, state.anns, state.fields, state.ocr, state.doc, flattenForm, notify, rasterize, formModel.computed],
  );

  /** The pages as a Word document, pictures or text: built like the download, then converted. */
  const convertTo = useCallback(
    async (req: ConvertRequest) => {
      const chosen = new Set(selected);
      const list = req.scope === "page" ? pages.slice(curIndex, curIndex + 1) : req.scope === "selected" ? pages.filter((p) => chosen.has(p.id)) : pages;
      if (!list.length) return;
      const base = stripExt(docName) || "documento";
      setConvertBusy("Preparando…");
      try {
        const ids = new Set(list.map((p) => p.id));
        // Form answers are drawn into the pages: they are part of what the pages say.
        const { bytes } = await buildPdf(
          list,
          docs,
          state.anns.filter((a) => ids.has(a.pageId)),
          { fields: { ...state.fields, ...formModel.computed }, flatten: true, ocr: state.ocr },
          { settings: { ...state.doc, security: null, optimize: null }, rasterize },
        );
        const out = await convertPdf(bytes, req.target, {
          base,
          title: state.doc.meta.title || base,
          dpi: req.dpi,
          first: pages.indexOf(list[0]) + 1,
          progress: (done, total) => setConvertBusy(total > 1 ? `Convirtiendo la página ${Math.min(done + 1, total)} de ${total}…` : "Convirtiendo…"),
        });
        if (out.empty) {
          notify({
            tone: "error",
            message:
              "Estas páginas no tienen texto que se pueda copiar. Si son un escaneo, usa Reconocer texto (OCR) y vuelve a exportar.",
          });
          return;
        }
        if (out.noTables) {
          notify({
            tone: "error",
            message: "No se encontraron tablas en estas páginas: texto en columnas alineadas, en dos filas o más. Para copiar una parte como tabla, selecciona su texto y elige Copiar tabla.",
          });
          return;
        }
        downloadBytes(out.bytes, out.name, out.type);
        setDialog(null);
        notify({ message: out.tables ? `Exportado: ${out.name}, con ${out.tables === 1 ? "1 tabla" : `${out.tables} tablas`}.` : `Exportado: ${out.name}` });
      } catch (err) {
        console.error(err);
        notify({ tone: "error", message: failMessage(err, "No se pudo exportar el documento.") });
      } finally {
        setConvertBusy(null);
      }
    },
    [selected, pages, curIndex, docName, docs, state.anns, state.fields, state.ocr, state.doc, formModel.computed, rasterize, notify],
  );

  // ---------- Improving scans ----------

  /** A page as it is drawn, without annotations: pixels at a resolution (fewer for a huge page). */
  const pagePixels = useCallback(async (ref: PageRef, dpi: number): Promise<{ img: Rgba; width: number; height: number }> => {
    const page = await docs[ref.docId].proxy.getPage(ref.index + 1);
    const base = page.getViewport({ scale: 1 });
    let scale = dpi / 72;
    const MAX = 16_000_000;
    if (base.width * base.height * scale * scale > MAX) scale = Math.sqrt(MAX / (base.width * base.height));
    const vp = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, viewport: vp, background: "#ffffff" }).promise;
    const img = { width: canvas.width, height: canvas.height, data: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
    canvas.width = canvas.height = 0;
    return { img, width: base.width, height: base.height };
  }, [docs]);

  const scanPreview = useCallback(async () => {
    const ref = currentRef;
    if (!ref) throw new Error("no page");
    return (await pagePixels(ref, PREVIEW_DPI)).img;
  }, [currentRef, pagePixels]);


  const improveScans = useCallback(
    async (req: ScanRequest) => {
      const chosen = new Set(selected);
      const list = req.scope === "page" ? (currentRef ? [currentRef] : []) : req.scope === "selected" ? pages.filter((p) => chosen.has(p.id)) : pages;
      if (!list.length) return;
      const dpi = req.settings.mode === "bw" ? 300 : 200;
      const out: Array<{ width: number; height: number; image: Enhanced }> = [];
      try {
        for (let i = 0; i < list.length; i++) {
          setScanBusy(list.length > 1 ? `Mejorando la página ${i + 1} de ${list.length}…` : "Mejorando…");
          // A moment for the busy message to show before the work holds up the page.
          await new Promise((r) => setTimeout(r, 30));
          const p = list[i];
          const { img, width, height } = await pagePixels(p, dpi);
          const quad = req.crop ? (p.id === currentRef?.id && req.quad ? req.quad : "auto") : null;
          out.push({ width, height, image: enhance(img, { ...req.settings, quad, dpi: (img.width / width) * 72 }) });
        }
        setScanBusy("Guardando…");
        const bytes = await scanPdf(out, jpegOf);
        // Named as the file its pages came from: the document keeps its name.
        const doc = await loadBytes(bytes, docs[list[0].docId].name);
        if (!doc) return;
        // Pages made here: what OCR can do for them is said below, not as for a scan just opened.
        checkedDocs.current.add(doc.id);
        const map = Object.fromEntries(list.map((p, i) => [p.id, { docId: doc.id, index: i }]));
        dispatch({ type: "replacePages", docs: [doc], map });
        setDialog(null);
        const n = list.length;
        notify({
          message: `${n === 1 ? "Página mejorada" : `${n} páginas mejoradas`}. Para buscar y copiar su texto, reconócelo.`,
          action: { label: "Reconocer texto", run: () => runOcrRef.current(list.map((_, i) => ({ docId: doc.id, index: i }))) },
        });
      } catch (err) {
        console.error(err);
        notify({ tone: "error", message: failMessage(err, "No se pudo mejorar el escaneo.") });
      } finally {
        setScanBusy(null);
      }
    },
    [selected, currentRef, pages, docs, pagePixels, loadBytes, notify],
  );

  // ---------- Sheets and paper ----------

  /** The document laid out on sheets for printing, downloaded as a new file. */
  const downloadImposed = useCallback(
    async (o: ImposeOptions) => {
      if (!pages.length) return;
      setImposeBusy("Preparando…");
      try {
        // What the pages show, notes and answers drawn in: only what is drawn goes onto the sheets.
        const { bytes } = await buildPdf(
          pages,
          docs,
          state.anns,
          { fields: { ...state.fields, ...formModel.computed }, flatten: true, ocr: state.ocr },
          { settings: { ...state.doc, security: null, optimize: null, pdfa: false, access: null, flattenAnnots: true }, rasterize },
        );
        const out = await impose(bytes, o);
        const base = stripExt(docName) || "documento";
        const name = o.layout === "booklet" ? `${base} (folleto).pdf` : `${base} (${o.layout} por hoja).pdf`;
        downloadBytes(out, name);
        setDialog(null);
        notify({ message: `Descargado: ${name}` });
      } catch (err) {
        console.error(err);
        notify({ tone: "error", message: failMessage(err, "No se pudo preparar el PDF para imprimir.") });
      } finally {
        setImposeBusy(null);
      }
    },
    [pages, docs, state.anns, state.fields, state.ocr, state.doc, formModel.computed, rasterize, docName, notify],
  );

  /** What paper the pages are now, said in words. */
  const paperSummary = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of pages) {
      const seen = pageView(docs[p.docId].sizes[p.index], p.rotation, p.crop).seen;
      const k = sheetOf(seen.width, seen.height);
      const label = k ? SHEETS[k].label : "otro tamaño";
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts]
      .map(([label, n]) => `${n === 1 ? "1 página" : `${n} páginas`} ${label === "otro tamaño" ? "de otro tamaño" : label}`)
      .join(", ");
  }, [pages, docs]);

  /** Another PDF, opened to take pages from (asking its password if it has one). */
  const pickPdf = useCallback(
    async (file: File) => {
      if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
        notify({ tone: "error", message: `«${file.name}» no es un PDF.` });
        return null;
      }
      try {
        return await loadBytes(new Uint8Array(await file.arrayBuffer()), file.name);
      } catch (err) {
        console.error(err);
        notify({ tone: "error", message: failMessage(err, `No se pudo abrir «${file.name}».`) });
        return null;
      }
    },
    [loadBytes, notify],
  );

  const pageRange = useMemo(() => {
    const at = selected.length > 1 ? selected.map((id) => pages.findIndex((p) => p.id === id)).filter((i) => i >= 0) : [curIndex];
    return { from: Math.min(...at) + 1, to: Math.max(...at) + 1 };
  }, [selected, pages, curIndex]);

  // The first page as seen, for the background's preview.
  const firstSeen = useMemo(() => {
    const p = pages[0];
    const d = p && state.docs[p.docId];
    return d ? pageView(d.sizes[p.index], p.rotation, p.crop).seen : { width: 595, height: 842 };
  }, [pages, state.docs]);

  // ---------- Attachments ----------
  // Those the open files carry, read once per file; the document's list is that, unless changed here.
  const [fileAtts, setFileAtts] = useState<{ key: string; doc: Attachment[]; page: Array<Attachment & { pageId: string }> } | null>(null);
  const attKey = useMemo(() => pages.map((p) => `${p.docId}:${p.index}`).join(","), [pages]);
  useEffect(() => {
    if (!pages.length) return;
    let live = true;
    const ids = [...new Set(pages.map((p) => p.docId))].filter((id) => !docs[id]?.blank);
    Promise.all(ids.map(async (id) => ({ id, list: readAttachments(await docs[id].lib) })))
      .then((read) => {
        if (!live) return;
        const page = read.flatMap(({ id, list }) =>
          list.flatMap((a) => {
            const at = pages.find((p) => p.docId === id && p.index === a.page);
            return a.page !== undefined && at ? [{ ...a, pageId: at.id }] : [];
          }),
        );
        setFileAtts({ key: attKey, doc: mergeAttachments(read.map((r) => r.list)), page });
      })
      .catch(() => live && setFileAtts({ key: attKey, doc: [], page: [] }));
    return () => {
      live = false;
    };
  }, [attKey, docs]); // eslint-disable-line react-hooks/exhaustive-deps
  const docAtts = state.doc.attachments ?? fileAtts?.doc ?? null;
  const attCount = (docAtts?.length ?? 0) + (fileAtts?.page.length ?? 0);
  const setAtts = useCallback((attachments: Attachment[]) => dispatch({ type: "setDoc", patch: { attachments } }), []);
  const addAtts = useCallback(
    async (files: File[]) => {
      const list = [...(docAtts ?? [])];
      for (const f of files) {
        const bytes = new Uint8Array(await f.arrayBuffer());
        list.push({ id: uid("att"), name: freeName(f.name, list.map((a) => a.name)), description: "", mime: f.type || guessMime(f.name), bytes, modified: new Date(f.lastModified) });
      }
      setAtts(list);
      notify({ message: files.length === 1 ? `Se adjuntó «${files[0].name}».` : `Se adjuntaron ${files.length} archivos.` });
    },
    [docAtts, setAtts, notify],
  );

  const inspectHidden = useCallback(async () => {
    setFindings(null);
    setDialog("hidden");
    let total = NO_FINDINGS;
    try {
      for (const p of pages) {
        const doc = docs[p.docId];
        if (doc.blank) continue;
        total = addFindings(total, inspectPage((await doc.lib).getPage(p.index), doc.sizes[p.index].rotate));
      }
      // Files attached to the document as a whole, besides the paper clips of its pages.
      total = { ...total, attachments: total.attachments + (docAtts?.length ?? 0) };
    } catch (err) {
      console.error(err);
    }
    setFindings(total);
  }, [pages, docs, docAtts]);

  // Files that come signed: their signatures are checked as they were, before any change.
  useEffect(() => {
    const fresh = Object.values(docs).filter((d) => !sigChecked.current.has(d.id));
    if (!fresh.length) return;
    for (const d of fresh) sigChecked.current.add(d.id);
    const signed = fresh.filter((d) => !d.blank && hasSignatures(d.bytes));
    if (!signed.length) return;
    void (async () => {
      const { checkSignatures } = await import("./security/signature");
      const found: Record<string, SignatureCheck[]> = {};
      for (const d of signed) {
        const list = await checkSignatures(d.bytes).catch(() => []);
        if (list.length) found[d.id] = list;
      }
      const all = Object.values(found).flat();
      if (!all.length) return;
      setSigChecks((prev) => ({ ...prev, ...found }));
      const ok = all.every((c) => c.status === "valid");
      notify({
        tone: ok ? "info" : "error",
        message:
          all.length === 1
            ? ok
              ? "Este PDF tiene una firma digital válida."
              : "Este PDF tiene una firma digital que no se pudo validar."
            : ok
              ? `Este PDF tiene ${all.length} firmas digitales válidas.`
              : `Este PDF tiene ${all.length} firmas digitales, y no todas son válidas.`,
        action: { label: "Ver firmas", run: () => setDialog("signatures") },
      });
    })();
  }, [docs, notify]);

  const signatures = useMemo(
    () => Object.entries(sigChecks).flatMap(([id, list]) => (docs[id] && pages.some((p) => p.docId === id) ? list.map((c) => ({ ...c, file: docs[id].name })) : [])),
    [sigChecks, docs, pages],
  );

  const signDoc = useCallback(
    async (f: SignForm): Promise<string | null> => {
      const sig = await import("./security/signature");
      let signer: Signer;
      let p12: Uint8Array | undefined;
      try {
        if (f.mode === "session" && signerRef.current) signer = signerRef.current;
        else if (f.mode === "file") signer = sig.openP12(new Uint8Array(await f.file.arrayBuffer()), f.password);
        else if (f.mode === "new") {
          signer = await sig.makeSigner({ name: f.name, email: f.email, org: f.org });
          p12 = sig.signerToP12(signer, f.password);
        } else return "Elige un certificado.";
      } catch (err) {
        if (err instanceof sig.CertificateError) {
          return {
            password: "La contraseña del certificado no es correcta. Escríbela de nuevo.",
            nokey: "Ese archivo no trae la clave privada. Hace falta el .p12 o .pfx que incluye la clave, no solo el certificado.",
            unsupported: "Ese certificado usa un tipo de clave que Pliego todavía no puede usar para firmar. Usa uno con clave RSA.",
            file: "Ese archivo no es un certificado .p12 o .pfx válido. Elige otro.",
          }[err.reason];
        }
        console.error(err);
        return "No se pudo abrir el certificado. Vuelve a intentarlo.";
      }
      const pageId = f.visible ? (curPage?.id ?? pages[0]?.id) : undefined;
      const done = await save("all", { request: { signer, reason: f.reason, location: f.location, pageId }, p12 });
      if (!done) return "No se pudo firmar el PDF. Vuelve a intentarlo; tus cambios siguen aquí.";
      signerRef.current = signer;
      setDialog(null);
      return null;
    },
    [save, curPage, pages],
  );

  // ---------- Flatten ----------
  const [fileAnnots, setFileAnnots] = useState<number | null>(null);
  const openFlatten = useCallback(() => {
    setFileAnnots(null);
    setDialog("flatten");
    const byDoc = new Map<string, number[]>();
    for (const p of pages) byDoc.set(p.docId, [...(byDoc.get(p.docId) ?? []), p.index]);
    Promise.all([...byDoc].map(async ([id, idx]) => countFlattenable(await docs[id].lib, idx)))
      .then((n) => setFileAnnots(n.reduce((a, b) => a + b, 0)))
      .catch(() => setFileAnnots(0));
  }, [pages, docs]);

  /** Printing counts the annotations the files bring, as flattening does. */
  const openPrint = useCallback(() => {
    if (!pages.length) return;
    setFileAnnots(null);
    setDialog("print");
    const byDoc = new Map<string, number[]>();
    for (const p of pages) byDoc.set(p.docId, [...(byDoc.get(p.docId) ?? []), p.index]);
    Promise.all([...byDoc].map(async ([id, idx]) => countFlattenable(await docs[id].lib, idx)))
      .then((n) => setFileAnnots(n.reduce((a, b) => a + b, 0)))
      .catch(() => setFileAnnots(0));
  }, [pages, docs]);

  useEffect(() => {
    openPrintRef.current = openPrint;
  }, [openPrint]);
  const readDone = useCallback((message: string, tone?: "error") => notify({ message, tone }), [notify]);
  const closeReader = useCallback(() => setReader(null), []);
  // Changing the pages (adding, moving, deleting) stops the reading: what was read no longer lines up.
  useEffect(() => {
    setReader(null);
  }, [pages, view]);
  const startPresentation = useCallback(() => {
    if (pages.length) setPresenting(Math.max(0, pages.findIndex((p) => p.id === current)));
  }, [pages, current]);
  useEffect(() => {
    startPresentationRef.current = startPresentation;
  }, [startPresentation]);

  /** The pages as they print: the download, without password, reduction or PDF/A, numbered as in the whole document. */
  const buildForPrint = useCallback(
    async (indices: number[], markup: boolean) => {
      const list = indices.map((i) => pages[i]).filter(Boolean);
      const ids = new Set(list.map((p) => p.id));
      const { bytes } = await buildPdf(
        list,
        docs,
        state.anns.filter((a) => ids.has(a.pageId) && (markup || !isMarkup(a))),
        { fields: { ...state.fields, ...formModel.computed }, flatten: flattenForm, ocr: state.ocr },
        { settings: { ...state.doc, security: null, optimize: null, pdfa: false, flattenAnnots: false }, rasterize, numbering: { positions: indices, total: pages.length } },
      );
      return markup ? bytes : stripMarkup(bytes);
    },
    [pages, docs, state.anns, state.fields, state.ocr, state.doc, formModel, flattenForm, rasterize],
  );

  /** Compares the document as it would download with another PDF. */
  const compareWith = useCallback(
    async (file: File) => {
      if (!pages.length || comparing) return;
      setComparing(true);
      notify({ message: `Comparando con «${file.name}»…` });
      try {
        const mine = await buildForPrint(
          pages.map((_, i) => i),
          true,
        );
        const other = new Uint8Array(await file.arrayBuffer());
        const result = await compareDocs({ bytes: mine, name: stripExt(docName) || "Este documento" }, { bytes: other, name: stripExt(file.name) || "El otro" });
        setComparison(result);
      } catch (err) {
        const message =
          err instanceof PdfOpenError && err.kind === "password"
            ? `«${file.name}» tiene contraseña. Ábrelo en Pliego, descárgalo sin ella y compáralo entonces.`
            : err instanceof PdfOpenError
              ? `«${file.name}» no es un PDF que se pueda leer.`
              : failMessage(err, "No se pudo comparar.");
        if (!(err instanceof PdfOpenError)) console.error(err);
        notify({ tone: "error", message });
      } finally {
        setComparing(false);
      }
    },
    [pages, comparing, buildForPrint, docName, notify],
  );

  const viewMenu: MenuItem[] = [
    { label: "Una página", icon: <RectangleVertical size={16} aria-hidden="true" />, kind: "radio", checked: reading.layout === "single", run: () => setReadingView({ layout: "single" }) },
    { label: "Dos páginas", icon: <Columns2 size={16} aria-hidden="true" />, kind: "radio", checked: reading.layout === "spread", run: () => setReadingView({ layout: "spread" }) },
    { label: "Dos páginas, con portada", icon: <BookOpen size={16} aria-hidden="true" />, kind: "radio", checked: reading.layout === "cover", run: () => setReadingView({ layout: "cover" }) },
    { label: "Modo noche", icon: <Moon size={16} aria-hidden="true" />, kind: "check", checked: reading.night, run: () => setReadingView({ night: !reading.night }), separatorBefore: true },
    {
      label: layers.length ? `Capas (${layers.length})` : "Capas",
      icon: <Layers size={16} aria-hidden="true" />,
      kind: "check",
      checked: showLayers,
      disabled: !layers.length,
      run: () => setShowLayers((v) => !v),
      separatorBefore: true,
    },
    { label: "Presentación", icon: <PresentationIcon size={16} aria-hidden="true" />, run: startPresentation, separatorBefore: true },
    {
      label: reader ? "Dejar de leer en voz alta" : "Leer en voz alta",
      icon: <Volume2 size={16} aria-hidden="true" />,
      run: () => {
        if (reader) return setReader(null);
        if (!canSpeak()) return notify({ tone: "error", message: "Este navegador no puede leer en voz alta. Prueba con Chrome, Edge o Safari." });
        setReader({ start: curIndex, key: Date.now() });
      },
    },
  ];

  const targets = selected.length ? selected.length : 1;
  const docMenu: MenuItem[] = [
    { label: "Insertar página en blanco", icon: <FilePlus size={16} aria-hidden="true" />, run: insertBlank },
    { label: "Insertar otro PDF aquí", icon: <FileInput size={16} aria-hidden="true" />, run: insertPdf },
    {
      label: targets > 1 ? `Duplicar ${targets} páginas` : "Duplicar página",
      icon: <CopyIcon size={16} aria-hidden="true" />,
      run: () => duplicatePages(targetIds()),
    },
    { label: "Recortar páginas…", icon: <Crop size={16} aria-hidden="true" />, run: () => setDialog("crop"), separatorBefore: true },
    { label: "Encabezado, pie y números…", icon: <PanelTop size={16} aria-hidden="true" />, run: () => setDialog("header") },
    { label: "Marca de agua…", icon: <Droplets size={16} aria-hidden="true" />, run: () => setDialog("watermark") },
    { label: "Numeración Bates…", icon: <Hash size={16} aria-hidden="true" />, run: () => setDialog("bates") },
    {
      label: "Marcadores",
      icon: <BookMarked size={16} aria-hidden="true" />,
      run: () => {
        setView("read");
        setShowBookmarks(true);
      },
      separatorBefore: true,
    },
    { label: "Dividir en varios PDF…", icon: <Scissors size={16} aria-hidden="true" />, run: () => setDialog("split"), disabled: pages.length < 2 },
    { label: "Propiedades del documento…", icon: <Info size={16} aria-hidden="true" />, run: () => setDialog("props") },
    {
      label: state.doc.optimize ? "Tamaño del PDF…" : "Reducir tamaño…",
      icon: <Shrink size={16} aria-hidden="true" />,
      run: () => setDialog("optimize"),
      separatorBefore: true,
    },
    { label: "Exportar como Word, Excel, imagen o texto…", icon: <FileOutput size={16} aria-hidden="true" />, run: () => setDialog("convert") },
    { label: "Mejorar escaneo…", icon: <ScanLine size={16} aria-hidden="true" />, run: () => setDialog("scan") },
    { label: "Intercalar caras…", icon: <ArrowDownUp size={16} aria-hidden="true" />, run: () => setDialog("interleave") },
    { label: "Reemplazar páginas…", icon: <Replace size={16} aria-hidden="true" />, run: () => setDialog("replace") },
    { label: state.doc.paper ? `Tamaño del papel: ${SHEETS[state.doc.paper].label}…` : "Tamaño del papel…", icon: <Scaling size={16} aria-hidden="true" />, run: () => setDialog("paper") },
    { label: "Varias páginas por hoja o folleto…", icon: <LayoutGrid size={16} aria-hidden="true" />, run: () => setDialog("impose") },
    { label: "Numeración de páginas…", icon: <ListOrdered size={16} aria-hidden="true" />, run: () => setDialog("labels") },
    { label: state.doc.background ? "Fondo de página: puesto…" : "Fondo de página…", icon: <PaintBucket size={16} aria-hidden="true" />, run: () => setDialog("background") },
    {
      label: state.doc.grayscale ? "Volver a los colores" : "Pasar a escala de grises",
      icon: <Contrast size={16} aria-hidden="true" />,
      run: () => {
        const grayscale = !state.doc.grayscale;
        dispatch({ type: "setDoc", patch: { grayscale } });
        const version = state.version + 1;
        notify({
          message: grayscale ? "Al descargar, las páginas quedarán en escala de grises." : "Las páginas se descargan con sus colores.",
          action: { label: "Deshacer", run: () => dispatch({ type: "undo", ifVersion: version }) },
          version,
        });
      },
    },
    { label: "Accesibilidad…", icon: <Accessibility size={16} aria-hidden="true" />, run: () => setDialog("access") },
    { label: "Procesar varios PDF…", icon: <Files size={16} aria-hidden="true" />, run: () => setDialog("batch") },
    { label: "Aplanar…", icon: <Layers size={16} aria-hidden="true" />, run: openFlatten },
    { label: "Guardar como PDF/A…", icon: <Archive size={16} aria-hidden="true" />, run: () => setDialog("pdfa") },
    { label: "Imprimir…", icon: <Printer size={16} aria-hidden="true" />, run: () => openPrint() },
    {
      label: comparing ? "Comparando…" : "Comparar con otro PDF…",
      icon: <GitCompareArrows size={16} aria-hidden="true" />,
      run: () => compareInput.current?.click(),
      disabled: comparing,
    },
    {
      label: attCount ? `Archivos adjuntos (${attCount})…` : "Archivos adjuntos…",
      icon: <Paperclip size={16} aria-hidden="true" />,
      run: () => setDialog("attachments"),
    },
    {
      label: formFields ? "Editar el formulario" : "Crear un formulario",
      icon: <FormInput size={16} aria-hidden="true" />,
      run: startDesign,
      separatorBefore: true,
    },
    ...(formFields
      ? [
          { label: "Importar datos del formulario…", icon: <FileUp size={16} aria-hidden="true" />, run: () => dataInput.current?.click() },
          { label: "Exportar datos del formulario…", icon: <FileDown size={16} aria-hidden="true" />, run: () => setDialog("data") },
          { label: "Vaciar el formulario", icon: <Eraser size={16} aria-hidden="true" />, run: clearForm },
        ]
      : []),
    {
      label: state.doc.security ? "Cambiar la contraseña…" : "Proteger con contraseña…",
      icon: <LockKeyhole size={16} aria-hidden="true" />,
      run: () => setDialog("security"),
      separatorBefore: true,
    },
    { label: "Quitar datos ocultos…", icon: <ScanEye size={16} aria-hidden="true" />, run: inspectHidden },
    { label: "Firmar digitalmente…", icon: <FileSignature size={16} aria-hidden="true" />, run: () => setDialog("sign") },
    ...(signatures.length
      ? [
          {
            label: signatures.length === 1 ? "Ver la firma del documento…" : `Ver las ${signatures.length} firmas del documento…`,
            icon: <ShieldCheck size={16} aria-hidden="true" />,
            run: () => setDialog("signatures"),
          },
        ]
      : []),
  ];

  const decor = useMemo(
    () => ({
      header: state.doc.header,
      watermark: state.doc.watermark,
      bates: state.doc.bates ?? null,
      file: stripExt(docName),
      date: todayLabel(),
      background: state.doc.background ?? null,
      gray: !!state.doc.grayscale,
      labels: state.doc.labels?.length ? labelsFor(state.doc.labels, pages.length) : null,
    }),
    [state.doc.header, state.doc.watermark, state.doc.bates, state.doc.background, state.doc.grayscale, state.doc.labels, pages.length, docName],
  );

  const goToAnn = useCallback((id: string) => {
    const a = state.anns.find((x) => x.id === id);
    if (!a) return;
    setTool("select");
    dispatch({ type: "selectAnn", id });
    desk.current?.scrollTo(a.pageId);
    let tries = 0;
    const show = () => {
      const el = document.querySelector(`[data-ann="${id}"]`);
      if (el) el.scrollIntoView({ block: "center", inline: "nearest" });
      else if (++tries < 20) requestAnimationFrame(show);
    };
    requestAnimationFrame(show);
  }, [state.anns]);
  const goToComment = useCallback(
    (item: CommentItem) => {
      if (item.from === "own") return goToAnn(item.ann.id);
      const c = item.comment;
      dispatch({ type: "selectAnn", id: null });
      desk.current?.scrollTo(item.pageId);
      setCommentMark({ pageId: item.pageId, rect: c.box, key: c.key });
      let tries = 0;
      const show = () => {
        const el = document.querySelector(".search-hit[data-tone=comment]");
        if (el) el.scrollIntoView({ block: "center", inline: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
        else if (++tries < 20) requestAnimationFrame(show);
      };
      requestAnimationFrame(show);
    },
    [goToAnn],
  );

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

  // Warn before leaving with changes that were never downloaded, unless they are kept in the browser.
  const workRef = useRef(work);
  workRef.current = work;
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      if (!workRef.current.keep || workRef.current.pending()) e.preventDefault();
    };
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
      accept="application/pdf,.pdf,image/jpeg,image/png,image/webp,image/gif,image/bmp"
      multiple
      hidden
      onChange={(e) => {
        if (e.target.files?.length) openFiles(e.target.files, insertAt.current);
        insertAt.current = undefined;
        e.target.value = "";
      }}
    />
  );

  const imagePicker = (
    <input
      ref={imageInput}
      type="file"
      accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
      hidden
      onChange={(e) => {
        const f = e.target.files?.[0];
        const into = replacing.current;
        replacing.current = null;
        if (f) void (into ? replaceImage(into, f) : placeImage(f));
        e.target.value = "";
      }}
    />
  );

  const comparePicker = (
    <input
      ref={compareInput}
      type="file"
      accept=".pdf,application/pdf"
      hidden
      aria-label="PDF para comparar"
      onChange={(e) => {
        const f = e.target.files?.[0];
        if (f) void compareWith(f);
        e.target.value = "";
      }}
    />
  );

  const dataPicker = (
    <input
      ref={dataInput}
      type="file"
      accept=".fdf,.xfdf,.xml,.json,.csv,.txt,application/vnd.fdf,application/vnd.adobe.xfdf,application/json,text/csv,text/plain"
      hidden
      aria-label="Archivo de datos del formulario"
      onChange={(e) => {
        const f = e.target.files?.[0];
        if (f) void importData(f);
        e.target.value = "";
      }}
    />
  );

  const overlays = (
    <>
      <Toast toast={toast} onDone={clearToast} />
      <ShortcutsDialog open={showKeys} onClose={() => setShowKeys(false)} mod={modKey} />
      <PasswordDialog request={pwRequest} onAnswer={(p) => pwRequest?.answer(p)} />
      <BatchDialog
        open={dialog === "batch"}
        codec={canvasCodec}
        onDownload={(bytes, name, type) => {
          downloadBytes(bytes, name, type);
          notify({ message: `Descargado: ${name}` });
        }}
        onClose={() => setDialog(null)}
      />
    </>
  );

  if (!hasDoc) {
    return (
      <>
        <Welcome
          dragging={dragging}
          busy={busy}
          onPick={pickFiles}
          onBatch={() => setDialog("batch")}
          onInstall={pwa.canInstall ? pwa.install : undefined}
          recent={
            <Recent
              list={work.recent}
              keep={work.keep}
              busy={!!busy}
              onOpen={(id) => void resume(id)}
              onRemove={(id) => void work.remove(id)}
              onClear={() => void work.clear()}
              onKeep={(on) => void work.setKeep(on)}
            />
          }
        />
        {input}
        {overlays}
      </>
    );
  }

  return (
    <FormValues.Provider value={formView}>
    <LayersContext.Provider value={layersByDoc}>
    <div className="app" data-view={view}>
      <TopBar
        name={docName}
        locked={!!state.doc.security}
        lighter={!!state.doc.optimize}
        pageCount={pages.length}
        dirty={dirty}
        view={view}
        zoomLabel={`${Math.round(effZoom * 100)} %`}
        canUndo={state.past.length > 0}
        canRedo={state.future.length > 0}
        saving={saving}
        onView={(v) => {
          setView(v);
          setTool("select");
        }}
        onUndo={() => dispatch({ type: "undo" })}
        onRedo={() => dispatch({ type: "redo" })}
        onZoom={stepZoom}
        onZoomFit={() => setZoom("fit")}
        onAdd={pickFiles}
        onDownload={() => save("all")}
        onClose={() => (dirty ? setConfirmClose(true) : closeDoc())}
        onShortcuts={() => setShowKeys(true)}
        searching={searchOpen}
        onSearch={() => (searchOpen ? closeSearch() : openSearch())}
        comments={{ open: showComments, count: comments.length }}
        onComments={() => setShowComments((v) => !v)}
        docMenu={docMenu}
        viewMenu={viewMenu}
      />

      <div className="workspace" data-panel={view === "read" && (showComments || showBookmarks || showLayers || (designing && showFieldPanel))} data-search={view === "read" && searchOpen}>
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
                annsByPage={annsByPage}
                fontsReady={fontsReady}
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
              annsByPage={annsByPage}
              control={control}
              form={formControl}
              ocr={state.ocr}
              fontsReady={fontsReady}
              hits={hitsByPage}
              pins={pinsByPage}
              decor={decor}
              layout={reading.layout}
              night={reading.night}
            />
            {reader && view === "read" && (
              <ReadAloud
                key={reader.key}
                pages={pages}
                docs={docs}
                ocr={state.ocr}
                start={Math.min(reader.start, pages.length - 1)}
                onMark={setReadMark}
                onDone={readDone}
                onClose={closeReader}
              />
            )}
            <FormBar
              open={!designing && !propsCtx && formFields > 0}
              onDesign={startDesign}
              fields={formFields}
              highlight={highlightFields}
              flatten={flattenForm}
              onHighlight={setHighlightFields}
              onFlatten={(v) => {
                setFlattenForm(v);
                localStorage.setItem(FLATTEN_KEY, v ? "1" : "0");
              }}
            />
            {designing ? (
              <>
                <FieldPalette tool={fieldTool} onTool={setFieldTool} />
                <DesignBar
                  tool={fieldTool}
                  count={uniqueFields(formModel.all).length}
                  panel={showFieldPanel}
                  detecting={detecting}
                  onDetect={detectFields}
                  onPanel={() => setShowFieldPanel((v) => !v)}
                  onDone={endDesign}
                />
                <FieldPanel
                  open={showFieldPanel}
                  all={formModel.all}
                  pages={pages}
                  selected={selectedField}
                  onSelect={(id) => (id ? goToField(id) : setFieldSel(null))}
                  onChange={changeField}
                  onDuplicate={copyField}
                  onDelete={deleteField}
                  onMove={stepField}
                  onClose={() => setShowFieldPanel(false)}
                />
              </>
            ) : (
              <ToolPalette tool={tool} onTool={chooseTool} />
            )}
            <PropsBar
              measureActions={measureActions}
              ctx={designing ? null : propsCtx}
              values={propsValues}
              selected={!!selectedAnn}
              replacing={selectedAnn?.kind === "text" && !!selectedAnn.replace}
              onPageText={!!selectedAnn && onText(selectedAnn)}
              textActions={textActions}
              pageOcr={pageOcr}
              localFonts={localFonts}
              onChange={changeProps}
              onRequestLocalFonts={askLocalFonts}
              onDelete={() => selectedAnn && dispatch({ type: "removeAnn", id: selectedAnn.id })}
              onDuplicate={duplicateAnn}
              imageActions={imageActions}
              linkActions={linkActions}
            />
            <SearchBar
              open={searchOpen}
              focusKey={searchFocusKey}
              pages={pages}
              docs={docs}
              ocr={state.ocr}
              onResults={showResults}
              onMarkAll={markAll}
              onClose={closeSearch}
            />
            <CommentsPanel
              open={showComments}
              items={comments}
              added={state.doc.threads}
              selectedId={state.annSel ?? commentMark?.key ?? null}
              focusId={noteFocus}
              author={author}
              onAuthor={changeAuthor}
              onSelect={goToComment}
              onThread={changeThread}
              tools={
                <Menu
                  label="Más acciones de comentarios"
                  className="comments-tools"
                  items={commentTools}
                  button={<MoreHorizontal size={16} aria-hidden="true" />}
                />
              }
              onNoteText={(id, text) => {
                const a = state.anns.find((x) => x.id === id);
                if (a?.kind === "note" && a.text !== text) dispatch({ type: "updateAnn", ann: { ...a, text } });
              }}
              onDelete={(id) => dispatch({ type: "removeAnn", id })}
              onClose={() => {
                setShowComments(false);
                setNoteFocus(null);
              }}
            />
            <LayersPanel
              open={showLayers}
              layers={layers}
              choices={state.doc.layers ?? {}}
              names={Object.fromEntries(Object.values(docs).map((d) => [d.id, d.name]))}
              onChange={(c) => dispatch({ type: "setDoc", patch: { layers: Object.keys(c).length ? c : undefined } })}
              onClose={() => setShowLayers(false)}
            />
            <BookmarksPanel
              open={showBookmarks}
              bookmarks={state.doc.bookmarks}
              pages={pages}
              current={curIndex}
              focusId={bookmarkFocus}
              onAdd={addBookmark}
              onChange={(bookmarks) => dispatch({ type: "setDoc", patch: { bookmarks } })}
              onGo={(id) => desk.current?.scrollTo(id)}
              onClose={() => {
                setShowBookmarks(false);
                setBookmarkFocus(null);
              }}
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
              annsByPage={annsByPage}
              fontsReady={fontsReady}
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
        onDuplicate={() => duplicatePages(selected)}
        onExtract={() => save("selection")}
        onRemove={() => remove(selected)}
        onClear={() => dispatch({ type: "clearSelection" })}
      />

      <CloseDialog
        open={confirmClose}
        name={docName}
        pages={pages.length}
        kept={work.keep}
        onCancel={() => setConfirmClose(false)}
        onConfirm={closeDoc}
      />
      <SignatureDialog
        open={showSignature}
        onClose={() => {
          setShowSignature(false);
          setSigTarget(null);
        }}
        onPlace={placeSignature}
      />
      <CropDialog
        open={dialog === "crop"}
        pages={pages}
        docs={docs}
        current={curIndex}
        selected={selected}
        onClose={() => setDialog(null)}
        onApply={(crops) => {
          setDialog(null);
          const n = Object.keys(crops).length;
          const removing = Object.values(crops).every((c) => !c);
          const version = state.version + 1;
          dispatch({ type: "crop", crops });
          notify({
            message: removing
              ? n === 1 ? "Se quitó el recorte de la página." : `Se quitó el recorte de ${n} páginas.`
              : n === 1 ? "Página recortada." : `Se recortaron ${n} páginas.`,
            action: { label: "Deshacer", run: () => dispatch({ type: "undo", ifVersion: version }) },
            version,
          });
        }}
      />
      <HeaderDialog
        open={dialog === "header"}
        value={state.doc.header}
        doc={curPage && docs[curPage.docId]}
        page={curPage}
        index={curIndex}
        total={pages.length}
        file={stripExt(docName)}
        onClose={() => setDialog(null)}
        onApply={(header) => {
          setDialog(null);
          dispatch({ type: "setDoc", patch: { header } });
          notify({ message: header ? "Encabezado y pie listos en todas las páginas." : "Se quitaron el encabezado y el pie." });
        }}
      />
      <WatermarkDialog
        open={dialog === "watermark"}
        value={state.doc.watermark}
        doc={curPage && docs[curPage.docId]}
        page={curPage}
        index={curIndex}
        total={pages.length}
        onClose={() => setDialog(null)}
        onApply={(watermark) => {
          setDialog(null);
          dispatch({ type: "setDoc", patch: { watermark } });
          notify({ message: watermark ? "Marca de agua lista en todas las páginas." : "Se quitó la marca de agua." });
        }}
      />
      <AttachmentsDialog
        open={dialog === "attachments"}
        list={docAtts}
        onPage={fileAtts?.key === attKey ? fileAtts.page : []}
        pageLabel={(id) => pageLabel(id) ?? "página"}
        onAdd={(files) => void addAtts(files)}
        onRemove={(id) => setAtts((docAtts ?? []).filter((a) => a.id !== id))}
        onRestore={(a, at) => {
          const list = (docAtts ?? []).filter((x) => x.id !== a.id);
          list.splice(Math.max(0, Math.min(at, list.length)), 0, a);
          setAtts(list);
        }}
        onDescribe={(id, description) => setAtts((docAtts ?? []).map((a) => (a.id === id ? { ...a, description } : a)))}
        onSave={(a) => downloadBytes(a.bytes, a.name, a.mime)}
        onClose={() => setDialog(null)}
      />
      <PrintDialog
        open={dialog === "print"}
        total={pages.length}
        current={Math.max(0, pages.findIndex((p) => p.id === current))}
        selected={pages.flatMap((p, i) => (selected.includes(p.id) ? [i] : []))}
        markupCount={fileAnnots === null ? null : fileAnnots + state.anns.filter(isMarkup).length}
        build={buildForPrint}
        onPrinted={(n) => {
          setDialog(null);
          notify({ message: n === 1 ? "Se envió 1 hoja a imprimir." : `Se enviaron ${n} hojas a imprimir.` });
        }}
        onError={(err) => {
          console.error(err);
          notify({ tone: "error", message: failMessage(err, "No se pudo preparar la impresión.") });
        }}
        onClose={() => setDialog(null)}
      />
      <PdfaDialog
        open={dialog === "pdfa"}
        password={!!state.doc.security}
        attachments={attCount}
        saving={saving}
        onRemovePassword={() => {
          dispatch({ type: "setDoc", patch: { security: null } });
          notify({ message: "Se quitó la contraseña de la descarga.", action: { label: "Deshacer", run: () => dispatch({ type: "undo" }) } });
        }}
        onSave={() => {
          // Closed first: what the download has to say (or offer) must not sit under the dialog.
          setDialog(null);
          void save("all", undefined, false, { pdfa: true });
        }}
        onClose={() => setDialog(null)}
      />
      <AccessDialog
        open={dialog === "access"}
        facts={accessRead?.facts ?? null}
        bytes={accessRead?.bytes ?? null}
        current={state.doc.access ?? null}
        title={state.doc.meta.title || accessRead?.facts.title || stripExt(docName)}
        ocrBusy={ocrRunning}
        onOcr={(list) => runOcr(list.map((i) => ({ docId: pages[i].docId, index: pages[i].index })))}
        onApply={applyAccess}
        onRemove={() => {
          dispatch({ type: "setDoc", patch: { access: null } });
          setDialog(null);
          notify({ message: "El PDF se descargará sin etiquetas de accesibilidad." });
        }}
        onClose={() => setDialog(null)}
      />
      <SummaryDialog open={dialog === "summary"} count={comments.length} busy={summarizing} onMake={(v) => void makeSummary(v)} onClose={() => setDialog(null)} />
      <input
        ref={commentsInput}
        type="file"
        accept=".xfdf,.xml,application/vnd.adobe.xfdf,application/xml,text/xml"
        hidden
        aria-label="Archivo de comentarios"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importComments(f);
          e.target.value = "";
        }}
      />
      <FlattenDialog
        open={dialog === "flatten"}
        form={flattenForm}
        annots={!!state.doc.flattenAnnots}
        formFields={formFields}
        fileAnnots={fileAnnots}
        notes={state.anns.filter((a) => a.kind === "note").length}
        onClose={() => setDialog(null)}
        onApply={({ form, annots }) => {
          setDialog(null);
          if (form !== flattenForm) {
            setFlattenForm(form);
            localStorage.setItem(FLATTEN_KEY, form ? "1" : "0");
          }
          if (annots !== !!state.doc.flattenAnnots) dispatch({ type: "setDoc", patch: { flattenAnnots: annots } });
          notify({
            message:
              form || annots
                ? `Al descargar se aplanará${form && annots ? "n el formulario y las anotaciones" : form ? " el formulario" : "n las notas y anotaciones"}.`
                : "Al descargar nada se aplanará.",
          });
        }}
      />
      <BatesDialog
        open={dialog === "bates"}
        value={state.doc.bates ?? null}
        header={state.doc.header}
        doc={curPage && docs[curPage.docId]}
        page={curPage}
        index={curIndex}
        total={pages.length}
        onClose={() => setDialog(null)}
        onApply={(bates) => {
          setDialog(null);
          dispatch({ type: "setDoc", patch: { bates } });
          notify({
            message: bates ? `Numeración Bates lista: de ${batesCode(bates, 0)} a ${batesCode(bates, pages.length - 1)}.` : "Se quitó la numeración Bates.",
          });
        }}
      />
      <SplitDialog
        open={dialog === "split"}
        pages={pages}
        bookmarks={state.doc.bookmarks}
        busy={splitBusy}
        onClose={() => setDialog(null)}
        onSplit={splitDoc}
      />
      <LinkDialog
        draft={linkDraft}
        pages={pages.length}
        pageNumber={(id) => {
          const i = pages.findIndex((p) => p.id === id);
          return i < 0 ? null : i + 1;
        }}
        pageIdAt={(n) => pages[n - 1]?.id ?? null}
        onSave={saveLink}
        onClose={() => setLinkDraft(null)}
      />
      <ConvertDialog
        open={dialog === "convert"}
        current={curIndex}
        selected={selected.length}
        total={pages.length}
        busy={convertBusy}
        onClose={() => setDialog(null)}
        onConvert={convertTo}
      />
      <ImposeDialog
        open={dialog === "impose"}
        pages={pages.length}
        paper={likelyPaper(navigator.language)}
        busy={imposeBusy}
        onApply={downloadImposed}
        onClose={() => setDialog(null)}
      />
      <PaperDialog
        open={dialog === "paper"}
        value={state.doc.paper ?? null}
        sizes={paperSummary}
        onApply={(paper) => {
          setDialog(null);
          if ((state.doc.paper ?? null) === paper) return;
          dispatch({ type: "setDoc", patch: { paper } });
          notify({ message: paper ? `Al descargar, las páginas serán ${SHEETS[paper].label}.` : "Las páginas se descargan con su tamaño." });
        }}
        onClose={() => setDialog(null)}
      />
      <InterleaveDialog
        open={dialog === "interleave"}
        pages={pages.length}
        pick={pickPdf}
        onApply={({ other, reverse }) => {
          dispatch({ type: "interleave", docs: other ? [other] : undefined, reverse });
          setDialog(null);
          const version = state.version + 1;
          notify({ message: "Caras intercaladas.", action: { label: "Deshacer", run: () => dispatch({ type: "undo", ifVersion: version }) }, version });
        }}
        onClose={() => setDialog(null)}
      />
      <LabelsDialog
        open={dialog === "labels"}
        value={state.doc.labels ?? null}
        count={pages.length}
        onApply={(labels) => {
          setDialog(null);
          if (JSON.stringify(state.doc.labels ?? null) === JSON.stringify(labels)) return;
          dispatch({ type: "setDoc", patch: { labels } });
          const version = state.version + 1;
          notify({
            message: labels ? `Páginas numeradas: ${labelsFor(labels, pages.length).slice(0, 3).join(", ")}…` : "Las páginas se numeran 1, 2, 3…",
            action: { label: "Deshacer", run: () => dispatch({ type: "undo", ifVersion: version }) },
            version,
          });
        }}
        onClose={() => setDialog(null)}
      />
      <BackgroundDialog
        open={dialog === "background"}
        value={state.doc.background ?? null}
        page={firstSeen}
        onApply={(background) => {
          setDialog(null);
          dispatch({ type: "setDoc", patch: { background } });
          const version = state.version + 1;
          notify({
            message: background ? "Fondo puesto en todas las páginas." : "Fondo quitado.",
            action: { label: "Deshacer", run: () => dispatch({ type: "undo", ifVersion: version }) },
            version,
          });
        }}
        onClose={() => setDialog(null)}
      />
      <ReplaceDialog
        open={dialog === "replace"}
        pages={pages.length}
        from={pageRange.from}
        to={pageRange.to}
        pick={pickPdf}
        onApply={({ other, from, to, start }) => {
          const map = Object.fromEntries(pages.slice(from - 1, to).map((p, i) => [p.id, { docId: other.id, index: start - 1 + i }]));
          dispatch({ type: "replacePages", docs: [other], map });
          setDialog(null);
          const n = to - from + 1;
          const version = state.version + 1;
          notify({
            message: n === 1 ? "Página reemplazada." : `${n} páginas reemplazadas.`,
            action: { label: "Deshacer", run: () => dispatch({ type: "undo", ifVersion: version }) },
            version,
          });
        }}
        onClose={() => setDialog(null)}
      />
      <ScanDialog
        open={dialog === "scan"}
        current={curIndex}
        selected={selected.length}
        total={pages.length}
        textPages={!currentScanned}
        busy={scanBusy}
        preview={scanPreview}
        onApply={improveScans}
        onClose={() => setDialog(null)}
      />
      <PropertiesDialog
        open={dialog === "props"}
        meta={state.doc.meta}
        pages={pages.length}
        file={docName}
        onClose={() => setDialog(null)}
        onApply={(meta) => {
          setDialog(null);
          dispatch({ type: "setDoc", patch: { meta } });
          notify({ message: "Propiedades guardadas. Se escriben en el PDF al descargarlo." });
        }}
      />
      <SignDialog
        open={dialog === "sign"}
        sessionName={signerRef.current?.name ?? null}
        pageLabel={String(curIndex + 1)}
        onClose={() => setDialog(null)}
        onSign={signDoc}
      />
      <SignaturesDialog open={dialog === "signatures"} list={signatures} onClose={() => setDialog(null)} onSign={() => setDialog("sign")} />
      <HiddenDataDialog
        open={dialog === "hidden"}
        findings={findings}
        meta={state.doc.meta}
        value={state.doc.cleanup}
        onClose={() => setDialog(null)}
        onApply={(cleanup) => {
          setDialog(null);
          dispatch({ type: "setDoc", patch: { cleanup, ...(cleanup?.meta ? { meta: EMPTY_META } : {}) } });
          notify({
            message: cleanup
              ? "Listo: los datos ocultos elegidos se quitan al descargar."
              : "No se quitará nada: los datos ocultos se quedan en el PDF descargado.",
          });
        }}
      />
      <SecurityDialog
        open={dialog === "security"}
        value={state.doc.security}
        onClose={() => setDialog(null)}
        onApply={(security) => {
          setDialog(null);
          dispatch({ type: "setDoc", patch: { security } });
          notify({
            message: !security
              ? "Se quitó la protección: el PDF se descarga sin contraseña."
              : security.userPassword
                ? "Listo: el PDF pedirá la contraseña al abrirlo."
                : "Listo: el PDF se descarga con los límites elegidos.",
          });
        }}
      />
      <OptimizeDialog
        open={dialog === "optimize"}
        value={state.doc.optimize}
        estimate={estimateSize}
        onClose={() => setDialog(null)}
        onApply={(optimize) => {
          setDialog(null);
          dispatch({ type: "setDoc", patch: { optimize } });
          notify({
            message: optimize
              ? `Listo: el PDF se descarga con reducción ${LEVELS[optimize].label.toLowerCase()}.`
              : "El PDF se descarga sin reducir.",
          });
        }}
      />
      {input}
      {imagePicker}
      {dataPicker}
      {comparePicker}
      <ScaleDialog
        open={!!scaleDialog}
        value={(selectedAnn?.kind === "measure" ? selectedAnn.scale : null) ?? toolProps.scale}
        calibrating={scaleDialog?.calibrating ?? null}
        others={state.anns.filter((a) => a.kind === "measure" && a.id !== selectedAnn?.id).length}
        onApply={applyScale}
        onClose={() => setScaleDialog(null)}
      />
      {presenting !== null && (
        <Presentation
          start={presenting}
          build={() =>
            buildForPrint(
              pages.map((_, i) => i),
              true,
            )
          }
          onClose={(at) => {
            setPresenting(null);
            const id = pages[at]?.id;
            if (id) requestAnimationFrame(() => desk.current?.scrollTo(id));
          }}
        />
      )}
      {comparison && (
        <CompareView
          comparison={comparison}
          onClose={() => {
            closeComparison(comparison);
            setComparison(null);
          }}
        />
      )}
      <DataDialog open={dialog === "data"} count={uniqueFields(formModel.all).filter((f) => f.kind !== "signature").length} onClose={() => setDialog(null)} onExport={exportData} />
      {overlays}
    </div>
    </LayersContext.Provider>
    </FormValues.Provider>
  );
}
