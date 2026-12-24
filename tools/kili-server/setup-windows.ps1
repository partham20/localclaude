# Kili (Tamil and Tamil-English speech to text) for Photon's "Whisper on our own server", on Windows.
# Installs: uv (Python tool from astral.sh, only if missing; it fetches its own Python), Kili's code from
# github.com/shrirajh/parakeet-tamil-kili, its int8 ONNX model from Hugging Face (about 1 GB), and one
# firewall rule for TCP 8180 from the local network only. Runs on the CPU, next to the Whisper server.
#
#   powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1 [-Port 8180] [-NoFirewall] [-NoStart]
param(
  [string]$Dir = (Join-Path $env:LOCALAPPDATA 'PhotonKili'),
  [int]$Port = 8180,
  [switch]$NoFirewall,
  [switch]$NoStart
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
function Say($m) { Write-Host "==> $m" -ForegroundColor Cyan }
New-Item -ItemType Directory -Force -Path $Dir | Out-Null

# 1. uv
if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
  Say 'Installing uv (astral.sh)'
  powershell -ExecutionPolicy Bypass -c "irm https://astral.sh/uv/install.ps1 | iex"
  $env:Path = "$env:USERPROFILE\.local\bin;$env:Path"
  if (-not (Get-Command uv -ErrorAction SilentlyContinue)) { throw 'uv did not install. Open a new PowerShell and run this again.' }
}
Say "uv: $((uv --version) -join ' ')"

# 2. Kili's code
$repo = Join-Path $Dir 'parakeet-tamil-kili'
if (-not (Test-Path (Join-Path $repo 'kili\infer\onnx_run.py'))) {
  Say 'Downloading Kili code (github.com/shrirajh/parakeet-tamil-kili)'
  $zip = Join-Path $Dir 'kili.zip'
  Invoke-WebRequest -Uri 'https://github.com/shrirajh/parakeet-tamil-kili/archive/refs/heads/main.zip' -OutFile $zip
  Expand-Archive -Path $zip -DestinationPath $Dir -Force
  Remove-Item $zip
  if (Test-Path $repo) { Remove-Item $repo -Recurse -Force }
  Rename-Item (Join-Path $Dir 'parakeet-tamil-kili-main') 'parakeet-tamil-kili'
}
Push-Location $repo
try {
  Say 'Setting up Python and the ONNX runtime (uv sync --extra onnx)'
  uv sync --extra onnx
  if ($LASTEXITCODE -ne 0) { throw "uv sync failed (exit $LASTEXITCODE)." }

  # 3. The model (int8 encoder and decoder; the 2.4 GB fp32 encoder is left out)
  if (-not (Get-ChildItem (Join-Path $repo 'kili\onnx') -Filter '*.onnx' -ErrorAction SilentlyContinue)) {
    Say 'Downloading the Kili model from Hugging Face (shrirajh/parakeet-tamil-kili, about 1 GB)'
    uvx --from huggingface_hub hf download shrirajh/parakeet-tamil-kili --include 'onnx/*' --exclude '*fp32*' --local-dir kili
    if ($LASTEXITCODE -ne 0) { throw "Model download failed (exit $LASTEXITCODE). Run this again to resume." }
  }
  Say "Model: $(Join-Path $repo 'kili\onnx')"

  # 4. The server script, from Photon's repo
  Invoke-WebRequest -Uri 'https://raw.githubusercontent.com/partham20/localclaude/claude/kili-server-179732175023260/tools/kili-server/kili_server.py' -OutFile (Join-Path $repo 'kili_server.py')
} finally { Pop-Location }

# 5. Firewall: this one port, local network only
if (-not $NoFirewall) {
  $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (Get-NetFirewallRule -DisplayName 'Photon Kili server' -ErrorAction SilentlyContinue) { Say 'Firewall rule already there' }
  elseif ($isAdmin) {
    New-NetFirewallRule -DisplayName 'Photon Kili server' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -RemoteAddress LocalSubnet -Profile Domain, Private | Out-Null
    Say "Firewall: TCP $Port open to the local network only"
  } else { Write-Warning "Not an admin PowerShell, so no firewall rule: other computers can't reach port $Port yet." }
}

# 6. A start script, and the server
$uv = (Get-Command uv).Source
$log = Join-Path $Dir 'kili-server.log'
$outLog = Join-Path $Dir 'kili-server.out.log'
$cmd = Join-Path $Dir 'start-kili.cmd'
$serverArgs = "run python kili_server.py --dir kili/onnx --port $Port"
Set-Content -Path $cmd -Encoding ASCII -Value "@echo off`r`ncd /d `"$repo`"`r`n`"$uv`" $serverArgs"
Say "Start it again any time with: $cmd"

if (-not $NoStart) {
  Get-CimInstance Win32_Process -Filter "Name='python.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'kili_server.py' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  Remove-Item $log, $outLog -ErrorAction SilentlyContinue
  $proc = Start-Process -FilePath $uv -ArgumentList $serverArgs -WorkingDirectory $repo -RedirectStandardError $log -RedirectStandardOutput $outLog -WindowStyle Hidden -PassThru
  Say 'Loading Kili...'
  $up = $false
  for ($i = 0; $i -lt 90 -and -not $up; $i++) {
    Start-Sleep -Seconds 2
    if ($proc.HasExited) { break }
    try { Invoke-WebRequest -Uri "http://127.0.0.1:$Port/" -UseBasicParsing -TimeoutSec 3 | Out-Null; $up = $true } catch { }
  }
  if (-not $up) {
    foreach ($f in $log, $outLog) { if (Test-Path $f) { Get-Content $f -Tail 30 } }
    throw "Kili didn't come up. Logs: $log, $outLog"
  }
  Get-Content $outLog | Select-Object -First 2 | ForEach-Object { Write-Host "   $_" }
  $ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.PrefixOrigin -ne 'WellKnown' -and $_.IPAddress -notlike '169.254*' } | Select-Object -First 1).IPAddress
  Say "Running. In Photon, set the server address to http://$($ip):$Port (Whisper stays on 8178, the speech server on 8179)"
}
