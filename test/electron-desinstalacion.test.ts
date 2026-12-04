// Análisis ESTÁTICO de build/installer.nsh (instalador y desinstalador NSIS). NSIS y Windows no se pueden ejecutar aquí: estas
// pruebas leen el guion y comprueban sus garantías (por defecto no se borra nada, confirmaciones separadas con «No» por defecto,
// silencioso/actualización sin borrado, sin RMDir /r fuera de las ramas confirmadas, sin seguir enlaces, H2). La lógica de H2
// (NxDentroDeInstalacion) se EJECUTA con un intérprete mínimo del subconjunto de NSIS que usa esa función: simulación, no NSIS real.
// Estado: implementado, verificado mediante análisis y simulación; sin validación real (falta ejecutar el desinstalador en Windows).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const bruto = readFileSync(new URL("../build/installer.nsh", import.meta.url), "utf8");
const nsh = bruto.replace(/^\ufeff/, "");
const lineas = nsh.split("\n");

/** Cuerpo (líneas) de `!macro nombre` hasta su `!macroend`. */
function macro(nombre: string): string[] {
  const i = lineas.findIndex((l) => new RegExp(`^!macro ${nombre}(\\s|$)`).test(l));
  assert.ok(i >= 0, `falta !macro ${nombre}`);
  const f = lineas.findIndex((l, k) => k > i && l.trim() === "!macroend");
  return lineas.slice(i + 1, f);
}
/** Cuerpo de `Function nombre` hasta `FunctionEnd`. */
function funcion(nombre: string): string[] {
  const i = lineas.findIndex((l) => l.trim() === `Function ${nombre}`);
  assert.ok(i >= 0, `falta Function ${nombre}`);
  const f = lineas.findIndex((l, k) => k > i && l.trim() === "FunctionEnd");
  return lineas.slice(i + 1, f);
}
const util = (l: string) => l.trim();
const esCodigo = (l: string) => util(l) !== "" && !util(l).startsWith(";");

const desinst = macro("customUnInstall");
const borrarSeguro = macro("NxBorrarSeguro");
const categorias = (() => {
  const marcas = desinst.map((l, i) => (/^\s*; ===== Categoría/.test(l) ? i : -1)).filter((i) => i >= 0);
  assert.equal(marcas.length, 2, "dos categorías separadas");
  const fin = desinst.findIndex((l) => /Solo si se borró TODO/.test(l));
  assert.ok(fin > marcas[1]);
  return { personales: desinst.slice(marcas[0], marcas[1]), modelos: desinst.slice(marcas[1], fin), final: desinst.slice(fin), antes: desinst.slice(0, marcas[0]) };
})();
const cajasSiNo = (ls: string[]) => ls.filter((l) => /MessageBox\s+MB_YESNO/.test(l));
const llamadasBorrado = (ls: string[]) => ls.filter((l) => /!insertmacro NxBorrarSeguro/.test(l));

test("el archivo conserva BOM UTF-8 y finales de línea LF (lo exige el compilador de NSIS con texto en español)", () => {
  assert.ok(bruto.startsWith("\ufeff"));
  assert.ok(!bruto.includes("\r"));
});

test("silencioso (/S) y actualización (isUpdated): TODO el desinstalador de datos queda dentro de una guarda que los excluye, sin borrar nada fuera de ella", () => {
  const codigo = desinst.filter(esCodigo).map(util);
  assert.equal(codigo[0], "${IfNot} ${isUpdated}");
  assert.equal(codigo[1], "${AndIfNot} ${Silent}");
  assert.equal(codigo[codigo.length - 1], "${EndIf}");
  // La guarda exterior abarca todo: la profundidad no vuelve a 0 antes de la última línea.
  let prof = 0;
  codigo.forEach((l, i) => {
    if (/^\$\{(If|IfNot)\}/.test(l)) prof++;
    if (l === "${EndIf}") prof--;
    if (i < codigo.length - 1) assert.ok(prof >= 1, `línea fuera de la guarda: ${l}`);
  });
  assert.equal(prof, 0);
  // Nada que borre o escriba datos en el instalador salvo dentro del desinstalador guardado.
  const fueraDeDesinst = lineas.filter((l, i) => !desinst.includes(l) || i < 0).join("\n");
  const sinMacroSeguro = fueraDeDesinst.split("\n").filter((l) => !borrarSeguro.includes(l)).join("\n");
  assert.doesNotMatch(sinMacroSeguro, /^\s*(DeleteRegKey|RMDir\s+\/r|RMDir\s+"\$NxDataDir")/m, "ningún borrado de datos fuera del desinstalador confirmado");
});

