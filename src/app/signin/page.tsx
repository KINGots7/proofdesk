"use client";
/** Phase 2: reviewer sign-in / sign-up (email and password, Amplify Gen 3 backend). */
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Nav from "@/components/Nav";
import { backend, cloudEnabled, currentUser, errorText } from "@/lib/backend";

export default function SignIn() {
  const router = useRouter();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [f, setF] = useState({ email: "", password: "", name: "" });
  const [state, setState] = useState<"checking" | "form" | "busy">("checking");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!cloudEnabled()) { setState("form"); return; }
    currentUser().then((u) => (u ? router.replace("/cloud") : setState("form"))).catch(() => setState("form"));
  }, [router]);
  if (!cloudEnabled()) return <><Nav /><main className="narrow">Sign-in is not available in this build (no backend).</main></>;
  return (
    <>
      <Nav />
      <main className="narrow">
        <h1 style={{ marginTop: 0 }}>{mode === "in" ? "Reviewer sign-in" : "Create a reviewer account"}</h1>
        <p className="muted" style={{ marginTop: 0 }}>Cloud campaigns: contributors upload to your campaign link, and only you can see the campaign, its proofs and the duplicate check.</p>
        {state === "checking" ? <p className="muted">Checking sign-in…</p> : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setState("busy");
              setError("");
              const a = backend().auth;
              const r = mode === "in" ? await a.signIn.email({ email: f.email, password: f.password }) : await a.signUp.email({ email: f.email, password: f.password, name: f.name || f.email.split("@")[0]! });
              if (r.error) { setError(errorText(r.error)); setState("form"); return; }
              if (mode === "up" && !r.data?.session) { setError("Check your email to confirm the account, then sign in."); setMode("in"); setState("form"); return; }
              router.push("/cloud");
            }}
          >
            {mode === "up" && <label className="field">Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" /></label>}
            <label className="field">Email<input required type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" /></label>
            <label className="field">Password<input required type="password" minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete={mode === "in" ? "current-password" : "new-password"} /></label>
            {error && <p className="error" data-testid="signin-error">{error}</p>}
            <button className="btn primary" disabled={state === "busy"}>{state === "busy" ? "…" : mode === "in" ? "Sign in" : "Create account"}</button>
            <p style={{ fontSize: 14, marginTop: 16 }}>
              {mode === "in" ? "No account yet? " : "Already have an account? "}
              <button type="button" className="btn" style={{ padding: "2px 10px" }} onClick={() => { setMode(mode === "in" ? "up" : "in"); setError(""); }}>{mode === "in" ? "Create one" : "Sign in"}</button>
            </p>
          </form>
        )}
      </main>
    </>
  );
}
