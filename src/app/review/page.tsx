import type { Metadata } from "next";
import ReviewClient from "./ReviewClient";

export const metadata: Metadata = { title: "Review · ProofDesk" };

export default function ReviewPage() {
  return <ReviewClient />;
}
