import { useEffect, useRef, useState } from "react";
import { Download, FileIcon, Paperclip, Trash2 } from "lucide-react";
import { Dialog } from "../components/Overlays";
import { fileSize } from "../lib/format";
import type { Attachment } from "./attachments";

/** The files the document carries: to open, save, take out, and to add more. */
export function AttachmentsDialog({
  open,
  list,
  onPage,
  pageLabel,
  onAdd,
  onRemove,
  onRestore,
  onSave,
  onDescribe,
  onClose,
}: {
  open: boolean;
  /** The document's attachments; null while they are read. */
  list: Attachment[] | null;
  /** Paper clips on pages: they go with their page and are only saved from here. */
  onPage: Array<Attachment & { pageId: string }>;
  pageLabel: (pageId: string) => string;
  onAdd: (files: File[]) => void;
  onRemove: (id: string) => void;
  /** Puts back one taken out, where it was. */
  onRestore: (a: Attachment, at: number) => void;
  onSave: (a: Attachment) => void;
  onDescribe: (id: string, description: string) => void;
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  // The undo is offered here: a notice under the dialog could not be reached until it closed.
  const [removed, setRemoved] = useState<{ a: Attachment; at: number } | null>(null);
  useEffect(() => {
    if (!open) setRemoved(null);
  }, [open]);
  const empty = list !== null && !list.length && !onPage.length;
  return (
    <Dialog
      open={open}
      title="Archivos adjuntos"
      onClose={onClose}
      footer={
        <>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            aria-label="Elegir archivos para adjuntar"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = "";
              if (files.length) onAdd(files);
            }}
          />
          <button type="button" className="btn btn-quiet f-left" onClick={() => input.current?.click()}>
            <Paperclip size={16} aria-hidden="true" />
            Adjuntar archivos…
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Listo
          </button>
        </>
      }
    >
      <div className="f-stack">
        {list === null ? (
          <p className="f-hint" role="status">
            Leyendo los adjuntos…
          </p>
        ) : empty ? (
          <p className="f-hint">Este documento no lleva archivos adjuntos. Adjunta hojas de cálculo, fotos u otros PDF y viajarán dentro de él.</p>
        ) : (
          <>
            <p className="f-hint">Viajan dentro del PDF descargado. Quien lo abra en Acrobat, Chrome o Pliego los puede guardar.</p>
            <ul className="att-list" aria-label="Adjuntos del documento">
              {list.map((a) => (
                <li key={a.id} className="att-item">
                  <FileIcon size={18} aria-hidden="true" className="att-icon" />
                  <div className="att-body">
                    <span className="att-name">{a.name}</span>
                    <span className="att-meta">{fileSize(a.bytes.length)}</span>
                    <input
                      className="f-input att-desc"
                      aria-label={`Descripción de ${a.name}`}
                      placeholder="Descripción (opcional)"
                      defaultValue={a.description}
                      maxLength={200}
                      onBlur={(e) => e.target.value !== a.description && onDescribe(a.id, e.target.value.trim())}
                    />
                  </div>
                  <button type="button" className="pb-toggle" aria-label={`Guardar ${a.name}`} title="Guardar" onClick={() => onSave(a)}>
                    <Download size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="pb-toggle pb-danger"
                    aria-label={`Quitar ${a.name}`}
                    title="Quitar"
                    onClick={() => {
                      setRemoved({ a, at: list.findIndex((x) => x.id === a.id) });
                      onRemove(a.id);
                    }}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </li>
              ))}
              {onPage.map((a) => (
                <li key={a.id} className="att-item">
                  <Paperclip size={18} aria-hidden="true" className="att-icon" />
                  <div className="att-body">
                    <span className="att-name">{a.name}</span>
                    <span className="att-meta">
                      {fileSize(a.bytes.length)}, en la {pageLabel(a.pageId)}
                      {a.description ? `: ${a.description}` : ""}
                    </span>
                  </div>
                  <button type="button" className="pb-toggle" aria-label={`Guardar ${a.name}`} title="Guardar" onClick={() => onSave(a)}>
                    <Download size={16} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {removed && (
          <p className="att-undo" role="status">
            <span>Se quitó «{removed.a.name}».</span>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                onRestore(removed.a, removed.at);
                setRemoved(null);
              }}
            >
              Deshacer
            </button>
          </p>
        )}
      </div>
    </Dialog>
  );
}
