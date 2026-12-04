// Prueba de integración REAL con ffmpeg (se salta si no está instalado). Cubre negro y congelado.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { nodeExec } from "../../lib/lab/video/ffmpeg.ts";
import { evaluarVideo } from "../../lib/lab/calidad/evaluar.ts";

const hay = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;

test("[real] detecta un tramo negro y uno congelado en un vídeo lavfi", { skip: hay ? false : "ffmpeg/ffprobe no está instalado: prueba omitida" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nexus-calidad-"));
  try {
    const out = join(dir, "t.mp4");
    // 0-2 s movimiento (testsrc2), 2-3 s negro, 3-5 s movimiento, 5-7 s congelado (último fotograma repetido)
    const filtro = "[0:v]trim=0:2,setpts=PTS-STARTPTS[a];"
      + "color=c=black:s=320x240:r=25:d=1[b];"
      + "[0:v]trim=2:4,setpts=PTS-STARTPTS[c];"
      + "[0:v]trim=4:4.04,setpts=PTS-STARTPTS,loop=loop=49:size=1:start=0[d];"
      + "[a][b][c][d]concat=n=4:v=1:a=0[o]";
    const r = await nodeExec("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x240:r=25:d=6", "-filter_complex", filtro, "-map", "[o]", "-pix_fmt", "yuv420p", "-c:v", "libx264", out]);
    assert.equal(r.code, 0, r.stderr);
    const informe = await evaluarVideo(nodeExec, "real", out, { fps: 25, fotogramas: 25 * 7 });
    const tipos = informe.defectos.map((d) => d.tipo);
    assert.ok(tipos.includes("negro"), `negro no detectado: ${JSON.stringify(informe.defectos)}`);
    assert.ok(tipos.includes("congelado"), `congelado no detectado: ${JSON.stringify(informe.defectos)}`);
    const negro = informe.defectos.find((d) => d.tipo === "negro");
    assert.ok(negro && negro.desde !== null && Math.abs(negro.desde - 2) < 0.1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