test("por defecto no se borra nada: todo MessageBox de sí/no tiene «No» por defecto, /SD IDNO (silencioso = No) y salta a conservar en «No»", () => {
  const cajas = cajasSiNo(desinst);
  assert.equal(cajas.length, 4, "dos categorías × dos confirmaciones");
  for (const c of cajas) {
    assert.match(c, /MB_DEFBUTTON2/, c);
    assert.match(c, /\/SD IDNO\b/, c);
    assert.match(c, /\sIDNO nx_sin_(personales|modelos)\s*$/, c);
    assert.doesNotMatch(c, /MB_DEFBUTTON1|IDYES\s+nx_/, c);
  }
  // Los indicadores de borrado parten en «0» y solo se ponen a «1» tras las dos confirmaciones.
  assert.match(desinst.join("\n"), /StrCpy \$NxBorroPersonales "0"[\s\S]*StrCpy \$NxBorroModelos "0"/);
  assert.equal(desinst.filter((l) => /StrCpy \$NxBorroPersonales "1"/.test(l)).length, 1);
  assert.equal(desinst.filter((l) => /StrCpy \$NxBorroModelos "1"/.test(l)).length, 1);
});

test("categorías separadas: cada borrado va tras SUS dos confirmaciones y la segunda muestra todas las rutas que se borrarán", () => {
  const esperado = {
    personales: { subs: ["db", "library", "characters", "logs", "appdata"], rutas: ["$NxDataDir\\db", "$NxDataDir\\library", "$NxDataDir\\characters", "$NxDataDir\\logs", "$APPDATA\\Nexusjutsu"] },
    modelos: { subs: ["models", "engine"], rutas: ["$NxDataDir\\models", "$NxDataDir\\engine"] },
  } as const;
  for (const cat of ["personales", "modelos"] as const) {
    const ls = categorias[cat];
    const cajas = cajasSiNo(ls);
    assert.equal(cajas.length, 2, cat);
    assert.match(cajas[1], /CONFIRMACIÓN FINAL/);
    assert.match(cajas[0], new RegExp(`nx_sin_${cat}$`));
    assert.match(cajas[1], new RegExp(`nx_sin_${cat}$`));
    for (const r of esperado[cat].rutas) assert.ok(cajas[1].includes(r), `${cat}: la confirmación debe mostrar ${r}`);
    // Los borrados vienen DESPUÉS de las dos cajas y justo antes de la etiqueta de salida.
    const iCaja2 = ls.indexOf(cajas[1]);
    const llamadas = llamadasBorrado(ls);
    assert.deepEqual(llamadas.map((l) => l.trim().split(/\s+/).pop()), [...esperado[cat].subs], cat);
    for (const l of llamadas) assert.ok(ls.indexOf(l) > iCaja2, `${cat}: ${l.trim()} antes de confirmar`);
    assert.ok(ls.some((l) => util(l) === `nx_sin_${cat}:`));
  }
  // Los modelos nunca se borran en la rama de datos personales ni al revés.
  assert.ok(!llamadasBorrado(categorias.personales).some((l) => /models|engine/.test(l)));
  assert.ok(!llamadasBorrado(categorias.modelos).some((l) => /db|library|characters|logs|appdata/.test(l)));
  // Antes de la primera pregunta no hay ningún borrado.
  assert.equal(llamadasBorrado(categorias.antes).length, 0);
});

