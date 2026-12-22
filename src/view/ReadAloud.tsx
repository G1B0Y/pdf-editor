import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import type { Ocr, PageRef, SourceDoc } from "../store";
import { canvasMeasure, glyphsFromLines, pageGlyphs, rangeRects, type Glyph } from "../annotations/highlightText";
import type { Box } from "../annotations/types";
import { IconButton } from "../components/IconButton";
import { phrases, RATES, sortVoices, type Phrase } from "./readAloud";

export type ReadMark = { pageId: string; rects: Box[] };

const VOICE_KEY = "pliego.voice";
const RATE_KEY = "pliego.rate";

type Props = {
  pages: PageRef[];
  docs: Record<string, SourceDoc>;
  ocr: Ocr;
  /** The page to start at. */
  start: number;
  /** The sentence being read, to show on its page (null once nothing is being read). */
  onMark: (mark: ReadMark | null) => void;
  onDone: (message: string, tone?: "error") => void;
  onClose: () => void;
};

type Read = { glyphs: Glyph[]; phrases: Phrase[] };

/** Speech in the browser, where there is one. */
export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;

/**
 * Reads the document aloud from a page on, sentence by sentence, marking each on its page as it is read
 * and following it from page to page. Pausing and going on start the sentence again, which every browser does the same way.
 */
