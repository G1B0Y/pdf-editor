import { useEffect, useId, useState } from "react";
import { Dialog } from "../components/Overlays";
import { calibrate, formatNumber, PAPER_UNITS, REAL_UNITS, scaleLabel, toReal, UNIT_NAMES, type PaperUnit, type RealUnit, type Scale } from "./shapes";

/** A number typed the way people write it here: "2,5" or "2.5". */
const parse = (s: string) => {
  const n = Number(s.trim().replace(/\s/g, "").replace(",", "."));
  return s.trim() && Number.isFinite(n) && n > 0 ? n : null;
};

const PAPER_NAMES: Record<PaperUnit, string> = { mm: "mm", cm: "cm", in: "pulg" };

/**
 * The scale of the drawing, for measuring it: what a length on the paper stands for ("1 cm = 2 m"),
 * or, from a distance already drawn, how long that line really is.
 */
export function ScaleDialog({
  open,
  value,
  /** Set to calibrate from a distance: its length on the page, in points. */
  calibrating,
  others,
  onApply,
  onClose,
}: {
  open: boolean;
  value: Scale;
  calibrating: number | null;
  /** How many other measurements the document has, which could take the same scale. */
  others: number;
  onApply: (scale: Scale, everywhere: boolean) => void;
  onClose: () => void;
}) {
  const [paper, setPaper] = useState("1");
  const [paperUnit, setPaperUnit] = useState<PaperUnit>("cm");
  const [real, setReal] = useState("1");
  const [realUnit, setRealUnit] = useState<RealUnit>("m");
  const [everywhere, setEverywhere] = useState(true);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTried(false);
    setEverywhere(true);
    if (calibrating != null) {
      // What the line measures now, as a starting point.
      setReal(formatNumber(toReal(calibrating, value), 2));
      setRealUnit(value.realUnit);
    } else {
      setPaper(formatNumber(value.paper, 3));
      setPaperUnit(value.paperUnit);
      setReal(formatNumber(value.real, 3));
      setRealUnit(value.realUnit);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const p = parse(paper);
  const r = parse(real);
  const next: Scale | null = calibrating != null ? (r ? calibrate(calibrating, r, realUnit) : null) : p && r ? { paper: p, paperUnit, real: r, realUnit } : null;
  const apply = () => {
    setTried(true);
    if (next) onApply(next, everywhere && others > 0);
  };
  const onPaper = calibrating != null ? formatNumber(toReal(calibrating, { paper: 1, paperUnit: "cm", real: 1, realUnit: "cm" }), 2) : "";

  return (
    <Dialog
      open={open}
      title={calibrating != null ? "Calibrar con esta medida" : "Escala de las medidas"}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" onClick={apply}>
            Usar esta escala
          </button>
        </>
      }
    >
      <form
        className="f-stack"
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        {calibrating != null ? (
          <>
            <p className="f-hint">
              En el papel, esta línea mide {onPaper} cm. Escribe cuánto mide en realidad (una pared, una calle, una cota del plano) y las
              medidas se calculan con esa escala.
            </p>
            <div className="f-grid2">
              <label className="f-field">
                <span className="f-label">Mide en realidad</span>
                <input className="f-input" inputMode="decimal" autoFocus value={real} onChange={(e) => setReal(e.target.value)} aria-invalid={tried && !r} />
              </label>
              <UnitField label="Unidad" value={realUnit} units={REAL_UNITS} names={UNIT_NAMES} onChange={setRealUnit} />
            </div>
          </>
        ) : (
          <>
            <p className="f-hint">Lo que mide en la realidad una longitud del papel, como dice el plano: por ejemplo, 1 cm = 2 m para una escala 1:200.</p>
            <div className="f-grid2">
              <label className="f-field">
                <span className="f-label">En el papel</span>
                <input className="f-input" inputMode="decimal" autoFocus value={paper} onChange={(e) => setPaper(e.target.value)} aria-invalid={tried && !p} />
              </label>
              <UnitField label="Unidad del papel" value={paperUnit} units={PAPER_UNITS} names={PAPER_NAMES} onChange={setPaperUnit} />
            </div>
            <div className="f-grid2">
              <label className="f-field">
                <span className="f-label">Equivale a</span>
                <input className="f-input" inputMode="decimal" value={real} onChange={(e) => setReal(e.target.value)} aria-invalid={tried && !r} />
              </label>
              <UnitField label="Unidad real" value={realUnit} units={REAL_UNITS} names={UNIT_NAMES} onChange={setRealUnit} />
            </div>
          </>
        )}
        {tried && !next && (
          <p className="f-error" role="alert">
            Escribe un número mayor que cero, como 2 o 2,5.
          </p>
        )}
        {next && <p className="f-hint">Escala: {scaleLabel(next)}</p>}
        {others > 0 && (
          <label className="f-check">
            <input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} />
            {others === 1 ? "Usarla también en la otra medida del documento" : `Usarla también en las otras ${others} medidas del documento`}
          </label>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function UnitField<U extends string>({ label, value, units, names, onChange }: { label: string; value: U; units: U[]; names: Record<U, string>; onChange: (u: U) => void }) {
  const id = useId();
  return (
    <div className="f-field">
      <label className="f-label" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="f-input" value={value} onChange={(e) => onChange(e.target.value as U)}>
        {units.map((u) => (
          <option key={u} value={u}>
            {names[u]}
          </option>
        ))}
      </select>
    </div>
  );
}
