import { Suspense } from "react";
import type { Metadata } from "next";
import { SignIn } from "../../components/auth/SignIn.tsx";

export const metadata: Metadata = { title: "Entrar" };

export default function Page() {
  return <Suspense fallback={null}><SignIn /></Suspense>;
}
