import { ShieldAlert, ShieldCheck, ShieldQuestion, ShieldX } from "lucide-react";
import { Dialog } from "../components/Overlays";
import type { SignatureCheck } from "./signature";

const STATUS = {
  valid: { Icon: ShieldCheck, text: "Válida: el documento no cambió desde que se firmó." },
  later: { Icon: ShieldAlert, text: "Válida para lo que se firmó, pero después se agregaron cambios al archivo." },
  broken: { Icon: ShieldX, text: "No es válida: el documento cambió después de firmarlo, o la firma está dañada." },
  unknown: { Icon: ShieldQuestion, text: "No se pudo comprobar: usa un tipo de firma que Pliego todavía no lee." },
} as const;

const dateText = (d: Date) => d.toLocaleString("es", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** The signatures of the files open, as they were when opened. */
export function SignaturesDialog({
  open,
  list,
  onClose,
  onSign,
}: {
  open: boolean;
  list: Array<SignatureCheck & { file: string }>;
  onClose: () => void;
  onSign: () => void;
}) {
  const files = new Set(list.map((s) => s.file));
  return (
    <Dialog
      open={open}
      title={list.length === 1 ? "Firma del documento" : "Firmas del documento"}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cerrar
          </button>
          <button type="button" className="btn btn-primary" onClick={onSign}>
            Firmar de nuevo
          </button>
        </>
      }
    >
      <ul className="sig-list">
        {list.map((s, i) => {
          const { Icon, text } = STATUS[s.status];
          return (
            <li key={i} className="sig-item" data-status={s.status}>
              <Icon size={20} aria-hidden="true" className="sig-icon" />
              <div className="sig-body">
                <p className="sig-name">
                  {s.name || "Firmante sin nombre"}
                  {s.org && <span className="sig-org"> ({s.org})</span>}
                </p>
                <p className="sig-status">{text}</p>
                <dl className="sig-facts">
                  {s.date && (
                    <>
                      <dt>Fecha</dt>
                      <dd>{dateText(s.date)}</dd>
                    </>
                  )}
                  {s.reason && (
                    <>
                      <dt>Motivo</dt>
                      <dd>{s.reason}</dd>
                    </>
                  )}
                  {s.location && (
                    <>
                      <dt>Lugar</dt>
                      <dd>{s.location}</dd>
                    </>
                  )}
                  {files.size > 1 && (
                    <>
                      <dt>Archivo</dt>
                      <dd>{s.file}</dd>
                    </>
                  )}
                </dl>
                <p className="sig-who">
                  {s.selfSigned
                    ? "El certificado lo hizo el mismo firmante: ninguna autoridad respalda que sea quien dice ser."
                    : `Certificado emitido por ${s.issuer || "una autoridad sin nombre"}. Pliego no comprueba si esa autoridad es de confianza.`}
                  {s.expired && " El certificado no estaba vigente cuando se firmó."}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="f-hint">
        El PDF que descargues de Pliego es un archivo nuevo: estas firmas no van en él, porque ya no le corresponderían. Si hace falta, fírmalo de
        nuevo.
      </p>
    </Dialog>
  );
}
