import { Suspense } from "react";
import type { Metadata } from "next";
import { Projects } from "../../components/projects/Projects.tsx";

export const metadata: Metadata = { title: "Mis proyectos" };

export default function Page() {
  return <Suspense fallback={null}><Projects /></Suspense>;
}
