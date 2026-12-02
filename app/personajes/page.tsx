import type { Metadata } from "next";
import { Characters } from "../../components/characters/Characters.tsx";

export const metadata: Metadata = { title: "Mis personajes" };

export default function Page() {
  return <Characters />;
}
