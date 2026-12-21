import { useEffect, useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Dialog } from "../components/Overlays";
import { ALL_PERMISSIONS, type Permissions, type Security } from "../pages/types";

/** A password typed twice, hidden unless asked. */
export function PasswordPair({
  label,
  value,
  again,
  onValue,
  onAgain,
  error,
  autoFocus,
}: {
  label: string;
  value: string;
  again: string;
  onValue: (v: string) => void;
  onAgain: (v: string) => void;
  error: string | null;
  autoFocus?: boolean;
}) {
  const [shown, setShown] = useState(false);
  const errId = useId();
  const type = shown ? "text" : "password";
  return (
    <div className="f-grid2 pw-pair">
      <label className="f-field">
        <span className="f-label">{label}</span>
        <span className="f-number">
          <input
            className="f-input"
            type={type}
            autoComplete="new-password"
            value={value}
            autoFocus={autoFocus}
            onChange={(e) => onValue(e.target.value)}
            aria-invalid={!!error}
            aria-describedby={error ? errId : undefined}
          />
          <button
            type="button"
            className="icon-btn pw-eye"
            aria-label={shown ? "Ocultar las contraseñas" : "Mostrar las contraseñas"}
            aria-pressed={shown}
            onClick={() => setShown((s) => !s)}
          >
            {shown ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
          </button>
        </span>
      </label>
      <label className="f-field">
        <span className="f-label">Repítela</span>
        <input
          className="f-input"
          type={type}
          autoComplete="new-password"
          value={again}
          onChange={(e) => onAgain(e.target.value)}
          aria-invalid={!!error}
          aria-describedby={error ? errId : undefined}
        />
      </label>
      {error && (
        <p className="f-error pw-error" id={errId} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

const PERMISSION_LABELS: [keyof Omit<Permissions, "print">, string][] = [
  ["copy", "Copiar texto e imágenes"],
  ["edit", "Cambiar el contenido"],
  ["annotate", "Comentar y anotar"],
  ["fillForms", "Rellenar formularios"],
  ["assemble", "Insertar, borrar y girar páginas"],
];

/** Checks the choices; gives the protection to apply or what is wrong with each part. */
export function checkSecurity(d: {
  open: boolean;
  user: string;
  userAgain: string;
  limit: boolean;
  owner: string;
  ownerAgain: string;
  permissions: Permissions;
}): { security: Security | null; userError: string | null; ownerError: string | null } {
  let userError: string | null = null;
  let ownerError: string | null = null;
  if (d.open) {
    if (!d.user) userError = "Escribe la contraseña para abrir el PDF.";
    else if (d.user !== d.userAgain) userError = "Las dos contraseñas para abrir no coinciden.";
  }
  if (d.limit) {
    if (!d.owner) ownerError = "Escribe la contraseña que permite quitar los límites.";
    else if (d.owner !== d.ownerAgain) ownerError = "Las dos contraseñas de los límites no coinciden.";
    else if (d.open && d.owner === d.user) ownerError = "Usa una contraseña distinta de la de abrir: con esa, cualquiera que abra el PDF podría quitar los límites.";
  }
  if (userError || ownerError || (!d.open && !d.limit)) return { security: null, userError, ownerError };
  return {
    security: {
      userPassword: d.open ? d.user : "",
      ownerPassword: d.limit ? d.owner : "",
      permissions: d.limit ? d.permissions : null,
    },
    userError,
    ownerError,
  };
}

export function SecurityDialog({
  open,
  value,
  onApply,
  onClose,
}: {
  open: boolean;
  value: Security | null;
  onApply: (s: Security | null) => void;
  onClose: () => void;
}) {
  const [askOpen, setAskOpen] = useState(true);
  const [user, setUser] = useState("");
  const [userAgain, setUserAgain] = useState("");
  const [limit, setLimit] = useState(false);
  const [owner, setOwner] = useState("");
  const [ownerAgain, setOwnerAgain] = useState("");
  const [perms, setPerms] = useState<Permissions>({ ...ALL_PERMISSIONS, edit: false, assemble: false, copy: false });
  /** Errors show once the person tried to apply, and then follow what they type. */
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAskOpen(value ? !!value.userPassword : true);
    setUser(value?.userPassword ?? "");
    setUserAgain(value?.userPassword ?? "");
    setLimit(!!value?.permissions);
    setOwner(value?.ownerPassword ?? "");
    setOwnerAgain(value?.ownerPassword ?? "");
    setPerms(value?.permissions ?? { ...ALL_PERMISSIONS, edit: false, assemble: false, copy: false });
    setTried(false);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const result = checkSecurity({ open: askOpen, user, userAgain, limit, owner, ownerAgain, permissions: perms });
  const nothing = !askOpen && !limit;

  const apply = () => {
    setTried(true);
    if (result.security) onApply(result.security);
  };

  return (
    <Dialog
      open={open}
      title="Proteger con contraseña"
      onClose={onClose}
      footer={
        <>
          {value && (
            <button type="button" className="btn btn-quiet f-left" onClick={() => onApply(null)}>
              Quitar la protección
            </button>
          )}
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" form="security-form" className="btn btn-primary" disabled={nothing}>
            Proteger el PDF
          </button>
        </>
      }
    >
      <form
        id="security-form"
        className="f-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <p className="f-hint">
          Se aplica al descargar, con cifrado AES de 256 bits. Si se olvida la contraseña de abrir, el PDF no se puede abrir de ninguna forma:
          guárdala en un lugar seguro.
        </p>

        <label className="f-check">
          <input type="checkbox" checked={askOpen} onChange={(e) => setAskOpen(e.target.checked)} />
          Pedir una contraseña para abrir el PDF
        </label>
        {askOpen && (
          <PasswordPair
            label="Contraseña para abrir"
            value={user}
            again={userAgain}
            onValue={setUser}
            onAgain={setUserAgain}
            error={tried ? result.userError : null}
            autoFocus
          />
        )}

        <label className="f-check">
          <input type="checkbox" checked={limit} onChange={(e) => setLimit(e.target.checked)} />
          Limitar lo que se puede hacer con el PDF
        </label>
        {limit && (
          <div className="f-stack sec-limits">
            <fieldset className="f-choice">
              <legend className="f-label">Imprimir</legend>
              {(
                [
                  ["high", "Sí"],
                  ["low", "Solo en baja calidad"],
                  ["none", "No"],
                ] as const
              ).map(([v, label]) => (
                <label key={v}>
                  <input type="radio" name="sec-print" checked={perms.print === v} onChange={() => setPerms({ ...perms, print: v })} /> {label}
                </label>
              ))}
            </fieldset>
            <fieldset className="f-choice f-choice-rows">
              <legend className="f-label">Se permite</legend>
              {PERMISSION_LABELS.map(([k, label]) => (
                <label key={k} className="f-check">
                  <input type="checkbox" checked={perms[k]} onChange={(e) => setPerms({ ...perms, [k]: e.target.checked })} />
                  {label}
                </label>
              ))}
            </fieldset>
            <PasswordPair
              label="Contraseña para quitar los límites"
              value={owner}
              again={ownerAgain}
              onValue={setOwner}
              onAgain={setOwnerAgain}
              error={tried ? result.ownerError : null}
            />
            <p className="f-hint">Adobe Acrobat y la mayoría de los lectores respetan estos límites, pero algunos programas los ignoran.</p>
          </div>
        )}
      </form>
    </Dialog>
  );
}
