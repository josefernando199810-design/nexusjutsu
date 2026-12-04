# Envoltorio FINO (solo traduce parámetros) del ejecutor único de auditoría local de Nexusjutsu. Windows 11 / PowerShell:
#   powershell -ExecutionPolicy Bypass -File scripts\auditoria\Auditar-Nexusjutsu.ps1
#   ... -Fases 1,4,motores | -Desde 5 -Hasta 8 | -DesdeCero | -Estado | -Pausar | -Continuar | -SoloRapida
#   ... -Salida D:\NexusjutsuData\auditoria -Ubicaciones "D:\lora,C:\ComfyUI\models" -ComfyUrl http://127.0.0.1:8188 -OllamaUrl http://127.0.0.1:11434
# Por defecto REANUDA (los casos válidos no se repiten). Toda la lógica está en scripts/auditoria/auditar.mjs; el código de salida es el suyo
# (0 correcto · 1 fallos · 2 argumentos · 3 parada crítica · 4 ya hay otra ejecución). No arranca ni para motores; no mueve ni borra modelos.
param(
  [string]$Fases = "",
  [string]$Desde = "",
  [string]$Hasta = "",
  [switch]$Reanudar,
  [switch]$DesdeCero,
  [string]$Salida = "",
  [string]$Ubicaciones = "",
  [string]$ComfyUrl = "",
  [string]$OllamaUrl = "",
  [string]$Lightx2vUrl = "",
  [switch]$SoloRapida,
  [switch]$Pausar,
  [switch]$Continuar,
  [switch]$Estado,
  [switch]$Ayuda
)
$ErrorActionPreference = "Stop"
$raiz = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $raiz
$a = @("--experimental-strip-types", "--no-warnings", "scripts/auditoria/auditar.mjs")
if ($Fases) { $a += @("--fases", $Fases) }
if ($Desde) { $a += @("--desde", $Desde) }
if ($Hasta) { $a += @("--hasta", $Hasta) }
if ($DesdeCero -and -not $Reanudar) { $a += "--desde-cero" }
if ($Salida) { $a += @("--salida", $Salida) }
if ($Ubicaciones) { $a += @("--ubicaciones", $Ubicaciones) }
if ($ComfyUrl) { $a += @("--comfy-url", $ComfyUrl) }
if ($OllamaUrl) { $a += @("--ollama-url", $OllamaUrl) }
if ($Lightx2vUrl) { $a += @("--lightx2v-url", $Lightx2vUrl) }
if ($SoloRapida) { $a += "--solo-rapida" }
if ($Pausar) { $a += "--pausar" }
if ($Continuar) { $a += "--continuar" }
if ($Estado) { $a += "--estado" }
if ($Ayuda) { $a += "--ayuda" }
& node @a
exit $LASTEXITCODE
