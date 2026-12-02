<#
  Openjutsu - Diagnostico del equipo (solo lectura)
  -------------------------------------------------
  Recopila datos de hardware y software para elegir modelos de IA compatibles.
  No instala nada, no cambia nada y no envia datos a Internet.
  Compatible con Windows PowerShell 5.1 (Windows 10/11) y PowerShell 7.
  Resultado: diagnostico_<equipo>_<fecha>.txt y .json en la carpeta de este script.
#>
$ErrorActionPreference = 'SilentlyContinue'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $here) { $here = (Get-Location).Path }
$stamp = Get-Date -Format 'yyyyMMdd_HHmm'
$GB = 1GB

function Try-Cmd($name) { $c = Get-Command $name -ErrorAction SilentlyContinue; if ($c) { $c.Source } else { $null } }
function Run-Version($exe, $argList) {
  try { $out = & $exe @argList 2>&1 | Select-Object -First 1; if ($out) { "$out".Trim() } else { $null } } catch { $null }
}

Write-Host "Analizando el equipo, espera unos segundos..." -ForegroundColor Cyan

# --- Sistema operativo ---
$os = Get-CimInstance Win32_OperatingSystem
$cv = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
$build = [int]$os.BuildNumber
$osInfo = [ordered]@{
  nombre        = $os.Caption
  version       = $os.Version
  build         = $build
  edicion_disp  = $cv.DisplayVersion
  arquitectura  = $os.OSArchitecture
  es_windows_11 = ($build -ge 22000)
  soportado     = ($build -ge 19045 -or $build -ge 22000)  # Win10 22H2 o Win11
  rutas_largas  = ((Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem').LongPathsEnabled -eq 1)
}

# --- CPU y RAM ---
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$cs = Get-CimInstance Win32_ComputerSystem
$ramTotal = [math]::Round($cs.TotalPhysicalMemory / $GB, 1)
$ramLibre = [math]::Round($os.FreePhysicalMemory * 1KB / $GB, 1)
$pagefile = Get-CimInstance Win32_PageFileUsage | Measure-Object -Property AllocatedBaseSize -Sum
$cpuInfo = [ordered]@{ modelo = $cpu.Name.Trim(); nucleos = $cpu.NumberOfCores; hilos = $cpu.NumberOfLogicalProcessors; avx2 = $null }
$ramInfo = [ordered]@{ total_gb = $ramTotal; libre_gb = $ramLibre; archivo_paginacion_gb = [math]::Round(($pagefile.Sum) / 1024, 1) }

# --- GPU ---
# Win32_VideoController.AdapterRAM se queda en 4 GB; se usa el registro (qwMemorySize) y nvidia-smi.
$gpus = @()
$regBase = 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}'
$regVram = @{}
Get-ChildItem $regBase | ForEach-Object {
  $p = Get-ItemProperty $_.PSPath
  if ($p.DriverDesc -and $p.'HardwareInformation.qwMemorySize') { $regVram[$p.DriverDesc] = [math]::Round([double]$p.'HardwareInformation.qwMemorySize' / $GB, 1) }
}
foreach ($vc in Get-CimInstance Win32_VideoController) {
  $gpus += [ordered]@{
    nombre = $vc.Name; fabricante = $vc.AdapterCompatibility; controlador = $vc.DriverVersion
    fecha_controlador = if ($vc.DriverDate) { ([datetime]$vc.DriverDate).ToString('yyyy-MM-dd') } else { $null }
    vram_gb = $regVram[$vc.Name]; resolucion = "$($vc.CurrentHorizontalResolution)x$($vc.CurrentVerticalResolution)"
  }
}
$nvsmi = Try-Cmd 'nvidia-smi'
if (-not $nvsmi -and (Test-Path "$env:SystemRoot\System32\nvidia-smi.exe")) { $nvsmi = "$env:SystemRoot\System32\nvidia-smi.exe" }
$nvidia = @()
$cudaDriver = $null
if ($nvsmi) {
  $rows = & $nvsmi --query-gpu=name,memory.total,memory.free,driver_version,temperature.gpu,utilization.gpu,compute_cap --format=csv,noheader,nounits 2>$null
  foreach ($r in $rows) {
    $f = $r -split ',\s*'
    $nvidia += [ordered]@{ nombre = $f[0]; vram_total_gb = [math]::Round([double]$f[1] / 1024, 1); vram_libre_gb = [math]::Round([double]$f[2] / 1024, 1)
      controlador = $f[3]; temperatura_c = $f[4]; uso_pct = $f[5]; compute_capability = $f[6] }
  }
  $hdr = (& $nvsmi 2>$null | Select-String 'CUDA Version:\s*([\d.]+)')
  if ($hdr) { $cudaDriver = $hdr.Matches[0].Groups[1].Value }
}
$vramMax = 0
if ($nvidia.Count) { $vramMax = ($nvidia | ForEach-Object { $_.vram_total_gb } | Measure-Object -Maximum).Maximum }
$tieneNvidia = $nvidia.Count -gt 0 -or ($gpus | Where-Object { $_.nombre -match 'NVIDIA' }).Count -gt 0
if (-not $vramMax) { $vramMax = ($gpus | Where-Object { $_.nombre -match 'NVIDIA' } | ForEach-Object { $_.vram_gb } | Measure-Object -Maximum).Maximum }
$cc = if ($nvidia.Count) { [double]($nvidia[0].compute_capability) } else { 0 }

# --- Discos ---
$discos = Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
  [ordered]@{ unidad = $_.DeviceID; total_gb = [math]::Round($_.Size / $GB, 0); libre_gb = [math]::Round($_.FreeSpace / $GB, 0); sistema_archivos = $_.FileSystem }
}
$tipoDisco = Get-PhysicalDisk | ForEach-Object { [ordered]@{ nombre = $_.FriendlyName; tipo = "$($_.MediaType)"; bus = "$($_.BusType)" } }

