import { Dialog } from "../components/Overlays";

/**
 * Downloads the document as PDF/A, the kind of PDF archives and public offices ask for. What
 * Pliego will do is said before, and what stands in the way is said plainly, with where to fix it.
 */
export function PdfaDialog({
  open,
  password,
  attachments,
  saving,
  onSave,
  onRemovePassword,
  onClose,
}: {
  open: boolean;
  /** The download carries a password, which PDF/A does not allow. */
  password: boolean;
  /** Files attached to the document: they make it PDF/A-3. */
  attachments: number;
  saving: boolean;
  onSave: () => void;
  onRemovePassword: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      title="Guardar como PDF/A"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" onClick={onSave} disabled={password || saving}>
            {saving ? "Preparando…" : "Descargar como PDF/A"}
          </button>
        </>
      }
    >
      <div className="f-stack">
        <p className="f-hint">
          PDF/A es el PDF hecho para archivar: se verá igual dentro de muchos años, en cualquier programa. Lo piden archivos, notarías y muchas oficinas públicas.
        </p>
        <ul className="f-list">
          <li>Las fuentes van dentro del archivo, también las estándar (Helvetica, Times, Courier).</li>
          <li>Se añaden un perfil de color y los datos del documento (título, autor) en el formato que piden los archivos.</li>
          <li>Se quitan los scripts y lo que no se puede ver igual en todas partes, como sonidos o vídeos.</li>
          <li>
            {attachments
              ? `Lleva ${attachments === 1 ? "1 archivo adjunto" : `${attachments} archivos adjuntos`}: se guarda como PDF/A-3, la versión que los permite.`
              : "Se guarda como PDF/A-2b, la versión más aceptada."}
          </li>
        </ul>
        {password ? (
          <div className="f-error f-error-row" role="alert">
            <span>Tiene contraseña, y PDF/A no la permite: un archivo para guardar durante años tiene que poder abrirse sin ella.</span>
            <button type="button" className="btn btn-quiet" onClick={onRemovePassword}>
              Quitar la contraseña
            </button>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
