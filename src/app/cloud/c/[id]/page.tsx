"use client";
/** Phase 2: review queue of a cloud campaign (only its owner can load it: row level security). */
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import Dashboard from "@/components/Dashboard";
import Nav from "@/components/Nav";
import { CloudStore } from "@/data/cloud-store";
import { cloudEnabled, currentUser } from "@/lib/backend";

export default function CloudCampaignPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const store = useMemo(() => new CloudStore(), []);
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (!cloudEnabled()) return;
    currentUser().then((u) => (u ? setOk(true) : router.replace("/signin")));
  }, [router]);
  if (!ok) return <><Nav /><main className="narrow muted">Checking sign-in…</main></>;
  return <Dashboard id={id} store={store} mode="cloud" />;
}