# --- Software ---
$py = Try-Cmd 'python'
$soft = [ordered]@{
  python  = if ($py -and $py -notmatch 'WindowsApps') { Run-Version $py @('--version') } else { $null }
  node    = if (Try-Cmd 'node') { Run-Version 'node' @('--version') } else { $null }
  git     = if (Try-Cmd 'git') { Run-Version 'git' @('--version') } else { $null }
  ffmpeg  = if (Try-Cmd 'ffmpeg') { Run-Version 'ffmpeg' @('-version') } else { $null }
  nvcc    = if (Try-Cmd 'nvcc') { (Run-Version 'nvcc' @('--version')) } else { $null }
  vc_redist_x64 = [bool](Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64').Installed
}
$comfy = $false
try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8188/system_stats' -TimeoutSec 3; $comfy = ($r.StatusCode -eq 200) } catch {}
$soft['comfyui_en_ejecucion'] = $comfy

# --- Clasificacion de modelos (orientativa; VRAM de ejecucion medida en pruebas reales prevalece) ---
# min = VRAM minima con optimizacion (fp8/GGUF/offload), rec = VRAM recomendada, ram = RAM recomendada
$catalogo = @(
  @{ m = 'MiniMax H3 INT8 (sustitucion de personajes, motor actual)'; min = 16; rec = 24; ram = 64 },
  @{ m = 'FLUX 3 Image Klein INT8 (Desde una imagen, motor actual)';  min = 10; rec = 16; ram = 32 },
  @{ m = 'Qwen3-VL 8B INT8 (descriptor visual)';                       min = 10; rec = 12; ram = 32 },
  @{ m = 'Qwen3-VL 4B FP8 (descriptor ligero)';                        min = 6;  rec = 8;  ram = 16 },
  @{ m = 'Wan 2.2 Animate 14B fp8/GGUF (transferencia de movimiento)'; min = 12; rec = 24; ram = 64 },
  @{ m = 'Wan 2.2 TI2V 5B (texto/imagen a video)';                     min = 8;  rec = 12; ram = 32 },
  @{ m = 'LTX-2.x (texto/imagen a video)';                             min = 16; rec = 32; ram = 64 },
  @{ m = 'HunyuanVideo 1.5 (texto/imagen a video)';                    min = 14; rec = 24; ram = 64 },
  @{ m = 'Z-Image Turbo (texto a imagen)';                             min = 6;  rec = 12; ram = 16 },
  @{ m = 'FLUX.2 klein 4B (texto a imagen / edicion)';                 min = 8;  rec = 12; ram = 16 },
  @{ m = 'Qwen-Image-Edit GGUF Q4 (edicion de imagen)';                min = 12; rec = 24; ram = 32 },
  @{ m = 'Mejora de resolucion (Real-ESRGAN / SeedVR2 3B)';            min = 4;  rec = 12; ram = 16 },
  @{ m = 'Quitar fondo (BiRefNet)';                                    min = 2;  rec = 4;  ram = 8 }
)
$clasif = foreach ($c in $catalogo) {
  $estado =
    if (-not $tieneNvidia) { 'No compatible (sin GPU NVIDIA con CUDA)' }
    elseif ($vramMax -ge $c.rec -and $ramTotal -ge $c.ram) { 'Compatible y recomendado' }
    elseif ($vramMax -ge $c.min -and $ramTotal -ge [math]::Min($c.ram, 32)) { 'Compatible con optimizacion' }
    elseif ($vramMax -ge [math]::Floor($c.min * 0.75)) { 'Requiere demasiados recursos' }
    else { 'No compatible' }
  [ordered]@{ modelo = $c.m; vram_min_gb = $c.min; vram_rec_gb = $c.rec; estado = $estado }
}

# --- Parametros recomendados iniciales ---
$perfil =
  if ($vramMax -ge 24) { 'Alto: 736p por defecto, referencia de movimiento 768 px' }
  elseif ($vramMax -ge 16) { 'Medio: 480p-736p, referencia 512 px, clips de 6 s, sin otros programas GPU abiertos' }
  elseif ($vramMax -ge 12) { 'Bajo: solo imagen y video ligero (Wan 5B / GGUF), 480p' }
  else { 'Minimo: imagen ligera, mejora de resolucion y quitar fondo' }

$avisos = @()
if (-not $tieneNvidia) { $avisos += 'No se detecto GPU NVIDIA. Los modelos de video actuales requieren CUDA.' }
if ($tieneNvidia -and $cc -gt 0 -and $cc -lt 7.5) { $avisos += "GPU con compute capability ${cc}: los formatos FP8/INT8 rapidos requieren RTX 20/30/40/50 o superior." }
if ($ramTotal -lt 32) { $avisos += "RAM de $ramTotal GB: el modelo H3 transmite pesos desde RAM; se recomiendan 64 GB." }
if (-not $osInfo.rutas_largas) { $avisos += 'Rutas largas de Windows desactivadas: algunas dependencias Python pueden fallar al instalarse.' }
if (-not $osInfo.soportado) { $avisos += 'Version de Windows antigua: actualiza a Windows 10 22H2 u 11.' }
$maxLibre = ($discos | ForEach-Object { $_.libre_gb } | Measure-Object -Maximum).Maximum
if ($maxLibre -lt 150) { $avisos += "Espacio libre maximo $maxLibre GB: el paquete de video actual necesita unos 60-90 GB de modelos mas espacio de trabajo." }

$resultado = [ordered]@{
  generado = (Get-Date).ToString('s')
  sistema = $osInfo; cpu = $cpuInfo; ram = $ramInfo; gpus_windows = $gpus; gpus_nvidia = $nvidia
  cuda_maxima_controlador = $cudaDriver; vram_max_gb = $vramMax; discos = $discos; discos_fisicos = $tipoDisco
  software = $soft; perfil_recomendado = $perfil; avisos = $avisos; modelos = $clasif
}

$base = Join-Path $here "diagnostico_$stamp"
$resultado | ConvertTo-Json -Depth 6 | Out-File -Encoding utf8 "$base.json"

$t = New-Object System.Text.StringBuilder
[void]$t.AppendLine("DIAGNOSTICO OPENJUTSU - $((Get-Date).ToString('g'))")
[void]$t.AppendLine("Sistema : $($osInfo.nombre) $($osInfo.edicion_disp) (build $build, $($osInfo.arquitectura))")
[void]$t.AppendLine("CPU     : $($cpuInfo.modelo) - $($cpuInfo.nucleos) nucleos / $($cpuInfo.hilos) hilos")
[void]$t.AppendLine("RAM     : $ramTotal GB total, $ramLibre GB libres, paginacion $($ramInfo.archivo_paginacion_gb) GB")
foreach ($g in $gpus) { [void]$t.AppendLine("GPU     : $($g.nombre) | VRAM $($g.vram_gb) GB | controlador $($g.controlador) ($($g.fecha_controlador))") }
foreach ($n in $nvidia) { [void]$t.AppendLine("NVIDIA  : $($n.nombre) | $($n.vram_total_gb) GB ($($n.vram_libre_gb) libres) | driver $($n.controlador) | CC $($n.compute_capability) | $($n.temperatura_c) C") }
[void]$t.AppendLine("CUDA    : " + $(if ($cudaDriver) { "hasta $cudaDriver (segun controlador)" } else { 'no detectado' }))
foreach ($d in $discos) { [void]$t.AppendLine("Disco   : $($d.unidad) $($d.libre_gb) GB libres de $($d.total_gb) GB") }
[void]$t.AppendLine("Software: Python=$($soft.python) Node=$($soft.node) Git=$($soft.git) FFmpeg=$([bool]$soft.ffmpeg) ComfyUI activo=$comfy")
[void]$t.AppendLine("")
[void]$t.AppendLine("PERFIL RECOMENDADO: $perfil")
[void]$t.AppendLine("")
[void]$t.AppendLine("MODELOS:")
foreach ($c in $clasif) { [void]$t.AppendLine(("  [{0}] {1} (min {2} GB / rec {3} GB)" -f $c.estado, $c.modelo, $c.vram_min_gb, $c.vram_rec_gb)) }
if ($avisos.Count) { [void]$t.AppendLine(""); [void]$t.AppendLine("AVISOS:"); foreach ($a in $avisos) { [void]$t.AppendLine("  - $a") } }
$t.ToString() | Out-File -Encoding utf8 "$base.txt"

Write-Host ""
Write-Host $t.ToString()
Write-Host "Informe guardado en:" -ForegroundColor Green
Write-Host "  $base.txt"
Write-Host "  $base.json"
