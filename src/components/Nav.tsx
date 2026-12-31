import Link from "next/link";
export default function Nav() {
  return (
    <nav className="nav">
      <Link href="/" className="brand">ProofDesk</Link>
      <span style={{ marginLeft: "auto", display: "flex", gap: 16 }}>
        <Link href="/cloud">Create a campaign</Link>
        <Link href="/cloud">Sign in</Link>
        <Link href="/demo">Try the demo</Link>
      </span>
    </nav>
  );
}
