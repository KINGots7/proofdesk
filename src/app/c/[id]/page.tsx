"use client";
import { useParams } from "next/navigation";
import Dashboard from "@/components/Dashboard";
import { browserStore } from "@/data/idb";

/** Local campaign (IndexedDB in this browser) and the demo campaign. Cloud campaigns: /cloud/c/<id>. */
export default function LocalCampaignPage() {
  const { id } = useParams<{ id: string }>();
  return <Dashboard id={id} store={browserStore()} mode="local" />;
}
