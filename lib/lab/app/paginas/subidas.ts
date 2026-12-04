// API de archivos subidos: POST /api/subidas (cuerpo binario; cabecera x-nombre) y GET /subidas/:id (descarga propia).
// Lo usan todas las pantallas que reciben imágenes, vídeos, audio o referencias (cliente.js: subirArchivo()).
import { json } from "../nucleo/http.ts";
import type { TipoSubida } from "../nucleo/subidas.ts";
import { actores, type Rutas } from "../servidor.ts";
import { servirArchivo } from "../nucleo/archivo.ts";

export function registrarSubidas(r: Rutas) {
  r.post("/api/subidas", async (p, c) => {
    const nombre = decodeURIComponent(String(p.cabeceras["x-nombre"] ?? "archivo"));
    const aceptar = String(p.query.get("tipo") ?? "").split(",").filter((t): t is TipoSubida => ["imagen", "video", "audio"].includes(t));
    const f = await c.s.subidas.guardar(c.v.usuario!, nombre, await p.cuerpo(), aceptar.length ? aceptar : undefined);
    return json({ id: f.id, nombre: f.nombre, tipo: f.tipo, mime: f.mime, bytes: f.bytes }, 201);
  });
  r.get("/api/subidas", async (p, c) => {
    const tipo = p.query.get("tipo");
    return json((await c.s.subidas.listar(c.v.usuario!, tipo === "imagen" || tipo === "video" || tipo === "audio" ? tipo : undefined)).map((f) => ({ id: f.id, nombre: f.nombre, tipo: f.tipo, mime: f.mime, bytes: f.bytes, creadoEn: f.creadoEn })));
  });
  r.get("/subidas/:id", async (p, c) => {
    const u = actores(c.v.usuario!).trabajos;
    const f = await c.s.subidas.obtener(u, p.params.id);
    return servirArchivo(p, await c.s.subidas.ruta(u, f.id), f.mime, `${f.id}.${f.ext}`);
  });
  r.post("/api/subidas/:id/borrar", async (p, c) => {
    await c.s.subidas.borrar(actores(c.v.usuario!).trabajos, p.params.id);
    return json({ ok: true });
  });
}
