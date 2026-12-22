import { useEffect, useState } from "react";
import { Dialog } from "../components/Overlays";
import type { LinkAnn } from "../annotations/types";
import { normalizeUrl } from "./links";

type Kind = "web" | "email" | "page";

/** Says where a link leads: a web page, an e-mail address or a page of this document. */
export function LinkDialog({
  draft,
  pages,
  pageNumber,
  pageIdAt,
  onSave,
  onClose,
}: {
  draft: { ann: LinkAnn; isNew: boolean } | null;
  /** How many pages the document has. */
  pages: number;
  /** The number (from 1) of a page of the document, by its id. */
  pageNumber: (id: string) => number | null;
  pageIdAt: (n: number) => string | null;
  onSave: (ann: LinkAnn) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<Kind>("web");
  const [web, setWeb] = useState("");
  const [email, setEmail] = useState("");
  const [page, setPage] = useState("1");
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!draft) return;
    const a = draft.ann;
    setTried(false);
    const n = a.page ? pageNumber(a.page) : null;
    if (a.url?.startsWith("mailto:")) {
      setKind("email");
      setEmail(a.url.slice(7));
    } else if (n) {
      setKind("page");
      setPage(String(n));
    } else setKind("web");
    setWeb(a.url && !a.url.startsWith("mailto:") ? a.url : "");
    if (!a.url?.startsWith("mailto:")) setEmail("");
    if (!n) setPage("1");
  }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps

  const n = Number(page);
  const error =
    kind === "web"
      ? !web.trim()
        ? "Escribe la dirección de la página web."
        : !normalizeUrl(web) || normalizeUrl(web)!.startsWith("mailto:")
          ? "Esa dirección no es válida. Escríbela como en el navegador, por ejemplo www.ejemplo.pe."
          : null
      : kind === "email"
        ? !email.trim()
          ? "Escribe el correo."
          : !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())
            ? "Ese correo no es válido. Revisa que tenga @ y un dominio, como nombre@ejemplo.pe."
            : null
        : !Number.isInteger(n) || n < 1 || n > pages
          ? `Elige una página del 1 al ${pages}.`
          : null;

  function save() {
    setTried(true);
    if (error || !draft) return;
    const { url: _u, page: _p, ...rest } = draft.ann;
    const ann: LinkAnn =
      kind === "page" ? { ...rest, page: pageIdAt(n)! } : { ...rest, url: kind === "email" ? `mailto:${email.trim()}` : normalizeUrl(web)! };
    onSave(ann);
  }

  return (
    <Dialog
      open={!!draft}
      title={draft?.isNew ? "Nuevo enlace" : "Editar enlace"}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            Guardar enlace
          </button>
        </>
      }
    >
      <form
        className="f-stack"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <fieldset className="f-choice">
          <legend className="f-label">Lleva a</legend>
          <label>
            <input type="radio" name="link-kind" checked={kind === "web"} onChange={() => setKind("web")} /> Una página web
          </label>
          <label>
            <input type="radio" name="link-kind" checked={kind === "page"} onChange={() => setKind("page")} /> Una página de este documento
          </label>
          <label>
            <input type="radio" name="link-kind" checked={kind === "email"} onChange={() => setKind("email")} /> Un correo
          </label>
        </fieldset>
        {kind === "web" && (
          <label className="f-field">
            <span className="f-label">Dirección web</span>
            <input className="f-input" type="url" inputMode="url" autoFocus value={web} placeholder="www.ejemplo.pe" onChange={(e) => setWeb(e.target.value)} />
          </label>
        )}
        {kind === "email" && (
          <label className="f-field">
            <span className="f-label">Correo</span>
            <input className="f-input" type="email" autoFocus value={email} placeholder="nombre@ejemplo.pe" onChange={(e) => setEmail(e.target.value)} />
          </label>
        )}
        {kind === "page" && (
          <label className="f-field">
            <span className="f-label">Página (de 1 a {pages})</span>
            <input className="f-input" type="number" min={1} max={pages} autoFocus value={page} onChange={(e) => setPage(e.target.value)} />
          </label>
        )}
        {tried && error && (
          <p className="f-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
