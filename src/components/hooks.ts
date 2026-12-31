"use client";
import { useEffect, useState } from "react";
import { browserStore } from "@/data/idb";
import type { Submission } from "@/data/types";
import type { Store } from "@/data/store";

/** Image URL for a submission: static src (demo) or an object URL for the blob in the store (IndexedDB by default, or the cloud store). */
export function useImageUrl(s: Submission | undefined, store?: Store): string {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!s) return;
    if (s.imageSrc) { setUrl(s.imageSrc); return; }
    let u = "";
    (store ?? browserStore()).getImage(s.id).then((b) => { if (b) { u = URL.createObjectURL(b); setUrl(u); } }).catch(() => setUrl(""));
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [s?.id, s?.imageSrc, s?.submittedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  return url;
}

export const STATUS_LABEL: Record<Submission["status"], string> = {
  pending: "Pending", flagged: "Flagged", approved: "Approved", rejected: "Rejected", "redo-requested": "Redo requested",
};
