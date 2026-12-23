# Roda dentro de um Windows sem Node, sem Visual C++ e sem nada da ArtiSys (windows.yml).
# Instala do zero e usa só o que veio no instalador.
$ErrorActionPreference = 'Stop'
foreach ($c in 'node', 'npm', 'git') { if (Get-Command $c -ErrorAction SilentlyContinue) { throw "Esta máquina não está limpa: tem $c" } }
# Fontes que todo Windows 10 e 11 já traz e a edição mínima de servidor não. O PDF da NF-e precisa delas.
Add-Type -Namespace Loja -Name Gdi -MemberDefinition '[DllImport("gdi32.dll", CharSet = CharSet.Unicode)] public static extern int AddFontResourceW(string f);'
$names = @{ arial = 'Arial'; arialbd = 'Arial Bold'; ariali = 'Arial Italic'; arialbi = 'Arial Bold Italic'; times = 'Times New Roman'; timesbd = 'Times New Roman Bold'; timesi = 'Times New Roman Italic'; timesbi = 'Times New Roman Bold Italic'; cour = 'Courier New'; courbd = 'Courier New Bold' }
foreach ($f in Get-ChildItem C:\fontes\*.ttf) {
  Copy-Item $f.FullName C:\Windows\Fonts -Force
  New-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts' -Name "$($names[$f.BaseName]) (TrueType)" -Value $f.Name -Force | Out-Null
  [Loja.Gdi]::AddFontResourceW("C:\Windows\Fonts\$($f.Name)") | Out-Null
}
$setup = (Get-ChildItem C:\instalador\MarketPDV-Setup-*.exe | Select-Object -First 1).FullName
$root = 'C:\Loja\MarketPDV'
$p = Start-Process -FilePath $setup -ArgumentList "/S /D=$root" -PassThru -Wait
if ($p.ExitCode -ne 0) { throw "Instalador falhou: $($p.ExitCode)" }
$node = "$root\resources\runtime\node.exe"
& $node --disable-warning=ExperimentalWarning "$root\resources\app\fiscal\prova.ts"
if ($LASTEXITCODE -ne 0) { throw 'Nota fiscal falhou na máquina limpa' }
$env:MARKETPDV_DATA = 'C:\Loja\dados'; $env:MARKETPDV_STATIC = "$root\resources\app\dist"; $env:MARKETPDV_PORT = '4321'
$env:MARKETPDV_LICENSE = 'required'; $env:MARKETPDV_LICENSE_KEY = Get-Content "$root\resources\licenca.jwk.json" -Raw
$srv = Start-Process -FilePath $node -ArgumentList "--disable-warning=ExperimentalWarning `"$root\resources\app\server\main.ts`"" -PassThru
$b = 'http://127.0.0.1:4321'; $ok = $false
for ($i = 0; $i -lt 150 -and !$ok; $i++) { try { $ok = (Invoke-RestMethod "$b/api/health" -UseBasicParsing).ok } catch { Start-Sleep -Milliseconds 200 } }
if (!$ok) { throw 'O servidor não subiu na máquina limpa' }
function Post($path, $body) { Invoke-RestMethod "$b$path" -Method Post -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 8) -WebSession $script:s -UseBasicParsing }
function Cmd($action, $data) { (Post '/api/command' @{ commandId = [guid]::NewGuid().ToString(); action = $action; data = $data }).result }
$s = New-Object Microsoft.PowerShell.Commands.WebRequestSession
Post '/api/auth/setup' @{ name = 'Dono'; username = 'dono'; password = 'senha-limpa-12345' } | Out-Null
Cmd 'store.configure' @{ edition = 'servicos'; name = 'Loja Limpa'; niche = 'cftv' } | Out-Null
Cmd 'product.save' @{ id = 'mao'; code = '1'; eans = @(); name = 'Visita'; detail = ''; category = 'Servicos'; price = 8000; cost = 0; unit = 'un'; minStock = 0; active = $true; service = $true; warrantyDays = 90 } | Out-Null
Cmd 'cash.open' @{ opening = 0 } | Out-Null
$v = Cmd 'sale.finalize' @{ items = @(@{ productId = 'mao'; name = 'Visita'; unitPrice = 8000; qty = 1000 }); payments = @(@{ method = 'pix'; amount = 8000 }) }
if ($v.number -ne 1) { throw 'A primeira venda falhou' }
Stop-Process -Id $srv.Id -Force
'Máquina limpa: instalou, assinou nota de teste e vendeu.'
