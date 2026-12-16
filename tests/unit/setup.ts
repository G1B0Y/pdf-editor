import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

/** The app fetches its bundled fonts from /fonts/…; in Node they are read from public/. */
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const m = /(?:^|\/)fonts\/([\w.-]+)$/.exec(url);
  if (m && !/^https?:/.test(url)) {
    const bytes = await readFile(fileURLToPath(new URL(`../../public/fonts/${m[1]}`, import.meta.url)));
    return new Response(bytes);
  }
  return realFetch(input, init);
}) as typeof fetch;
