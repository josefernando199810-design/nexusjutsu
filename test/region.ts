import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Los trabajos que usan MiniMax H3 se rechazan en la región por defecto (US): las pruebas eligen una carpeta de datos propia y otra región.
export async function useRegion(region: "US" | "EU" | "UK" | "KR" | "OTHER" = "OTHER") {
  if (!process.env.NEXUSJUTSU_DATA_DIR) process.env.NEXUSJUTSU_DATA_DIR = await mkdtemp(join(tmpdir(), "nexusjutsu-test-data-"));
  const { updateSettings } = await import("../lib/settings.ts");
  await updateSettings({ region });
  return process.env.NEXUSJUTSU_DATA_DIR;
}
