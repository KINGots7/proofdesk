"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Nav from "@/components/Nav";
import { browserStore } from "@/data/idb";
import { ensureDemo } from "@/lib/check";

export default function Demo() {
  const router = useRouter();
  const [error, setError] = useState("");
  useEffect(() => {
    ensureDemo(browserStore()).then(() => router.replace("/c/demo"), (e) => setError(String(e)));
  }, [router]);
  return (
    <>
      <Nav />
      <main className="narrow"><p className={error ? "error" : "muted"}>{error || "Loading the demo campaign…"}</p></main>
    </>
  );
}
