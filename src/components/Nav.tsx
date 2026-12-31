import Link from "next/link";
export default function Nav() {
  return (
    <nav className="nav">
      <Link href="/" className="brand">ProofDesk</Link>
      <span style={{ marginLeft: "auto", display: "flex", gap: 16 }}>
        <Link href="/new">Create a campaign</Link>
        {process.env.AMPLIFY_BACKEND_URL ? <Link href="/cloud">Reviewer sign-in</Link> : null}
        <Link href="/demo">Try the demo</Link>
      </span>
    </nav>
  );
}
