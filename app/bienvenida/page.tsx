import type { Metadata } from "next";
import { Onboarding } from "../../components/onboarding/Onboarding.tsx";

export const metadata: Metadata = { title: "Bienvenida" };

export default function Page() {
  return <Onboarding />;
}
