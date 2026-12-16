import { useCallback, useEffect, useState } from "react";

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

let waiting: ServiceWorker | null = null;
let installEvent: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** Registers the service worker (only in the built app) and watches for a newer version. */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  window.addEventListener("load", async () => {
    try {
      const reg = await navigator.serviceWorker.register("./sw.js");
      const track = (sw: ServiceWorker | null) => {
        if (!sw) return;
        const check = () => {
          // A new version is ready when one already controls the page (otherwise this is the first install).
          if (sw.state === "installed" && navigator.serviceWorker.controller) {
            waiting = sw;
            changed();
          }
        };
        sw.addEventListener("statechange", check);
        check();
      };
      track(reg.waiting);
      reg.addEventListener("updatefound", () => track(reg.installing));
      // Long sessions still hear about new versions.
      setInterval(() => reg.update().catch(() => undefined), 60 * 60 * 1000);
    } catch {
      /* Offline use is a bonus; the app works without it. */
    }
  });
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloading || !waiting) return;
    reloading = true;
    location.reload();
  });
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvent = e as InstallPrompt;
    changed();
  });
  window.addEventListener("appinstalled", () => {
    installEvent = null;
    changed();
  });
}

export function usePwa() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  const update = useCallback(() => waiting?.postMessage("skipWaiting"), []);
  const install = useCallback(async () => {
    const e = installEvent;
    if (!e) return;
    await e.prompt();
    await e.userChoice.catch(() => undefined);
    installEvent = null;
    changed();
  }, []);
  return { updateReady: !!waiting, canInstall: !!installEvent, update, install };
}

type LaunchParams = { files: { getFile(): Promise<File> }[] };

/** When Pliego is installed and set to open PDF files, the files it was opened with arrive here. */
export function onLaunchFiles(open: (files: File[]) => void) {
  const lq = (window as unknown as { launchQueue?: { setConsumer(cb: (p: LaunchParams) => void): void } }).launchQueue;
  lq?.setConsumer(async (params) => {
    if (!params.files?.length) return;
    open(await Promise.all(params.files.map((f) => f.getFile())));
  });
}
