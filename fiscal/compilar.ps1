# Compila o módulo de nota fiscal para Windows x64: duas DLL do ACBr (LGPL) e a ponte.
# Precisa de Lazarus/FPC só nesta máquina, nunca no computador da loja.
param([Parameter(Mandatory)][string]$Fontes, [string]$Saida = 'build-fiscal')
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$src = (Resolve-Path $Fontes).Path
$out = [IO.Path]::GetFullPath((Join-Path (Get-Location) $Saida))
function Run([string]$exe, [string[]]$params) { & $exe @params; if ($LASTEXITCODE -ne 0) { throw "$exe falhou ($LASTEXITCODE)" } }
$laz = @((Get-Command lazbuild -ErrorAction SilentlyContinue).Source, 'C:\lazarus\lazbuild.exe', 'C:\tools\lazarus\lazbuild.exe') | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (!$laz) { throw 'Lazarus não encontrado' }
$fpc = Get-ChildItem (Join-Path (Split-Path $laz) 'fpc') -Filter fpc.exe -Recurse | Where-Object { $_.FullName -match 'x86_64-win64' } | Select-Object -First 1
if (!$fpc) { throw 'FPC x64 não encontrado' }
$perfil = Join-Path $src '_perfil'
New-Item -ItemType Directory -Force -Path $perfil, $out, (Join-Path $out 'Schemas/NFSe') | Out-Null
$pacotes = @(Get-ChildItem (Join-Path $src 'Pacotes/Lazarus') -Filter *.lpk -File -Recurse) + @(Get-Item (Join-Path $src '_externo/fortes/Packages/frce.lpk'), (Join-Path $src '_externo/powerpdf/pack_powerpdf.lpk'))
foreach ($p in $pacotes) { Run $laz @("--pcp=$perfil", '--add-package-link', $p.FullName) }
foreach ($n in 'NFe', 'NFSe') {
  $dir = Join-Path $src "Projetos/ACBrLib/Fontes/$n"
  Run $laz @("--pcp=$perfil", '--build-mode=Win64-x86_64-CDECL', (Join-Path $dir "ACBrLib$n.lpi"))
  Copy-Item (Join-Path $dir "bin/Windows/ST/Cdecl/ACBr${n}64.dll") $out -Force
}
Run $fpc.FullName @('-Px86_64', '-Twin64', '-O2', '-Xs', "-FE$out", "-FU$perfil", (Join-Path $PSScriptRoot 'ponte.lpr'))
Copy-Item (Join-Path $src 'DLLs/LibXml2/x64/*.dll') $out -Force
Copy-Item (Join-Path $src 'Exemplos/ACBrDFe/Schemas/NFe') (Join-Path $out 'Schemas/NFe') -Recurse -Force
Copy-Item (Join-Path $src 'Exemplos/ACBrDFe/Schemas/NFSe/PadraoNacional') (Join-Path $out 'Schemas/NFSe/PadraoNacional') -Recurse -Force
Copy-Item (Join-Path $PSScriptRoot 'LICENCAS.txt') $out -Force
Set-Content (Join-Path $out 'revisao.txt') (Get-Content (Join-Path $src 'revisao.txt'))
Get-ChildItem $out -File | Format-Table Name, Length
