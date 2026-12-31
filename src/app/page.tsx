import Link from "next/link";
import Nav from "@/components/Nav";

export default function Home() {
  return (
    <>
      <Nav />
      <main className="narrow" style={{ maxWidth: 760, paddingTop: 96 }}>
        <h1 style={{ fontSize: 44, lineHeight: 1.15, margin: "0 0 20px", letterSpacing: -0.5 }}>Review campaign proofs. Catch copied screenshots.</h1>
        <p style={{ fontSize: 19, lineHeight: 1.6, color: "#374151", margin: "0 0 36px" }}>
          ProofDesk collects contributors&apos; proof screenshots for your Web3 campaign and flags ones that duplicate an
          earlier submission, showing both side by side with the matching areas circled so you can decide.
        </p>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
          <Link href="/demo" className="btn primary big">Try the demo</Link>
          <Link href="/cloud" className="btn big">Create a campaign</Link>
        </div>
        <p className="muted" style={{ marginTop: 28, fontSize: 14 }}>
          Creating a campaign needs a free reviewer account (email and password); contributors submit through your
          campaign link with no account. Screenshots are stored privately and the duplicate check runs in the reviewer&apos;s
          browser (OpenCV in WebAssembly plus perceptual hashes). The demo needs no sign-up. Works best when each
          contributor submits their own post; when everyone screenshots the same post, expect more manual review.
        </p>
      </main>
    </>
  );
}
