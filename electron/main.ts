// Proceso principal de Nexusjutsu (escritorio): ventana, servidor Next local y actualizaciones.
import { randomBytes } from "node:crypto";
import { realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from "electron";
import { autoUpdater } from "electron-updater";
import { guardarConfig, escribirRegistro, leerConfig, marcarCarpetaDatos, resolverCarpetaDatos, validarCarpeta } from "./datos";
import { COOKIE_SESION, rutaDentro } from "./seguridad";
import { estado, ServidorNext } from "./servidor";

app.setName("Nexusjutsu");

const argv = process.argv.slice(1);
const valorArg = (nombre: string) => {
  const i = argv.indexOf(nombre);
  return i >= 0 ? argv[i + 1] : undefined;
};
const MODO_PRUEBA = argv.includes("--smoke-test");
const SALIDA_PRUEBA = valorArg("--smoke-out");

// Solo estos destinos externos se abren en el navegador del sistema (https y el dominio o un subdominio).
const DOMINIOS_EXTERNOS = ["huggingface.co", "github.com"];
const PERMISOS_PERMITIDOS = new Set(["clipboard-sanitized-write", "fullscreen"]);
// Token de sesión de este arranque: el servidor local rechaza cualquier petición que no lo lleve, así que otros usuarios
// o procesos del equipo no pueden usar la API aunque encuentren el puerto. Nunca se guarda en disco.
const TOKEN_SESION = randomBytes(32).toString("hex");

let servidor: ServidorNext | null = null;
let ventana: BrowserWindow | null = null;
let ventanaArranque: BrowserWindow | null = null;
let carpetaDatos = "";
let saliendo = false;
let actualizacionDescargada = false;
let modoDesarrollador = false;

const carpetaServidor = () => (app.isPackaged ? join(process.resourcesPath, "server") : join(__dirname, "..", "build", "server"));
const carpetaRecursos = () => (app.isPackaged ? process.resourcesPath : join(__dirname, ".."));
const logotipo = () => join(__dirname, "nexusjutsu-mark.svg");

function destinoExternoPermitido(texto: string) {
  try {
    const url = new URL(texto);
    return url.protocol === "https:" && DOMINIOS_EXTERNOS.some((d) => url.hostname === d || url.hostname.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

function esOrigenLocal(texto: string) {
  try {
    return !!servidor && new URL(texto).origin === servidor.origen;
  } catch {
    return false;
  }
}

/** Los IPC solo se atienden si vienen del marco principal de nuestra propia página local. */
function confiable(evento: IpcMainInvokeEvent) {
  const marco = evento.senderFrame;
  return !!marco && marco.parent === null && esOrigenLocal(marco.url);
}

function asegurarSesion() {
  const sesion = session.defaultSession;
  sesion.setPermissionRequestHandler((contenido, permiso, resolver) => {
    resolver(PERMISOS_PERMITIDOS.has(permiso) && esOrigenLocal(contenido.getURL()));
  });
  sesion.setPermissionCheckHandler((_c, permiso, origen) => PERMISOS_PERMITIDOS.has(permiso) && esOrigenLocal(origen));
  sesion.setDevicePermissionHandler(() => false);
}

function endurecerContenido(contenido: Electron.WebContents) {
  contenido.setWindowOpenHandler(({ url }) => {
    if (destinoExternoPermitido(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  const bloquear = (evento: Electron.Event, url: string) => {
    if (esOrigenLocal(url)) return;
    evento.preventDefault();
    if (destinoExternoPermitido(url)) void shell.openExternal(url);
  };
  contenido.on("will-navigate", bloquear);
  contenido.on("will-redirect", bloquear);
  contenido.on("will-attach-webview", (evento) => evento.preventDefault());
}

/** Cookie HttpOnly + SameSite=Strict con el token, solo para el origen local; antes de cargar cualquier página. */
async function inyectarCookieSesion() {
  if (!servidor) return;
  await session.defaultSession.cookies.set({ url: servidor.origen, name: COOKIE_SESION, value: TOKEN_SESION, httpOnly: true, sameSite: "strict", secure: false, path: "/" });
}

async function cargarApp(win: BrowserWindow) {
  await inyectarCookieSesion();
  await win.loadURL(servidor!.origen);
}

function textoEstado(texto: string) {
  if (!ventanaArranque || ventanaArranque.isDestroyed()) return;
  void ventanaArranque.webContents.executeJavaScript(`document.getElementById("estado").textContent = ${JSON.stringify(texto)};`).catch(() => undefined);
}

function mostrarArranque() {
  ventanaArranque = new BrowserWindow({
    width: 480,
    height: 320,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    center: true,
    show: false,
    backgroundColor: "#0b1020",
    title: "Nexusjutsu",
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, devTools: false },
  });
  ventanaArranque.once("ready-to-show", () => ventanaArranque?.show());
  void ventanaArranque.loadFile(join(__dirname, "splash.html"));
}

function cerrarArranque() {
  if (ventanaArranque && !ventanaArranque.isDestroyed()) ventanaArranque.destroy();
  ventanaArranque = null;
}

function crearVentana() {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1000,
    minHeight: 680,
    show: false,
    backgroundColor: "#0b1020",
    title: "Nexusjutsu",
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: modoDesarrollador,
    },
  });
  endurecerContenido(win.webContents);
  win.once("ready-to-show", () => {
    cerrarArranque();
    win.show();
  });
  win.on("closed", () => {
    if (ventana === win) ventana = null;
  });
  return win;
}

async function arrancarServidor() {
  if (!servidor) throw new Error("Servidor no inicializado.");
  textoEstado("Iniciando el servidor interno…");
  await servidor.iniciar();
}

/** Arranca el servidor y carga la ventana; si falla, ofrece reintentar. */
async function iniciarApp() {
  for (;;) {
    try {
      await arrancarServidor();
      break;
    } catch (error) {
      servidor?.detener();
      cerrarArranque();
      const detalle = [error instanceof Error ? error.message : String(error), servidor?.ultimaSalida].filter(Boolean).join("\n\n");
      const { response } = await dialog.showMessageBox({
        type: "error",
        title: "Nexusjutsu",
        message: "No se pudo iniciar Nexusjutsu.",
        detail: `${detalle}\n\nPuedes reintentarlo o salir. El registro está en la carpeta de datos (logs).`,
        buttons: ["Reintentar", "Salir"],
        defaultId: 0,
        cancelId: 1,
      });
      if (response !== 0) return app.quit();
      mostrarArranque();
    }
  }
  textoEstado("Abriendo Nexusjutsu…");
  ventana = crearVentana();
  void cargarApp(ventana).catch(() => undefined);
}

async function alCaerServidor(codigo: number | null) {
  if (saliendo) return;
  const { response } = await dialog.showMessageBox({
    type: "error",
    title: "Nexusjutsu",
    message: "El servidor interno de Nexusjutsu se ha detenido.",
    detail: `Código de salida: ${codigo ?? "desconocido"}.\n\n${servidor?.ultimaSalida ?? ""}`.trim(),
    buttons: ["Reintentar", "Salir"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) return app.quit();
  try {
    await servidor!.iniciar();
    if (!ventana || ventana.isDestroyed()) ventana = crearVentana();
    void cargarApp(ventana).catch(() => undefined);
  } catch {
    void alCaerServidor(null);
  }
}

// ---- IPC --------------------------------------------------------------------------------------

function registrarIpc() {
  // Contrato con components/ui/desktop.ts: { ok, ruta?, mensaje? }; cancelar devuelve { ok: false } sin mensaje.
  ipcMain.handle("nx:choose-folder", async (evento, titulo: unknown) => {
    if (!confiable(evento)) return { ok: false, mensaje: "Origen no permitido." };
    const opciones = {
      title: typeof titulo === "string" && titulo ? titulo.slice(0, 120) : "Elegir carpeta",
      properties: ["openDirectory", "createDirectory"] as Array<"openDirectory" | "createDirectory">,
    };
    const resultado = ventana ? await dialog.showOpenDialog(ventana, opciones) : await dialog.showOpenDialog(opciones);
    return resultado.canceled || !resultado.filePaths[0] ? { ok: false } : { ok: true, ruta: resultado.filePaths[0] };
  });

  ipcMain.handle("nx:open-path", async (evento, ruta: unknown) => {
    if (!confiable(evento)) return { ok: false, mensaje: "Origen no permitido." };
    if (typeof ruta !== "string" || !ruta || !isAbsolute(ruta)) return { ok: false, mensaje: "Ruta no válida." };
    try {
      const base = realpathSync(carpetaDatos);
      const real = realpathSync(resolve(ruta));
      if (!rutaDentro(base, real)) return { ok: false, mensaje: "Solo se pueden abrir rutas dentro de la carpeta de datos." };
      // Solo se abren carpetas: un archivo (.bat, .exe, .py…) se ejecutaría con su programa asociado, así que se
      // muestra seleccionado en el Explorador.
      if (!statSync(real).isDirectory()) {
        shell.showItemInFolder(real);
        return { ok: true, mensaje: "" };
      }
      const error = await shell.openPath(real);
      return error ? { ok: false, mensaje: error } : { ok: true, mensaje: "" };
    } catch {
      return { ok: false, mensaje: "No se encontró esa ruta." };
    }
  });

  ipcMain.handle("nx:app-version", (evento) => (confiable(evento) ? app.getVersion() : ""));

  ipcMain.handle("nx:check-updates", async (evento) => {
    if (!confiable(evento)) return { estado: "error", mensaje: "Origen no permitido." };
    return comprobarActualizaciones();
  });

  ipcMain.handle("nx:restart-to-update", (evento) => {
    if (!confiable(evento)) return { ok: false, mensaje: "Origen no permitido." };
    if (!actualizacionDescargada) return { ok: false, mensaje: "No hay ninguna actualización descargada." };
    saliendo = true;
    servidor?.detener();
    autoUpdater.quitAndInstall(true, true);
    return { ok: true, mensaje: "Reiniciando para instalar la actualización…" };
  });

  ipcMain.handle("nx:set-data-dir", (evento, ruta: unknown) => {
    if (!confiable(evento)) return { ok: false, mensaje: "Origen no permitido." };
    if (typeof ruta !== "string") return { ok: false, mensaje: "La ruta no es válida." };
    const motivo = validarCarpeta(ruta, true);
    if (motivo) return { ok: false, mensaje: motivo };
    const elegida = resolve(ruta);
    marcarCarpetaDatos(elegida);
    guardarConfig({ ...leerConfig(), dataDir: elegida });
    escribirRegistro(elegida);
    return { ok: true, ruta: elegida, mensaje: "La carpeta de datos se aplicará la próxima vez que abras Nexusjutsu. Los datos actuales no se mueven." };
  });
}

async function comprobarActualizaciones() {
  if (!app.isPackaged) return { estado: "no-disponible", mensaje: "Las actualizaciones solo funcionan en la aplicación instalada." };
  if (process.env.PORTABLE_EXECUTABLE_FILE) return { estado: "no-disponible", mensaje: "La versión portátil no se actualiza sola: descarga la nueva versión desde GitHub." };
  try {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    const hallazgo = await autoUpdater.checkForUpdates();
    const version = hallazgo?.updateInfo?.version;
    if (!hallazgo?.isUpdateAvailable || !version) return { estado: "actualizado", version: app.getVersion(), mensaje: "Ya tienes la última versión." };
    // El usuario lo ha pedido desde Configuración; electron-updater comprueba el sha512 de latest.yml.
    await autoUpdater.downloadUpdate();
    actualizacionDescargada = true;
    return { estado: "descargada", version, mensaje: `La versión ${version} está lista. Reinicia para instalarla.` };
  } catch (error) {
    return { estado: "error", mensaje: `No se pudo comprobar o descargar la actualización: ${error instanceof Error ? error.message : String(error)}` };
  }
}

// ---- Menú -------------------------------------------------------------------------------------

function crearMenu() {
  const verMenu: MenuItemConstructorOptions[] = [
    { role: "reload", label: "Recargar" },
    { role: "togglefullscreen", label: "Pantalla completa" },
    { type: "separator" },
    { role: "resetZoom", label: "Tamaño original" },
    { role: "zoomIn", label: "Acercar" },
    { role: "zoomOut", label: "Alejar" },
  ];
  if (modoDesarrollador) verMenu.push({ type: "separator" }, { role: "toggleDevTools", label: "Herramientas de desarrollo" });
  const plantilla: MenuItemConstructorOptions[] = [
    {
      label: "Archivo",
      submenu: [
        { label: "Abrir carpeta de datos", click: () => void shell.openPath(carpetaDatos) },
        { type: "separator" },
        { role: "quit", label: "Salir" },
      ],
    },
    {
      label: "Edición",
      submenu: [
        { role: "undo", label: "Deshacer" },
        { role: "redo", label: "Rehacer" },
        { type: "separator" },
        { role: "cut", label: "Cortar" },
        { role: "copy", label: "Copiar" },
        { role: "paste", label: "Pegar" },
        { role: "selectAll", label: "Seleccionar todo" },
      ],
    },
    { label: "Ver", submenu: verMenu },
    {
      label: "Ayuda",
      submenu: [
        { label: "Proyecto en GitHub", click: () => void shell.openExternal("https://github.com/josefernando199810-design/nexusjutsu") },
        { label: "Acerca de Nexusjutsu", click: () => void dialog.showMessageBox({ type: "info", title: "Nexusjutsu", message: `Nexusjutsu ${app.getVersion()}`, detail: "Estudio local de imagen y vídeo con IA.\nLicencia MIT. Los modelos se descargan aparte con sus propias licencias." }) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(plantilla));
}

// ---- Modo de prueba ---------------------------------------------------------------------------

type Comprobacion = { nombre: string; ok: boolean; detalle: string };

async function modoPrueba() {
  const inicio = Date.now();
  const comprobaciones: Comprobacion[] = [];
  let error: string | undefined;
  const temporal = join(tmpdir(), `nexusjutsu-prueba-${process.pid}`);
  const limite = setTimeout(() => finalizar("La prueba superó el tiempo límite (150 s)."), 150_000);
  let terminado = false;

  const finalizar = (motivo?: string) => {
    if (terminado) return;
    terminado = true;
    clearTimeout(limite);
    if (motivo) error = motivo;
    servidor?.detener();
    const ok = !error && comprobaciones.length > 0 && comprobaciones.every((c) => c.ok);
    const informe = { ok, version: app.getVersion(), empaquetada: app.isPackaged, puerto: servidor?.puerto ?? null, duracionMs: Date.now() - inicio, comprobaciones, error: error ?? null, salidaServidor: ok ? undefined : servidor?.ultimaSalida };
    if (SALIDA_PRUEBA) {
      try {
        writeFileSync(SALIDA_PRUEBA, JSON.stringify(informe, null, 2), "utf8");
      } catch (e) {
        console.error("No se pudo escribir el resultado:", e);
      }
    }
    console.log(JSON.stringify(informe));
    app.exit(ok ? 0 : 1);
  };

  try {
    carpetaDatos = temporal;
    servidor = new ServidorNext({ carpetaServidor: carpetaServidor(), carpetaDatos: temporal, carpetaRecursos: carpetaRecursos(), motorGestionado: false, tokenSesion: TOKEN_SESION, empaquetada: app.isPackaged });
    servidor.onCaida = (codigo) => finalizar(`El servidor se detuvo durante la prueba (código ${codigo ?? "desconocido"}).`);
    await servidor.iniciar(90_000);
    const raiz = await estado(`${servidor.origen}/`, 15_000, TOKEN_SESION);
    comprobaciones.push({ nombre: "GET /", ok: raiz === 200, detalle: `HTTP ${raiz ?? "sin respuesta"}` });
    const sinToken = await estado(`${servidor.origen}/`, 15_000);
    comprobaciones.push({ nombre: "GET / sin token de sesión se rechaza", ok: sinToken === 403, detalle: `HTTP ${sinToken ?? "sin respuesta"}` });
    const ajustes = await estado(`${servidor.origen}/api/settings`, 15_000, TOKEN_SESION);
    // Si la ruta aún no existe (404) no se exige; si existe debe responder 200.
    comprobaciones.push({ nombre: "GET /api/settings", ok: ajustes === 200 || ajustes === 404, detalle: ajustes === 404 ? "HTTP 404 (la ruta aún no existe, se omite)" : `HTTP ${ajustes ?? "sin respuesta"}` });

    // Ventana oculta: comprueba que la página carga con el preload y el aislamiento activos.
    const oculta = new BrowserWindow({ show: false, webPreferences: { preload: join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true } });
    await cargarApp(oculta);
    const puente = (await oculta.webContents.executeJavaScript(`typeof window.nexusjutsuDesktop?.appVersion === "function" && typeof require === "undefined" && typeof process === "undefined"`)) as boolean;
    comprobaciones.push({ nombre: "Ventana con puente seguro", ok: puente === true, detalle: puente ? "preload expuesto, sin Node en la página" : "el puente o el aislamiento no son los esperados" });
    // La página usa la cookie de sesión (HttpOnly: no la ve, pero el navegador la envía) para llamar a la API.
    const api = (await oculta.webContents.executeJavaScript(`fetch("/api/settings").then((r) => r.status, () => 0)`)) as number;
    comprobaciones.push({ nombre: "La ventana llama a la API con la cookie de sesión", ok: api === 200 || api === 404, detalle: `HTTP ${api}` });
    const cookieVisible = (await oculta.webContents.executeJavaScript(`document.cookie.includes(${JSON.stringify(COOKIE_SESION)})`)) as boolean;
    comprobaciones.push({ nombre: "La cookie de sesión es HttpOnly", ok: cookieVisible === false, detalle: cookieVisible ? "la página puede leer el token" : "la página no puede leer el token" });
    oculta.destroy();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  finalizar();
}

// ---- Arranque ---------------------------------------------------------------------------------

if (MODO_PRUEBA) {
  // La prueba usa carpetas temporales y no toca la configuración ni el registro del usuario.
  app.setPath("userData", join(tmpdir(), `nexusjutsu-prueba-ud-${process.pid}`));
  void app.whenReady().then(modoPrueba);
  app.on("window-all-closed", () => undefined);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!ventana) return;
    if (ventana.isMinimized()) ventana.restore();
    ventana.focus();
  });

  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => {
    saliendo = true;
    servidor?.detener();
  });
  process.on("exit", () => servidor?.detener());

  void app.whenReady().then(async () => {
    // Empaquetada: DevTools solo si el usuario activó developerMode en config.json (no por argumento ni variable, que
    // cualquier acceso directo o proceso podría añadir). Sin empaquetar (desarrollo) siempre están disponibles.
    modoDesarrollador = !app.isPackaged || leerConfig().developerMode === true;
    carpetaDatos = resolverCarpetaDatos();
    asegurarSesion();
    registrarIpc();
    crearMenu();
    mostrarArranque();
    servidor = new ServidorNext({ carpetaServidor: carpetaServidor(), carpetaDatos, carpetaRecursos: carpetaRecursos(), motorGestionado: true, tokenSesion: TOKEN_SESION, empaquetada: app.isPackaged });
    servidor.onCaida = (codigo) => void alCaerServidor(codigo);
    await iniciarApp();
  });
}
