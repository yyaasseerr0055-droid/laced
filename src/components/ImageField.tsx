"use client";

import { useEffect, useRef, useState } from "react";
import { compressImage } from "@/lib/imageClient";
import { IconCamera, IconX } from "./Icons";

/**
 * A photo picker for a form. The (compressed) file is placed in a hidden file input so a normal
 * form submit sends it. `existingUrl` shows a photo that is already saved.
 */
export default function ImageField({
  name, existingUrl, keepName, labels,
}: {
  name: string; existingUrl?: string | null; keepName?: string; labels: { add: string; change: string; remove: string };
}) {
  const hidden = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(existingUrl ?? null);
  const [kept, setKept] = useState(!!existingUrl);
  const [busy, setBusy] = useState(false);

  useEffect(() => () => { if (preview && preview.startsWith("blob:")) URL.revokeObjectURL(preview); }, [preview]);

  async function onPick(file: File | undefined) {
    if (!file || !hidden.current) return;
    setBusy(true);
    try {
      const small = await compressImage(file);
      const dt = new DataTransfer();
      dt.items.add(small);
      hidden.current.files = dt.files;
      setPreview((old) => { if (old?.startsWith("blob:")) URL.revokeObjectURL(old); return URL.createObjectURL(small); });
      setKept(false);
    } finally { setBusy(false); }
  }

  function clear() {
    if (hidden.current) hidden.current.value = "";
    setPreview(null);
    setKept(false);
  }

  return (
    <div className="flex items-center gap-3">
      <input ref={hidden} type="file" name={name} className="hidden" tabIndex={-1} aria-hidden />
      {keepName && <input type="hidden" name={keepName} value={kept ? "1" : "0"} />}
      {preview ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={preview} alt="" className="thumb" />
      ) : (
        <span className="thumb grid place-items-center text-muted"><IconCamera /></span>
      )}
      <div className="flex flex-wrap gap-2">
        <label className="btn btn-outline btn-sm cursor-pointer">
          {busy ? "…" : preview ? labels.change : labels.add}
          <input type="file" accept="image/*" className="sr-only" onChange={(e) => { onPick(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {preview && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={clear} aria-label={labels.remove}><IconX className="!h-4 !w-4" />{labels.remove}</button>
        )}
      </div>
    </div>
  );
}
