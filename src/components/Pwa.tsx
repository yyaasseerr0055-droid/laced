"use client";

import { useEffect, useState } from "react";
import { BrandMark } from "./Brand";
import { IconShare, IconX } from "./Icons";

/** Registers the service worker (static files only; it never stores orders or personal data). */
export function PwaRegister() {
  useEffect(() => {
    if ("serviceWorker" in navigator && window.location.protocol === "https:") {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    }
  }, []);
  return null;
}

/** Brief branded splash, only when launched from the home screen. */
export function Splash() {
  const [state, setState] = useState<"off" | "on" | "hide">("off");
  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true;
    let seen = false;
    try { seen = sessionStorage.getItem("splash") === "1"; sessionStorage.setItem("splash", "1"); } catch { /* ignore */ }
    if (!standalone || seen) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState("on");
    const a = setTimeout(() => setState("hide"), 700);
    const b = setTimeout(() => setState("off"), 1200);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, []);
  if (state === "off") return null;
  return (
    <div className="splash" data-hide={state === "hide"} aria-hidden>
      <div className="flex flex-col items-center gap-4">
        <BrandMark size={84} />
        <p className="text-xl font-bold tracking-tight">Delivery OS</p>
      </div>
    </div>
  );
}

type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

export function InstallPrompt({ labels }: { labels: { title: string; install: string; iosTitle: string; iosStep1: string; iosStep2: string; dismiss: string } }) {
  const [deferred, setDeferred] = useState<BIPEvent | null>(null);
  const [ios, setIos] = useState(false);
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true;
    let dismissed = false;
    try { dismissed = localStorage.getItem("install-dismissed") === "1"; } catch { /* ignore */ }
    if (standalone || dismissed) return;
    const ua = navigator.userAgent;
    const isIos = /iPad|iPhone|iPod/.test(ua) || (ua.includes("Mac") && "ontouchend" in document);
    const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isIos && isSafari) { setIos(true); setHidden(false); }
    const onPrompt = (e: Event) => { e.preventDefault(); setDeferred(e as BIPEvent); setHidden(false); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  if (hidden) return null;
  const close = () => { setHidden(true); try { localStorage.setItem("install-dismissed", "1"); } catch { /* ignore */ } };

  return (
    <div className="card card-pad relative flex items-start gap-3">
      <BrandMark size={44} />
      <div className="min-w-0 flex-1">
        <p className="font-bold">{ios ? labels.iosTitle : labels.title}</p>
        {ios ? (
          <ol className="mt-1 space-y-1 text-sm text-muted">
            <li className="flex items-center gap-2"><IconShare className="!h-4 !w-4 shrink-0" />{labels.iosStep1}</li>
            <li>{labels.iosStep2}</li>
          </ol>
        ) : (
          <button className="btn btn-accent btn-sm mt-2" onClick={async () => { await deferred?.prompt(); close(); }}>{labels.install}</button>
        )}
      </div>
      <button className="icon-btn !h-8 !w-8" onClick={close} aria-label={labels.dismiss}><IconX className="!h-4 !w-4" /></button>
    </div>
  );
}
