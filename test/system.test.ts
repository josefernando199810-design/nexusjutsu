import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dir = await mkdtemp(join(tmpdir(), "nexusjutsu-system-"));
process.env.NEXUSJUTSU_DATA_DIR = dir;
const { collectHardware, parseCudaVersion, parseNvidiaGpus, NO_NVIDIA_WARNING, getHardware } = await import("../lib/system/hardware.ts");
const { collectUsage, parseNvidiaUsage } = await import("../lib/system/usage.ts");

const GB = 1024 ** 3;
const HEADER = `Tue Dec  2 10:00:00 2026
+-----------------------------------------------------------------------------------------+
| NVIDIA-SMI 552.22                 Driver Version: 552.22         CUDA Version: 12.4     |
+-----------------------------------------+------------------------+----------------------+`;
const CSV = "NVIDIA GeForce RTX 4090, 24564, 1200, 5, 45, 552.22, 8.9\n";

const statfs = async () => ({ bsize: 4096, blocks: (500 * GB) / 4096, bavail: (300 * GB) / 4096 });
const base = {
  platform: "linux" as NodeJS.Platform, release: "6.1.0", arch: "x64", totalmem: 64 * GB, freemem: 20 * GB,
  cpus: [{ model: "AMD Ryzen 9" }, { model: "AMD Ryzen 9" }] as { model: string }[], parallelism: 2,
  readText: async (path: string) => (path === "/etc/os-release" ? 'NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 24.04.1 LTS"\n' : null),
  statfs, dataDir: dir, modelsDir: join(dir, "models"),
};

test("parseNvidiaGpus lee la salida CSV de nvidia-smi y convierte [N/A] en null", () => {
  const [gpu] = parseNvidiaGpus("NVIDIA GeForce RTX 4090, 24564, 1200, 5, 45, 552.22, 8.9\n", "12.4");
  assert.deepEqual(gpu, { name: "NVIDIA GeForce RTX 4090", vendor: "nvidia", vramTotalMB: 24564, driver: "552.22", cudaVersion: "12.4", computeCapability: "8.9" });
  const [odd] = parseNvidiaGpus("Tesla T4, [N/A], 0, 0, 40, [N/A], [N/A]", null);
  assert.deepEqual(odd, { name: "Tesla T4", vendor: "nvidia", vramTotalMB: null, driver: null, cudaVersion: null, computeCapability: null });
  assert.deepEqual(parseNvidiaGpus("", null), []);
  assert.deepEqual(parseNvidiaGpus("basura sin comas", null), []);
});

test("parseCudaVersion lee el encabezado de nvidia-smi", () => {
  assert.equal(parseCudaVersion(HEADER), "12.4");
  assert.equal(parseCudaVersion("sin versión"), null);
});

test("detecta una GPU NVIDIA con la salida simulada de nvidia-smi", async () => {
  const calls: string[][] = [];
  const hardware = await collectHardware({
    ...base,
    exec: async (file, args) => {
      calls.push([file, ...args]);
      if (file !== "nvidia-smi") return null;
      return args.some((arg) => arg.startsWith("--query-gpu")) ? CSV : HEADER;
    },
  });
  assert.equal(hardware.gpus.length, 1);
  assert.equal(hardware.gpus[0].cudaVersion, "12.4");
  assert.equal(hardware.gpus[0].vramTotalMB, 24564);
  assert.ok(calls.some((call) => call.includes("--query-gpu=name,memory.total,memory.used,utilization.gpu,temperature.gpu,driver_version,compute_cap") && call.includes("--format=csv,noheader,nounits")));
  assert.equal(hardware.os.name, "Ubuntu 24.04.1 LTS");
  assert.equal(hardware.os.platform, "linux");
  assert.equal(hardware.ramMB, 65536);
  assert.deepEqual(hardware.cpu, { model: "AMD Ryzen 9", cores: 2, threads: 2 });
  assert.deepEqual(hardware.warnings, []);
  assert.equal(hardware.disks[0].path, dir);
  assert.equal(hardware.disks[0].freeMB, 300 * 1024);
  assert.equal(hardware.disks.length, 2);
  assert.ok(!Number.isNaN(Date.parse(hardware.detectedAt)));
});

test("sin nvidia-smi: sin GPU y aviso en español; RAM y disco bajos añaden avisos", async () => {
  const hardware = await collectHardware({
    ...base, totalmem: 16 * GB, exec: async () => null,
    statfs: async () => ({ bsize: 4096, blocks: (200 * GB) / 4096, bavail: (50 * GB) / 4096 }),
  });
  assert.deepEqual(hardware.gpus, []);
  assert.equal(NO_NVIDIA_WARNING, "No se detectó una GPU NVIDIA con controlador CUDA");
  assert.ok(hardware.warnings.includes(NO_NVIDIA_WARNING));
  assert.ok(hardware.warnings.some((warning) => /32 GB de RAM/.test(warning)));
  assert.ok(hardware.warnings.some((warning) => /100 GB libres/.test(warning)));
});

