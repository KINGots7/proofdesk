import type { Metadata } from "next";
import Nav from "@/components/Nav";
import FoolClient from "./FoolClient";

export const metadata: Metadata = { title: "Try to fool it · ProofDesk demo" };

export default function FoolPage() {
  return (
    <>
      <Nav />
      <main className="wrap">
        <p className="muted" style={{ margin: 0 }}>Demo · step 2</p>
        <h1 style={{ margin: "4px 0 6px" }}>Try to fool it</h1>
        <p className="muted" style={{ marginTop: 0, maxWidth: 760, lineHeight: 1.5 }}>
          Take a proof from the demo campaign, change it the way someone re-using another person&apos;s screenshot might,
          and submit it. You see exactly what a reviewer would see: <strong>Likely copy of #N</strong>, <strong>Needs a look</strong>,
          or not flagged, with the matching areas circled. If your edit gets through, the page says so.
        </p>
        <FoolClient />
      </main>
    </>
  );
}