test("fusión final: el marcador, la carpeta y la clave del registro solo se retiran si se confirmaron AMBAS categorías, sin RMDir /r", () => {
  const fin = categorias.final.join("\n");
  assert.match(fin, /\$\{If\} \$NxBorroPersonales == "1"\s*\n\s*\$\{AndIf\} \$NxBorroModelos == "1"[\s\S]*Delete "\$NxDataDir\\\$\{NX_MARCADOR\}"[\s\S]*RMDir "\$NxDataDir"[\s\S]*DeleteRegKey HKCU "Software\\Nexusjutsu"/);
  assert.doesNotMatch(desinst.filter(esCodigo).join("\n"), /RMDir\s+\/r/i);
  assert.equal(desinst.filter((l) => /DeleteRegKey|Delete "/.test(l)).length, 2);
  // Esas dos líneas están dentro del bloque doble (después del «AndIf»).
  const iAnd = desinst.findIndex((l) => /\$\{AndIf\} \$NxBorroModelos == "1"/.test(l));
  for (const l of desinst.filter((x) => /DeleteRegKey|Delete "/.test(x))) assert.ok(desinst.indexOf(l) > iAnd);
});

test("salvaguardas: ni la carpeta de datos enlazada ni la ausencia del marcador permiten borrar; ambas se comprueban ANTES de la primera pregunta", () => {
  const antes = categorias.antes.join("\n");
  assert.match(antes, /GetFileAttributesW\(w "\$NxDataDir"\)[\s\S]*0x400[\s\S]*Goto nx_conservar/);
  assert.match(antes, /IfNot\} \$\{FileExists\} "\$NxDataDir\\\$\{NX_MARCADOR\}"[\s\S]*Goto nx_conservar/);
  assert.ok(antes.indexOf("0x400") < antes.indexOf("NX_MARCADOR}\""), "primero el enlace, luego el marcador");
  assert.equal(categorias.antes.filter((l) => /MB_YESNO/.test(l)).length, 0);
  // La etiqueta de salida existe y está dentro de la guarda.
  assert.ok(desinst.some((l) => util(l) === "nx_conservar:"));
});

test("NxBorrarSeguro: no sigue uniones ni enlaces (atributo 0x400 → solo RMDir del enlace; dir /AL → no borra) y contiene el ÚNICO RMDir /r del archivo", () => {
  const cuerpo = borrarSeguro.join("\n");
  const iAttr = cuerpo.indexOf("GetFileAttributesW"), iMasc = cuerpo.indexOf("0x400"), iEnlace = cuerpo.indexOf('RMDir "${RUTA}"');
  const iDir = cuerpo.indexOf("dir /AL /S /B"), iFallo = cuerpo.indexOf("$R8 != 1"), iR = cuerpo.search(/RMDir\s+\/r/);
  for (const i of [iAttr, iMasc, iEnlace, iDir, iFallo, iR]) assert.ok(i >= 0);
  assert.ok(iAttr < iMasc && iMasc < iEnlace && iEnlace < iDir && iDir < iFallo && iFallo < iR, "el borrado recursivo es lo último, tras ambas comprobaciones");
  // «Solo se borra si dir devuelve exactamente 1 (nada encontrado)»: cualquier otro resultado cancela con Goto.
  assert.match(cuerpo, /\$R8 != 1[\s\S]*MessageBox[\s\S]*Goto nx_listo_\$\{ID\}/);
  // Un enlace propio se quita con RMDir sin /r y se sale.
  assert.match(cuerpo, /\$R8 != 0\s*\n\s*RMDir "\$\{RUTA\}"\s*\n\s*Goto nx_listo_\$\{ID\}/);
  const codigoRmdirR = lineas.filter((l) => esCodigo(l) && /^\s*RMDir\s+\/r/i.test(l));
  assert.equal(codigoRmdirR.length, 1, "un solo RMDir /r de código en todo el archivo");
  assert.ok(borrarSeguro.includes(codigoRmdirR[0]));
  // Solo se invoca desde las dos ramas confirmadas (7 llamadas = 5 personales + 2 modelos).
  const todas = lineas.filter((l) => /!insertmacro NxBorrarSeguro/.test(l));
  assert.equal(todas.length, 7);
  for (const l of todas) assert.ok(desinst.includes(l));
});

test("la carpeta de datos nunca se borra recursivamente y las rutas fuera de ella (otros discos, ubicaciones) no aparecen en el desinstalador", () => {
  const cuerpo = desinst.filter(esCodigo).join("\n");
  assert.doesNotMatch(cuerpo, /NxBorrarSeguro "\$NxDataDir" /);
  for (const l of llamadasBorrado(desinst)) assert.match(l, /NxBorrarSeguro "(\$NxDataDir\\(db|library|characters|logs|models|engine)|\$APPDATA\\Nexusjutsu)" \w+$/);
});

test("el texto visible de las preguntas está en español y avisa de que borrar es permanente y de que lo de otros discos no se toca", () => {
  const cajas = cajasSiNo(desinst).join("\n");
  assert.match(cajas, /BORRAR tus datos personales y proyectos/);
  assert.match(cajas, /BORRAR también los modelos y LoRA/);
  assert.match(cajas, /PERMANENTE/);
  assert.match(cajas, /OTROS discos o ubicaciones nunca se tocan/);
  assert.match(desinst.join("\n"), /Tus datos NO se borran por defecto/);
});

test("electron-builder no borra los datos de la aplicación al desinstalar", () => {
  const yml = readFileSync(new URL("../electron-builder.yml", import.meta.url), "utf8");
  assert.match(yml, /^\s*deleteAppDataOnUninstall:\s*false\s*$/m);
});

// ---------------------------------------------------------------------------------------------------------------------
// H2: intérprete mínimo de la función NxDentroDeInstalacion (StrCpy, StrLen, Push/Pop, If/Else/EndIf con ==, != y >).
// Ejecuta el TEXTO REAL del guion. No es NSIS: sirve para probar la lógica de rutas del archivo, no su compilación.
// ---------------------------------------------------------------------------------------------------------------------
function ejecutarNsis(cuerpo: string[], vars: Record<string, string>): Record<string, string> {
  const v: Record<string, string> = { ...vars };
  const pila: string[] = [];
  const expandir = (s: string) => s.replace(/\$([A-Za-z_]\w*)/g, (_, n: string) => v[n] ?? "");
  const tokens = (l: string) => [...l.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => (m[1] !== undefined ? expandir(m[1]) : m[2]));
  const valor = (t: string) => (t.startsWith("$") ? (v[t.slice(1)] ?? "") : t);
  const recortar = (s: string, max?: string, ini?: string): string => {
    let r = s;
    if (ini !== undefined) { const n = Number(valor(ini)); const i = n < 0 ? Math.max(0, r.length + n) : n; r = r.slice(i); }
    if (max !== undefined) { const n = Number(valor(max)); r = n >= 0 ? r.slice(0, n) : r.slice(0, Math.max(0, r.length + n)); }
    return r;
  };
  // pila de ramas: cada If guarda [activaPadre, tomada, activaAhora]
  const ramas: { padre: boolean; tomada: boolean; activa: boolean }[] = [];
  const activa = () => (ramas.length === 0 ? true : ramas[ramas.length - 1].activa);
  const cond = (a: string, op: string, b: string): boolean => {
    if (op === "==") return a.toLowerCase() === b.toLowerCase();
    if (op === "!=") return a.toLowerCase() !== b.toLowerCase();
    if (op === ">") return Number(a) > Number(b);
    throw new Error(`operador no soportado: ${op}`);
  };
  for (const crudo of cuerpo) {
    const l = crudo.trim();
    if (!l || l.startsWith(";")) continue;
    if (l.startsWith("${If}")) {
      const [, a, op, b] = l.replace("${If}", "If").match(/^If\s+(\S+|"[^"]*")\s+(==|!=|>)\s+(\S+|"[^"]*")$/) ?? [];
      assert.ok(op, `If no soportado: ${l}`);
      const padre = activa();
      const ok = padre && cond(valor(a.replace(/^"|"$/g, "")), op, valor(b.replace(/^"|"$/g, "")));
      ramas.push({ padre, tomada: ok, activa: ok });
      continue;
    }
    if (l === "${Else}") { const r = ramas[ramas.length - 1]; r.activa = r.padre && !r.tomada; r.tomada = true; continue; }
    if (l === "${EndIf}") { ramas.pop(); continue; }
    if (!activa()) continue;
    const [orden, ...a] = tokens(l);
    if (orden === "Push") pila.push(valor(a[0]));
    else if (orden === "Pop") v[a[0].slice(1)] = pila.pop() ?? "";
    else if (orden === "StrCpy") v[a[0].slice(1)] = recortar(valor(a[1]), a[2], a[3]);
    else if (orden === "StrLen") v[a[0].slice(1)] = String(valor(a[1]).length);
    else throw new Error(`instrucción no soportada en el intérprete: ${l}`);
  }
  assert.equal(ramas.length, 0, "If sin cerrar");
  return v;
}

function dentro(instdir: string, datos: string): boolean {
  const r = ejecutarNsis(funcion("NxDentroDeInstalacion"), { INSTDIR: instdir, NxDataDir: datos, R0: "?" });
  assert.ok(r.R0 === "0" || r.R0 === "1");
  return r.R0 === "1";
}

test("H2 (intérprete del guion real): rechaza datos dentro de la carpeta de instalación y acepta carpetas hermanas o con prefijo parecido", () => {
  const inst = "D:\\Nexusjutsu";
  assert.equal(dentro(inst, "D:\\Nexusjutsu\\datos"), true, "dentro");
  assert.equal(dentro(inst, "D:\\Nexusjutsu"), true, "la propia carpeta");
  assert.equal(dentro(inst, "D:\\Nexusjutsu\\"), true, "con barra final");
  assert.equal(dentro(inst, "d:\\NEXUSJUTSU\\Datos"), true, "sin distinguir mayúsculas (Windows)");
  assert.equal(dentro(inst + "\\", "D:\\Nexusjutsu\\a\\b\\c"), true, "instalación con barra final");
  assert.equal(dentro(inst, "D:\\Nexusjutsu-datos"), false, "prefijo parecido pero otra carpeta");
  assert.equal(dentro(inst, "D:\\Nexusjutsu2\\datos"), false);
  assert.equal(dentro(inst, "D:\\datos"), false);
  assert.equal(dentro(inst, "E:\\Nexusjutsu\\datos"), false, "otra unidad");
  assert.equal(dentro(inst, "D:\\"), false, "un padre de la instalación no es «dentro» (la raíz ya se rechaza aparte)");
  // Valores por defecto reales: app en %LOCALAPPDATA%\Programs\Nexusjutsu, datos en %LOCALAPPDATA%\Nexusjutsu\datos.
  assert.equal(dentro("C:\\Users\\Ana\\AppData\\Local\\Programs\\Nexusjutsu", "C:\\Users\\Ana\\AppData\\Local\\Nexusjutsu\\datos"), false);
  assert.equal(dentro("C:\\Users\\Ana\\AppData\\Local\\Programs\\Nexusjutsu", "C:\\Users\\Ana\\AppData\\Local\\Programs\\Nexusjutsu\\datos"), true);
  assert.equal(dentro("", "D:\\x"), false, "sin carpeta de instalación conocida no se rechaza nada");
});

test("H2 (guion): NxDataPageLeave llama a la comprobación y aborta con un mensaje en español ANTES de aceptar carpetas ocupadas; customInstall la repite sin página", () => {
  const leave = funcion("NxDataPageLeave").join("\n");
  const iLlamada = leave.indexOf("Call NxDentroDeInstalacion");
  const iAbort = leave.indexOf("Abort", iLlamada);
  const iAdmisible = leave.indexOf("Call NxCarpetaAdmisible");
  assert.ok(iLlamada > 0 && iAbort > iLlamada && iAdmisible > iAbort, "orden: validar → dentro de la instalación → carpeta ocupada");
  assert.match(leave.slice(iLlamada, iAbort), /MessageBox MB_OK\|MB_ICONEXCLAMATION "La carpeta de datos no puede estar dentro de la carpeta de instalación/);
  assert.match(leave.slice(iLlamada, iAbort), /\$\{If\} \$4 == "1"/);
  const inst = macro("customInstall").join("\n");
  assert.ok(inst.indexOf("Call NxDentroDeInstalacion") < inst.indexOf('CreateDirectory "$NxDataDir"'));
  assert.match(inst, /\$R0 == "1"[\s\S]*StrCpy \$NxDataDir "\$LOCALAPPDATA\\Nexusjutsu\\datos"/);
  // La función compara contra $INSTDIR.
  assert.match(funcion("NxDentroDeInstalacion").join("\n"), /StrCpy \$R1 "\$INSTDIR"/);
});