test("en Windows usa la ruta alternativa de nvidia-smi, el nombre de PowerShell y las otras GPU", async () => {
  const hardware = await collectHardware({
    ...base, platform: "win32", release: "10.0.26100",
    readText: async () => null,
    exec: async (file, args) => {
      assert.notEqual(file, "nvidia-smi", "en Windows nvidia-smi nunca se busca por nombre (PATH o carpeta actual)");
      if (file === "C:\\Windows\\System32\\nvidia-smi.exe") return args.some((arg) => arg.startsWith("--query-gpu")) ? CSV : HEADER;
      if (file === "powershell.exe") {
        const script = args.join(" ");
        if (/Win32_OperatingSystem/.test(script)) return "Microsoft Windows 11 Pro\r\n";
        if (/Win32_VideoController/.test(script)) {
          assert.ok(!/AdapterRAM/.test(script), "AdapterRAM está limitado a 4 GB");
          return JSON.stringify([{ Name: "NVIDIA GeForce RTX 4090", DriverVersion: "31.0.15.5222" }, { Name: "Intel(R) UHD Graphics 770", DriverVersion: "31.0.101.4502" }]);
        }
      }
      return null;
    },
  });
  assert.equal(hardware.os.name, "Microsoft Windows 11 Pro");
  assert.deepEqual(hardware.gpus.map((gpu) => [gpu.name, gpu.vendor]), [["NVIDIA GeForce RTX 4090", "nvidia"], ["Intel(R) UHD Graphics 770", "intel"]]);
  assert.equal(hardware.gpus[1].vramTotalMB, null);
  assert.equal(hardware.gpus[1].driver, "31.0.101.4502");
});

test("en Windows sin NVIDIA conserva las otras GPU y avisa", async () => {
  const hardware = await collectHardware({
    ...base, platform: "win32",
    exec: async (file, args) => {
      if (file === "powershell.exe" && /Win32_VideoController/.test(args.join(" "))) return JSON.stringify({ Name: "AMD Radeon RX 7900 XTX", DriverVersion: "32.0" });
      if (file === "cmd" ) return "\r\nMicrosoft Windows [Version 10.0.19045.3693]\r\n";
      return null;
    },
  });
  assert.equal(hardware.gpus[0].vendor, "amd");
  assert.ok(hardware.warnings.includes(NO_NVIDIA_WARNING));
  assert.equal(hardware.os.name, "Microsoft Windows [Version 10.0.19045.3693]");
});

test("getHardware guarda el resultado 10 minutos", async () => {
  const first = await getHardware(true);
  const second = await getHardware();
  assert.equal(second, first);
  assert.notEqual(await getHardware(true), first);
});

test("parseNvidiaUsage y collectUsage con el motor simulado", async () => {
  assert.deepEqual(parseNvidiaUsage("87, 20000, 24564, 71\n"), { utilPct: 87, vramUsedMB: 20000, vramTotalMB: 24564, tempC: 71 });
  assert.equal(parseNvidiaUsage("[N/A], [N/A], [N/A], [N/A]")?.utilPct, null);
  assert.equal(parseNvidiaUsage(""), null);
  const engine = { state: "ready" as const, message: null, version: "0.3", url: "http://127.0.0.1:8188" };
  const usage = await collectUsage({ ...base, exec: async () => "50, 1000, 24564, 60\n", engine: async () => engine });
  assert.deepEqual(usage.gpu, { utilPct: 50, vramUsedMB: 1000, vramTotalMB: 24564, tempC: 60 });
  assert.deepEqual(usage.ram, { usedMB: 44 * 1024, totalMB: 64 * 1024 });
  assert.equal(usage.disk?.freeMB, 300 * 1024);
  assert.equal(usage.engine, engine);
  const none = await collectUsage({ ...base, exec: async () => null, engine: async () => engine });
  assert.equal(none.gpu, null);
});

test("collectUsage no se queda esperando a un comando que no termina", async () => {
  const started = Date.now();
  const usage = await collectUsage({ ...base, exec: () => new Promise(() => {}), engine: async () => ({ state: "stopped", message: null, version: null, url: null }), timeoutMs: 100 });
  assert.equal(usage.gpu, null);
  assert.ok(Date.now() - started < 2000);
});
