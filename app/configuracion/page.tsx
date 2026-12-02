import { Suspense } from "react";
import type { Metadata } from "next";
import { SettingsView } from "../../components/settings/SettingsView.tsx";

export const metadata: Metadata = { title: "Configuración" };

export default function Page() {
  return <Suspense fallback={null}><SettingsView /></Suspense>;
}
