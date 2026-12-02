import { Suspense } from "react";
import type { Metadata } from "next";
import { Library } from "../../components/library/Library.tsx";

export const metadata: Metadata = { title: "Mis generaciones" };

export default function Page() {
  return <Suspense fallback={null}><Library /></Suspense>;
}
