import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

// Contraseñas de las cuentas: scrypt de node:crypto (sin dependencias nativas) con sal aleatoria de 16 bytes.
// Formato guardado: "scrypt$N$r$p$salt_b64$hash_b64".
export const MIN_USER_PASSWORD = 10;
// Más allá no aporta seguridad y solo encarece el cálculo.
export const MAX_USER_PASSWORD = 256;

const N = 2 ** 15;
const R = 8;
const P = 1;
const KEY_LENGTH = 64;
// scrypt necesita 128·N·r bytes (32 MiB con estos valores): el límite por defecto de Node (32 MiB) se queda corto.
const MAX_MEMORY = 128 * 1024 * 1024;

// Como mucho MAX_CONCURRENT cálculos a la vez en todo el proceso (inicio de sesión, asistente, cambiar la contraseña,
// crear cuentas): cada uno usa 32 MiB y un hilo del pool de libuv, así que muchas peticiones simultáneas agotarían la
// memoria o bloquearían el resto de E/S. Los demás esperan su turno en orden. En globalThis porque Proxy se empaqueta aparte.
const MAX_CONCURRENT = 2;
export const scryptStats = ((globalThis as { [key: symbol]: unknown })[Symbol.for("nexusjutsu.scrypt")] ??=
  { active: 0, peak: 0, waiting: [] }) as { active: number; peak: number; waiting: (() => void)[] };

async function slot() {
  if (scryptStats.active >= MAX_CONCURRENT) await new Promise<void>((resolve) => scryptStats.waiting.push(resolve));
  else scryptStats.active++;
  scryptStats.peak = Math.max(scryptStats.peak, scryptStats.active);
  return () => {
    const next = scryptStats.waiting.shift();
    if (next) next(); // el hueco pasa directamente al siguiente: active no cambia
    else scryptStats.active--;
  };
}

async function derive(password: string, salt: Buffer, options: ScryptOptions) {
  const release = await slot();
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(password.normalize("NFC"), salt, KEY_LENGTH, { ...options, maxmem: MAX_MEMORY }, (error, key) => (error ? reject(error) : resolve(key)));
    });
  } finally {
    release();
  }
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await derive(password, salt, { N, r: R, p: P });
  return ["scrypt", N, R, P, salt.toString("base64"), key.toString("base64")].join("$");
}

// Acepta solo parámetros razonables: un archivo de usuarios alterado no debe poder agotar la memoria o la CPU.
function parse(stored: string) {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const [n, r, p] = parts.slice(1, 4).map(Number);
  const salt = Buffer.from(parts[4], "base64");
  const key = Buffer.from(parts[5], "base64");
  const powerOfTwo = Number.isInteger(n) && n >= 2 ** 10 && n <= 2 ** 17 && (n & (n - 1)) === 0;
  if (!powerOfTwo || !Number.isInteger(r) || r < 1 || r > 16 || !Number.isInteger(p) || p < 1 || p > 4) return null;
  if (salt.length < 8 || key.length < 16 || key.length > 128) return null;
  return { options: { N: n, r, p }, salt, key };
}

let dummy: Promise<string> | undefined;

// Compara en tiempo constante. Con stored null (usuario inexistente) calcula igualmente un hash para no delatar
// por el tiempo de respuesta si la cuenta existe, y devuelve false.
export async function verifyPassword(password: string, stored: string | null) {
  const parsed = parse(stored ?? (await (dummy ??= hashPassword(randomBytes(16).toString("hex")))));
  if (!parsed) return false;
  const key = await derive(password, parsed.salt, parsed.options);
  return stored !== null && key.length === parsed.key.length && timingSafeEqual(key, parsed.key);
}
