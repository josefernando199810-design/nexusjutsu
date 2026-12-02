import type { Metadata } from "next";
import { Queue } from "../../components/queue/Queue.tsx";

export const metadata: Metadata = { title: "Cola de generación" };

export default function Page() {
  return <Queue />;
}
