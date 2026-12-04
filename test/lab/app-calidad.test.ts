// [real: ffmpeg] Informe automático de calidad de la aplicación sobre vídeos reales generados con lavfi.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { informeCalidadVideo } from "../../lib/lab/app/ejecutores/calidad.ts";

let hayFfmpeg = true;
try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); } catch { hayFfmpeg = false; }

test("[real] vídeo con 1 s negro en medio: el informe lo detecta y lo localiza", { skip: hayFfmpeg ? false : "ffmpeg no instalado" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-cal-"));
  // 1 s de prueba en color + 1 s negro + 1 s de prueba, 24 fps.
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=24:duration=1", "-f", "lavfi", "-i", "color=c=black:size=320x240:rate=24:duration=1",
    "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=24:duration=1", "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]", "-map", "[v]", "-pix_fmt", "yuv420p", join(dir, "salida.mp4")]);
  const r = await informeCalidadVideo(dir, "salida.mp4");
  assert.ok(r.informe);
  const negro = r.informe!.defectos.find((d) => d.tipo === "negro");
  assert.ok(negro, "debe detectar el tramo negro");
  assert.ok(Math.abs((negro!.desde ?? 0) - 1) < 0.2, `empieza cerca de 1 s (fue ${negro!.desde})`);
  assert.equal(r.informe!.aprobadoAutomatico, false);
  assert.ok(r.informe!.noEvaluados.some((n) => n.tipo === "cara"), "las caras quedan «no evaluadas», no aprobadas");
  const guardado = JSON.parse(await readFile(join(dir, "informe-calidad.json"), "utf8"));
  assert.equal(guardado.archivo, "salida.mp4");
  assert.equal(r.salida.nombre, "informe-calidad.json");
});

test("[real] vídeo limpio: sin defectos automáticos (los de modelo siguen sin evaluar)", { skip: hayFfmpeg ? false : "ffmpeg no instalado" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-cal-"));
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=24:duration=2", "-pix_fmt", "yuv420p", join(dir, "salida.mp4")]);
  const r = await informeCalidadVideo(dir, "salida.mp4");
  assert.ok(r.informe);
  assert.deepEqual(r.informe!.defectos.filter((d) => d.tipo === "negro" || d.tipo === "danado" || d.tipo === "duracion-incorrecta"), []);
});
