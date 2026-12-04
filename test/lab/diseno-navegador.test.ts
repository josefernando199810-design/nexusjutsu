// Verificación REAL en navegador (Chromium con Playwright) de la demo del nuevo diseño. Si Playwright o Chromium no
// están disponibles (p. ej. en el PC), la prueba se OMITE y lo dice; no se da por buena.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { generarDemo } from "../../lib/lab/diseno/demo.ts";

const require = createRequire(import.meta.url);
async function abrirNavegador() {
  try {
    // Sin tipos de Playwright en el proyecto (no es dependencia): solo se usa lo mínimo.
    const { chromium } = require("playwright") as { chromium: { launch(): Promise<any> } };
    return await chromium.launch();
  } catch {
    return null;
  }
}

test("demo en Chromium: sin desbordamiento, teclado y contraste AA", async (t) => {
  const navegador = await abrirNavegador();
  if (!navegador) { t.skip("Playwright/Chromium no disponible: verificación en navegador NO ejecutada"); return; }
  try {
    const dir = await mkdtemp(join(tmpdir(), "nx-demo-"));
    const archivo = join(dir, "demo.html");
    await writeFile(archivo, generarDemo());
    for (const ancho of [1440, 1024, 768, 390]) {
      const p = await navegador.newPage({ viewport: { width: ancho, height: 900 } });
      await p.goto(pathToFileURL(archivo).href);
      const fuera = await p.evaluate(() => [...document.querySelectorAll(".nx-raiz *")].filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1).length);
      assert.equal(fuera, 0, `elementos que se salen a ${ancho}px`);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, `scroll horizontal a ${ancho}px`);
      await p.close();
    }

    const p = await navegador.newPage({ viewport: { width: 1280, height: 900 } });
    await p.goto(pathToFileURL(archivo).href);
    // Teclado: Tab recorre enlaces, entradas pendientes (con su motivo), radios y botones habilitados; el foco se ve.
    const recorrido: string[] = [];
    for (let i = 0; i < 60; i++) {
      await p.keyboard.press("Tab");
      const info = await p.evaluate(() => {
        const e = document.activeElement as HTMLElement;
        const cs = getComputedStyle(e.matches("input") ? e.parentElement! : e);
        const visible = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) >= 2;
        return `${e.tagName}:${e.getAttribute("aria-disabled") ?? ""}:${(e as HTMLInputElement).name ?? ""}:${visible}`;
      });
      recorrido.push(info);
    }
    assert.ok(recorrido.some((r) => r.startsWith("A:")), "enlaces del menú");
    assert.ok(recorrido.some((r) => r.startsWith("SPAN:true")), "entradas pendientes enfocables para leer su motivo");
    assert.ok(recorrido.some((r) => r.startsWith("INPUT::estilo")), "radios de estilo");
    assert.ok(recorrido.some((r) => r.startsWith("BUTTON")), "botón de confirmar");
    assert.deepEqual(recorrido.filter((r) => !r.startsWith("BODY") && !r.endsWith(":true")), [], "todo foco debe verse (contorno de 2 px)");

    // Contraste WCAG AA (4,5:1) de los textos secundarios más tenues sobre su fondo real.
    const contrastes = await p.evaluate(() => {
      const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
      const lum = ([r, g, b]: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const fondo = (e: Element | null): number[] => {
        // Mezcla los fondos semitransparentes desde el elemento hacia arriba sobre el fondo opaco más cercano.
        const capas: number[][] = [];
        for (let x = e; x; x = x.parentElement) {
          const c = rgb(getComputedStyle(x).backgroundColor);
          const a = c.length === 4 ? c[3] : 1;
          if (a > 0) capas.push([...c.slice(0, 3), a]);
          if (a >= 1) break;
        }
        let res = [5, 7, 15];
        for (const [r, g, b, a] of capas.reverse()) res = [r * a + res[0] * (1 - a), g * a + res[1] * (1 - a), b * a + res[2] * (1 - a)];
        return res;
      };
      const sel = [".nx-menu__motivo", ".nx-menu__titulo", ".nx-selector__detalle", ".nx-ref__papel", ".nx-progreso__etapa", ".nx-region__negativo", ".nx-insignia--pendiente", ".nx-aviso", ".nx-errores", ".nx-plan__datos dt", ".nx-consulta"];
      return sel.map((s) => {
        const e = document.querySelector(s)!;
        const t = rgb(getComputedStyle(e).color);
        const L1 = lum(t), L2 = lum(fondo(e));
        return { s, ratio: Math.round(((Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)) * 100) / 100 };
      });
    });
    const bajos = (contrastes as { s: string; ratio: number }[]).filter((c) => c.ratio < 4.5);
    assert.deepEqual(bajos, [], `contraste insuficiente: ${JSON.stringify(contrastes)}`);
    await p.close();
  } finally {
    await navegador.close();
  }
});
