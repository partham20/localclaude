<#
  Photon: natural voices on this Windows PC's NVIDIA card, for reading replies aloud and voice chat.

  What it does (nothing else), all inside one folder (default %LOCALAPPDATA%\PhotonSpeech), no admin needed:
    1. Downloads uv (Astral's Python tool, one .exe) from its GitHub release. It doesn't touch PATH.
    2. Has uv download a private Python 3.11 and make a virtual environment there.
    3. Installs PyTorch (CUDA build, from download.pytorch.org) and the speech packages from PyPI:
       kokoro, parler-tts, fastapi, uvicorn, soundfile.
    4. Downloads the models from Hugging Face on first start:
         Kokoro-82M (English, about 330 MB, Apache 2.0)
         Indic Parler-TTS (Tamil and Malayalam, about 3.8 GB, Apache 2.0): only with -Tamil (or -Malayalam, the same). It is gated on Hugging Face:
         sign in there, accept its conditions on huggingface.co/ai4bharat/indic-parler-tts, make a read
         token, and pass it with -HfToken (kept in the folder's hf\token file, like `hf auth login` does).
    5. Adds one Windows Firewall rule for the port, local network only (only from an admin PowerShell;
       otherwise it prints the command). Skip with -NoFirewall.
    6. Starts the server and writes start-speech.cmd to start it again later.
  With -Autostart it also starts at each sign-in (a scheduled task). Off unless you ask.

  Run it (in PowerShell, from this folder):
    powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1                       # English
    powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1 -Tamil -HfToken hf_... # English, Tamil and Malayalam
  Then in Photon: Settings → General → Voice chat → Speech server address: http://<this PC's name>:8179

  Undo: stop the server (Stop-Process -Id (Get-Content <folder>\server.pid)), delete the folder, and run:
        Remove-NetFirewallRule -DisplayName 'Photon speech server'
        Unregister-ScheduledTask -TaskName 'Photon speech server'   (only if you used -Autostart)
#>
param(
  [string]$Dir = (Join-Path $env:LOCALAPPDATA 'PhotonSpeech'),
  [int]$Port = 8179,
  [Alias('Malayalam', 'Indic')][switch]$Tamil,
  [string]$HfToken = '',
  # PyTorch's CUDA build: cu128 runs on driver 570 and newer (RTX 20xx/30xx/40xx/A-series and up)
  [string]$Cuda = 'cu128',
  [switch]$Cpu,
  [switch]$NoFirewall,
  [switch]$Autostart,
  [switch]$NoStart
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Say($m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Run($exe, [string[]]$a) {
  & $exe @a
  if ($LASTEXITCODE -ne 0) { throw "$([IO.Path]::GetFileName($exe)) $($a -join ' ') failed (exit $LASTEXITCODE)" }
}

# 0. The graphics card
if (-not $Cpu) {
  if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
    Say "NVIDIA card: $((& nvidia-smi --query-gpu=name,memory.total,memory.used,driver_version --format=csv,noheader) -join '; ')"
  } else {
    Write-Warning 'nvidia-smi not found: is the NVIDIA driver installed? Use -Cpu to run on the processor (slower).'
  }
}

New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$env:UV_CACHE_DIR = Join-Path $Dir 'cache'
$env:UV_PYTHON_INSTALL_DIR = Join-Path $Dir 'python'
$env:HF_HOME = Join-Path $Dir 'hf'
New-Item -ItemType Directory -Force -Path $env:HF_HOME | Out-Null

# 1. uv, from its official GitHub release
$uv = Join-Path $Dir 'uv\uv.exe'
if (-not (Test-Path $uv)) {
  Say 'Downloading uv (github.com/astral-sh/uv)'
  $zip = Join-Path $Dir 'uv.zip'
  Invoke-WebRequest -Uri 'https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip' -OutFile $zip
  Expand-Archive -Path $zip -DestinationPath (Join-Path $Dir 'uv') -Force
  Remove-Item $zip
}
Say "uv: $(& $uv --version)"

# 2. Python 3.11 and a virtual environment (with pip, which Kokoro uses to fetch its English dictionary)
$venv = Join-Path $Dir 'venv'
$py = Join-Path $venv 'Scripts\python.exe'
if (-not (Test-Path $py)) {
  Say 'Making a Python 3.11 environment'
  Run $uv @('venv', $venv, '--python', '3.11', '--seed')
}

# 3. PyTorch (CUDA build) first, then the speech packages (they keep that PyTorch)
$env:VIRTUAL_ENV = $venv
$torchOk = $false
try { $torchOk = (& $py -c "import torch; print(torch.cuda.is_available() or '$Cpu' == 'True')" 2>$null) -eq 'True' } catch { }
if (-not $torchOk) {
  if ($Cpu) {
    Say 'Installing PyTorch (CPU)'
    Run $uv @('pip', 'install', '--python', $py, 'torch', 'torchaudio', '--index-url', 'https://download.pytorch.org/whl/cpu')
  } else {
    Say "Installing PyTorch with CUDA ($Cuda) from download.pytorch.org (about 3 GB)"
    Run $uv @('pip', 'install', '--python', $py, 'torch', 'torchaudio', '--index-url', "https://download.pytorch.org/whl/$Cuda")
  }
}
Say 'Installing the speech packages'
Run $uv @('pip', 'install', '--python', $py, '-r', (Join-Path $PSScriptRoot 'requirements.txt'))
Copy-Item (Join-Path $PSScriptRoot 'server.py') (Join-Path $Dir 'server.py') -Force
$cuda = & $py -c "import torch; print(torch.cuda.is_available())"
if (-not $Cpu -and $cuda -ne 'True') { Write-Warning 'PyTorch cannot see the NVIDIA card, so the server will run on the processor (slower).' }

# 4. Tamil and Malayalam: the Hugging Face token for the gated model
if ($Tamil) {
  if ($HfToken) { Set-Content -Path (Join-Path $env:HF_HOME 'token') -Value $HfToken.Trim() -NoNewline -Encoding ASCII }
  if (-not (Test-Path (Join-Path $env:HF_HOME 'token'))) {
    Write-Warning 'Tamil and Malayalam need a Hugging Face token (-HfToken hf_...) from an account that accepted huggingface.co/ai4bharat/indic-parler-tts. Starting with English only.'
  }
}

# 5. Firewall: this one port, local network only
if (-not $NoFirewall) {
  $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (Get-NetFirewallRule -DisplayName 'Photon speech server' -ErrorAction SilentlyContinue) {
    Say 'Firewall rule already there'
  } elseif ($isAdmin) {
    New-NetFirewallRule -DisplayName 'Photon speech server' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -RemoteAddress LocalSubnet -Profile Domain, Private | Out-Null
    Say "Firewall: TCP $Port open to the local network only"
  } else {
    Write-Warning "Not an admin PowerShell, so no firewall rule. Photon on other computers can't reach this one until you run, as admin:"
    Write-Host "  New-NetFirewallRule -DisplayName 'Photon speech server' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -RemoteAddress LocalSubnet -Profile Domain,Private"
  }
}

# 6. A start script, and the server itself
$tamilOn = if ($Tamil -and (Test-Path (Join-Path $env:HF_HOME 'token'))) { '1' } else { '0' }
$device = if ($Cpu) { 'cpu' } else { 'auto' }
$cmd = Join-Path $Dir 'start-speech.cmd'
Set-Content -Path $cmd -Encoding ASCII -Value @"
@echo off
cd /d "$Dir"
set HF_HOME=$($env:HF_HOME)
set SPEECH_PORT=$Port
set SPEECH_TAMIL=$tamilOn
set SPEECH_DEVICE=$device
set PYTHONUTF8=1
"$py" server.py
"@
Say "Start it again any time with: $cmd"

if ($Autostart) {
  $log0 = Join-Path $Dir 'speech-server.log'
  $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"`"$cmd`" > `"$log0`" 2>&1`""
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
  Register-ScheduledTask -TaskName 'Photon speech server' -Action $action -Trigger $trigger -Settings (New-ScheduledTaskSettingsSet -ExecutionTimeLimit 0) -Force | Out-Null
  Say 'Starts at each sign-in (scheduled task "Photon speech server")'
}

if (-not $NoStart) {
  $pidFile = Join-Path $Dir 'server.pid'
  if (Test-Path $pidFile) { Stop-Process -Id (Get-Content $pidFile) -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 1 }
  # another program on the port (like the Kili server) would answer instead of this one: stop here and say which
  $busy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($busy) {
    $who = Get-CimInstance Win32_Process -Filter "ProcessId=$($busy.OwningProcess)" -ErrorAction SilentlyContinue
    $what = if ($who) { "$($who.Name) (PID $($busy.OwningProcess)): $($who.CommandLine)" } else { "PID $($busy.OwningProcess)" }
    throw "Port $Port is already in use by $what. Stop it (Stop-Process -Id $($busy.OwningProcess)) and run this again, or use -Port with a free port."
  }
  $log = Join-Path $Dir 'speech-server.log'
  $outLog = Join-Path $Dir 'speech-server.out.log'
  Remove-Item $log, $outLog -ErrorAction SilentlyContinue
  $proc = Start-Process -FilePath 'cmd.exe' -ArgumentList "/c `"$cmd`"" -WorkingDirectory $Dir -RedirectStandardError $log -RedirectStandardOutput $outLog -WindowStyle Hidden -PassThru
  Say 'Downloading the models (first time only) and loading them onto the card...'
  $health = $null
  for ($i = 0; $i -lt 300 -and -not $health; $i++) {
    Start-Sleep -Seconds 3
    if ($proc.HasExited) { break }
    try { $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 3 } catch { }
    if ($health -and $health.service -ne 'photon-speech') {
      throw "Something else answers on port $Port, not the speech server. Find it with: netstat -ano | findstr :$Port"
    }
  }
  if (-not $health) {
    foreach ($f in $log, $outLog) { if (Test-Path $f) { Get-Content $f -Tail 40 } }
    if ($proc.HasExited) { throw "The server stopped. Logs: $log, $outLog" }
    throw "The server didn't come up in 15 minutes. Logs: $log, $outLog"
  }
  $srv = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($srv) { Set-Content -Path $pidFile -Value $srv.OwningProcess }
  $on = if ($health.gpu) { "$($health.device) ($($health.gpu))" } else { $health.device }
  $indic = if ($health.tamil) { 'yes' } elseif ($health.tamil_error) { "no ($($health.tamil_error))" } elseif (-not $health.tamil_wanted) { 'no (not asked for: run again with -Tamil -HfToken hf_...)' } else { 'no' }
  Say "Running on $on. English: yes. Tamil and Malayalam: $indic"
  if ($health.device -ne 'cuda' -and -not $Cpu) { Write-Warning "Not on the NVIDIA card. The start of $log says why." }
  $t = Measure-Command { Invoke-WebRequest -Uri "http://127.0.0.1:$Port/v1/audio/speech" -Method Post -ContentType 'application/json' -Body '{"input":"Hello! This is Photon speaking from the graphics card."}' -OutFile (Join-Path $Dir 'sample.wav') -UseBasicParsing }
  Say "Sample: $(Join-Path $Dir 'sample.wav') in $([math]::Round($t.TotalSeconds, 2)) s"
  Say "In Photon, set the speech server address to http://$($env:COMPUTERNAME.ToLower()):$Port"
}
