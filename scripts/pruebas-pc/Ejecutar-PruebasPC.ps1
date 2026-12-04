# Envoltorio PowerShell de las pruebas locales del PC (Windows 11). Ejecutar desde cualquier carpeta:
#   powershell -ExecutionPolicy Bypass -File scripts\pruebas-pc\Ejecutar-PruebasPC.ps1 [-Fases entorno,gpu] [-Salida D:\informes] [-Comparar informe.json] [-CalibrarReposo] [-EjecutarBenchmark]
# Solo lee el equipo; no descarga modelos ni arranca motores. El código de salida es el del script de Node (1 = hay fallos).
param(
  [string]$Fases = "",
  [string]$Salida = "",
  [string]$Comparar = "",
  [switch]$CalibrarReposo,
  [switch]$EjecutarBenchmark
)
$ErrorActionPreference = "Stop"
$raiz = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $raiz
$args2 = @("--experimental-strip-types", "scripts/pruebas-pc/ejecutar.mjs")
if ($Fases) { $args2 += @("--fases", $Fases) }
if ($Salida) { $args2 += @("--salida", $Salida) }
if ($Comparar) { $args2 += @("--comparar", $Comparar) }
if ($CalibrarReposo) { $args2 += "--calibrar-reposo" }
if ($EjecutarBenchmark) { $args2 += "--ejecutar-benchmark" }
& node @args2
exit $LASTEXITCODE
