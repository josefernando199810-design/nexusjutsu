import type { Metadata } from "next";
import { Users } from "../../components/users/Users.tsx";

export const metadata: Metadata = { title: "Usuarios" };

export default function Page() {
  return <Users />;
}