export function ReadAloud({ pages, docs, ocr, start, onMark, onDone, onClose }: Props) {
  const synth = window.speechSynthesis;
  const [at, setAt] = useState({ page: start, phrase: 0 });
  const [playing, setPlaying] = useState(true);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceUri, setVoiceUri] = useState(() => localStorage.getItem(VOICE_KEY) ?? "");
  const [rate, setRate] = useState(() => {
    const r = Number(localStorage.getItem(RATE_KEY));
    return (RATES as readonly number[]).includes(r) ? r : 1;
  });
  const [read, setRead] = useState<Read | null>(null);
  const cache = useRef(new Map<number, Promise<Read>>());
  /** Kept so the browser does not drop it (and its end) before it is spoken. */
  const speaking = useRef<SpeechSynthesisUtterance | null>(null);
  const lang = document.documentElement.lang || navigator.language || "es";
  const readAny = useRef(false);

  useEffect(() => {
    const load = () => setVoices(sortVoices(synth.getVoices(), navigator.language || lang));
    load();
    synth.addEventListener?.("voiceschanged", load);
    return () => {
      synth.removeEventListener?.("voiceschanged", load);
      speaking.current = null;
      synth.cancel();
    };
  }, [synth, lang]);

  const pageRead = useCallback(
    (i: number) => {
      let p = cache.current.get(i);
      if (!p) {
        const ref = pages[i];
        const doc = docs[ref.docId];
        const lines = ocr[`${doc.id}:${ref.index}`];
        p = pageGlyphs(doc.id, doc.proxy, ref.index)
          .catch(() => [] as Glyph[])
          .then((g) => {
            const glyphs = lines?.length ? [...g, ...glyphsFromLines(lines, canvasMeasure)] : g;
            return { glyphs, phrases: phrases(glyphs) };
          });
        cache.current.set(i, p);
      }
      return p;
    },
    [pages, docs, ocr],
  );

  // The page being read; one with nothing to read is passed over.
  useEffect(() => {
    let gone = false;
    void (async () => {
      let i = at.page;
      let r = await pageRead(i);
      while (!r.phrases.length && i < pages.length - 1) {
        if (gone) return;
        r = await pageRead(++i);
      }
      if (gone) return;
      if (!r.phrases.length) {
        onDone(
          readAny.current
            ? "Se terminó de leer el documento."
            : "No hay texto que leer en esta página ni en las siguientes. Si están escaneadas, reconoce su texto primero.",
        );
        onClose();
        return;
      }
      readAny.current = true;
      if (i !== at.page) setAt({ page: i, phrase: 0 });
      else setRead(r);
    })();
    return () => {
      gone = true;
    };
  }, [at.page, pageRead, pages.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const phrase = read?.phrases[at.phrase];

  // Mark what is read, where it is.
  useEffect(() => {
    if (!read || !phrase) return;
    onMark({ pageId: pages[at.page].id, rects: rangeRects(read.glyphs, phrase.from, phrase.to) });
  }, [read, phrase, at.page, pages, onMark]);
  useEffect(() => () => onMark(null), [onMark]);

  const next = () => {
    if (read && at.phrase + 1 < read.phrases.length) setAt({ ...at, phrase: at.phrase + 1 });
    else if (at.page + 1 < pages.length) {
      setRead(null);
      setAt({ page: at.page + 1, phrase: 0 });
    } else {
      onDone("Se terminó de leer el documento.");
      onClose();
    }
  };
  /** For the end of a sentence, which is heard after this render. */
  const nextRef = useRef(next);
  useEffect(() => {
    nextRef.current = next;
  });

  const back = () => {
    if (at.phrase > 0) setAt({ ...at, phrase: at.phrase - 1 });
    else if (at.page > 0) {
      // To the last sentence of the page before.
      const page = at.page - 1;
      void pageRead(page).then((r) => {
        if (!r.phrases.length) return;
        setRead(r);
        setAt({ page, phrase: r.phrases.length - 1 });
      });
    }
  };

  // Speak the sentence; when it ends, on to the next.
  useEffect(() => {
    if (!playing || !phrase) return;
    const u = new SpeechSynthesisUtterance(phrase.text);
    const voice = voices.find((v) => v.voiceURI === voiceUri);
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? lang;
    u.rate = rate;
    let done = false;
    u.onend = () => {
      if (done || speaking.current !== u) return;
      done = true;
      nextRef.current();
    };
    u.onerror = (e) => {
      if (done || speaking.current !== u || e.error === "canceled" || e.error === "interrupted") return;
      done = true;
      setPlaying(false);
      onDone("El navegador no pudo leer en voz alta. Prueba con otra voz.", "error");
    };
    speaking.current = u;
    synth.cancel();
    synth.speak(u);
    return () => {
      done = true;
      if (speaking.current === u) speaking.current = null;
      synth.cancel();
    };
  }, [playing, phrase, voices, voiceUri, rate, lang, synth, onDone]);

  return (
    <div className="readbar" role="region" aria-label="Lectura en voz alta">
      <span className="readbar-where" aria-live="polite">
        {`${playing ? "Leyendo" : "En pausa"}, página ${at.page + 1}`}
      </span>
      <IconButton label="Frase anterior" tipSide="above" onClick={back} disabled={at.page === 0 && at.phrase === 0}>
        <SkipBack size={16} aria-hidden="true" />
      </IconButton>
      <IconButton label={playing ? "Pausar" : "Seguir leyendo"} tipSide="above" onClick={() => setPlaying((p) => !p)} className="readbar-play">
        {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
      </IconButton>
      <IconButton label="Frase siguiente" tipSide="above" onClick={next}>
        <SkipForward size={16} aria-hidden="true" />
      </IconButton>
      <label className="readbar-field">
        <select
          aria-label="Velocidad"
          value={rate}
          onChange={(e) => {
            const r = Number(e.target.value);
            setRate(r);
            localStorage.setItem(RATE_KEY, String(r));
          }}
        >
          {RATES.map((r) => (
            <option key={r} value={r}>
              {String(r).replace(".", ",")}×
            </option>
          ))}
        </select>
      </label>
      {voices.length > 0 && (
        <label className="readbar-field readbar-voice">
          <select
            aria-label="Voz"
            value={voiceUri}
            onChange={(e) => {
              setVoiceUri(e.target.value);
              localStorage.setItem(VOICE_KEY, e.target.value);
            }}
          >
            <option value="">Voz del sistema</option>
            {voices.map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <IconButton label="Dejar de leer" tipSide="above" onClick={onClose}>
        <X size={16} aria-hidden="true" />
      </IconButton>
    </div>
  );
}
