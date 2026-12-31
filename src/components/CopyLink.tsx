"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

/** Copies `text`: the Clipboard API when available (HTTPS), else a hidden textarea + execCommand (older Safari). */
export async function copyText(text: string, doc: Document = document, nav: Navigator | undefined = typeof navigator === "undefined" ? undefined : navigator): Promise<boolean> {
  try {
    if (nav?.clipboard?.writeText) { await nav.clipboard.writeText(text); return true; }
  } catch { /* fall through */ }
  const ta = doc.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "0";
  ta.style.opacity = "0";
  doc.body.appendChild(ta);
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = doc.execCommand("copy"); } catch { ok = false; }
  doc.body.removeChild(ta);
  return ok;
}

export const COPY_LABEL = "Copy link";
export const COPIED_LABEL = "Copied";

/** The submission link on one shortened line (ellipsis, never wraps or overflows), a "Copy link" button and "Open". */
export function CopyLinkRow({ url, href }: { url: string; href: string }) {
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onCopy = async () => {
    const ok = await copyText(url);
    setCopied(ok ? "copied" : "failed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied("idle"), 2000);
  };
  return (
    <div className="copy-link" data-testid="copy-link-row">
      <code className="link-one" title={url} data-testid="submission-link">{url}</code>
      <button type="button" className="btn" data-testid="copy-link" onClick={onCopy} aria-live="polite">
        {copied === "copied" ? `✓ ${COPIED_LABEL}` : copied === "failed" ? "Copy failed: select the link" : COPY_LABEL}
      </button>
      <Link href={href} className="btn">Open</Link>
    </div>
  );
}
