import { Suspense } from "react";
import type { Metadata } from "next";
import { Workspace } from "../../components/workspace/Workspace.tsx";

export const metadata: Metadata = { title: "Control de movimiento" };

export default function Page() {
  return <Suspense fallback={null}><Workspace kind="control-movimiento" /></Suspense>;
}
