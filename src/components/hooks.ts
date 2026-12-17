"use client";
import { useEffect, useState } from "react";
import { browserStore } from "@/data/idb";
import type { Submission } from "@/data/types";

/** Image URL for a submission: static src (demo) or an object URL for the blob in IndexedDB. */
export function useImageUrl(s: Submission | undefined): string {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!s) return;
    if (s.imageSrc) { setUrl(s.imageSrc); return; }
    let u = "";
    browserStore().getImage(s.id).then((b) => { if (b) { u = URL.createObjectURL(b); setUrl(u); } });
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [s?.id, s?.imageSrc, s?.submittedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  return url;
}

export const STATUS_LABEL: Record<Submission["status"], string> = {
  pending: "Pending", flagged: "Flagged", approved: "Approved", rejected: "Rejected", "redo-requested": "Redo requested",
};
