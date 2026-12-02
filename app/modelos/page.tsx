import { Suspense } from "react";
import type { Metadata } from "next";
import { Models } from "../../components/models/Models.tsx";

export const metadata: Metadata = { title: "Modelos de IA" };

export default function Page() {
  return <Suspense fallback={null}><Models /></Suspense>;
}
