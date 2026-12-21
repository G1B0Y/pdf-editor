import { useEffect, useId, useState } from "react";
import { Dialog } from "../components/Overlays";
import { PasswordPair } from "./SecurityDialog";

export type SignChoice =
  | { mode: "session" }
  | { mode: "file"; file: File; password: string }
  | { mode: "new"; name: string; email: string; org: string; password: string };

export type SignForm = SignChoice & { reason: string; location: string; visible: boolean };

/**
 * Signs the document with a certificate: one from a .p12 / .pfx file, one made here, or the one
 * already used in this session. The signed PDF downloads at once: any later change would break it.
 */
export function SignDialog({
  open,
  sessionName,
  pageLabel,
  onClose,
  onSign,
}: {
  open: boolean;
  /** Whose certificate is open in this session, if any. */
  sessionName: string | null;
  /** The page the visible signature goes on, as the reader counts it. */
  pageLabel: string;
  onClose: () => void;
  /** Signs and downloads; resolves to an error to show, or null once done. */
  onSign: (f: SignForm) => Promise<string | null>;
}) {
  const [mode, setMode] = useState<SignChoice["mode"]>("file");
  const [file, setFile] = useState<File | null>(null);
  const [filePw, setFilePw] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [org, setOrg] = useState("");
  const [pw, setPw] = useState("");
  const [pwAgain, setPwAgain] = useState("");
  const [reason, setReason] = useState("");
  const [location, setLocation] = useState("");
  const [visible, setVisible] = useState(true);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const ids = { file: useId(), name: useId(), fail: useId() };

  useEffect(() => {
    if (!open) return;
    setMode(sessionName ? "session" : "file");
    setTried(false);
    setFailure(null);
    setBusy(false);
    setFilePw("");
  }, [open, sessionName]);

  const errors = {
    file: mode === "file" && !file ? "Elige el archivo del certificado." : null,
    name: mode === "new" && !name.trim() ? "Escribe tu nombre: es lo que dirá la firma." : null,
    pw:
      mode !== "new"
        ? null
        : pw.length < 4
          ? "Escribe una contraseña de al menos 4 caracteres para guardar el certificado."
          : pw !== pwAgain
            ? "Las dos contraseñas no coinciden."
            : null,
  };
  const valid = !errors.file && !errors.name && !errors.pw;

  const submit = async () => {
    setTried(true);
    setFailure(null);
    if (!valid || busy) return;
    const choice: SignChoice =
      mode === "session"
        ? { mode }
        : mode === "file"
          ? { mode, file: file!, password: filePw }
          : { mode, name: name.trim(), email: email.trim(), org: org.trim(), password: pw };
    setBusy(true);
    const err = await onSign({ ...choice, reason: reason.trim(), location: location.trim(), visible });
    setBusy(false);
    if (err) setFailure(err);
  };

  return (
    <Dialog
      open={open}
      title="Firmar digitalmente"
      onClose={busy ? () => {} : onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" form="sign-form" className="btn btn-primary" disabled={busy}>
            {busy ? "Firmando…" : "Firmar y descargar"}
          </button>
        </>
      }
    >
      <form
        id="sign-form"
        className="f-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="f-hint">
          La firma prueba quién firmó y que el PDF no cambió después. Se descarga firmado al momento: si luego lo editas, haz una firma
          nueva.
        </p>

        <fieldset className="f-choice f-choice-rows">
          <legend className="f-label">Certificado</legend>
          {sessionName && (
            <label className="f-check">
              <input type="radio" name="sign-mode" checked={mode === "session"} onChange={() => setMode("session")} />
              El de {sessionName}, que ya usaste
            </label>
          )}
          <label className="f-check">
            <input type="radio" name="sign-mode" checked={mode === "file"} onChange={() => setMode("file")} />
            Uno que tengo (archivo .p12 o .pfx)
          </label>
          <label className="f-check">
            <input type="radio" name="sign-mode" checked={mode === "new"} onChange={() => setMode("new")} />
            Crear uno nuevo
          </label>
        </fieldset>

        {mode === "file" && (
          <div className="f-stack sec-limits">
            <label className="f-field">
              <span className="f-label">Archivo del certificado</span>
              <input
                className="f-file"
                type="file"
                accept=".p12,.pfx,application/x-pkcs12"
                aria-invalid={tried && !!errors.file}
                aria-describedby={tried && errors.file ? ids.file : undefined}
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setFailure(null);
                }}
              />
            </label>
            {tried && errors.file && (
              <p className="f-error" id={ids.file} role="alert">
                {errors.file}
              </p>
            )}
            <label className="f-field">
              <span className="f-label">Contraseña del certificado</span>
              <input
                className="f-input"
                type="password"
                autoComplete="off"
                value={filePw}
                onChange={(e) => {
                  setFilePw(e.target.value);
                  setFailure(null);
                }}
              />
            </label>
          </div>
        )}

        {mode === "new" && (
          <div className="f-stack sec-limits">
            <label className="f-field">
              <span className="f-label">Tu nombre</span>
              <input
                className="f-input"
                autoComplete="name"
                value={name}
                aria-invalid={tried && !!errors.name}
                aria-describedby={tried && errors.name ? ids.name : undefined}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {tried && errors.name && (
              <p className="f-error" id={ids.name} role="alert">
                {errors.name}
              </p>
            )}
            <div className="f-grid2">
              <label className="f-field">
                <span className="f-label">Correo (opcional)</span>
                <input className="f-input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              <label className="f-field">
                <span className="f-label">Organización (opcional)</span>
                <input className="f-input" autoComplete="organization" value={org} onChange={(e) => setOrg(e.target.value)} />
              </label>
            </div>
            <PasswordPair
              label="Contraseña para guardar el certificado"
              value={pw}
              again={pwAgain}
              onValue={setPw}
              onAgain={setPwAgain}
              error={tried ? errors.pw : null}
            />
            <p className="f-hint">
              Al terminar podrás guardar el certificado (.p12) para volver a firmar con él. Lo hiciste tú, no una autoridad: quien reciba el PDF
              verá que no cambió, y tendrá que confiar en que eres tú.
            </p>
          </div>
        )}

        <div className="f-grid2">
          <label className="f-field">
            <span className="f-label">Motivo (opcional)</span>
            <input className="f-input" value={reason} placeholder="Apruebo este documento" onChange={(e) => setReason(e.target.value)} />
          </label>
          <label className="f-field">
            <span className="f-label">Lugar (opcional)</span>
            <input className="f-input" value={location} onChange={(e) => setLocation(e.target.value)} />
          </label>
        </div>

        <label className="f-check">
          <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />
          Mostrar la firma en la página {pageLabel}, abajo a la derecha
        </label>

        {failure && (
          <p className="f-error" id={ids.fail} role="alert">
            {failure}
          </p>
        )}
      </form>
    </Dialog>
  );
}
