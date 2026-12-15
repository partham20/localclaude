<#
  Photon: run Whisper large-v3 on this Windows PC's NVIDIA card, for voice typing and voice chat.

  What it does (nothing else):
    1. Downloads whisper.cpp's official prebuilt NVIDIA (CUDA) build from its GitHub release into a folder.
       No installer, no Python.
    2. Downloads the Whisper model (large-v3 by default, about 3.1 GB) from Hugging Face.
    3. Adds one Windows Firewall rule letting computers on the local network reach the server's port
       (needs an admin PowerShell; skip with -NoFirewall).
    4. Starts the server, and writes start-whisper.cmd so you can start it again later.
  With -Autostart it also starts the server each time you sign in (a scheduled task). Off unless you ask.

  Run it (in PowerShell, from this folder):
    powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1
  Then in Photon: Settings → General → Voice typing → Server address: http://<this PC's name>:8178

  Undo: stop the whisper-server window, delete the folder (default %LOCALAPPDATA%\PhotonWhisper),
  and run:  Remove-NetFirewallRule -DisplayName 'Photon Whisper server'
            Unregister-ScheduledTask -TaskName 'Photon Whisper server'   (only if you used -Autostart)
#>
param(
  [string]$Dir = (Join-Path $env:LOCALAPPDATA 'PhotonWhisper'),
  [int]$Port = 8178,
  [ValidateSet('large-v3', 'large-v3-turbo', 'medium', 'small')]
  [string]$Model = 'large-v3',
  [switch]$NoFirewall,
  [switch]$Autostart,
  [switch]$NoStart
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Say($m) { Write-Host "==> $m" -ForegroundColor Cyan }

# 0. The graphics card
$smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
if ($smi) {
  Say "NVIDIA card: $((& nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader) -join '; ')"
} else {
  Write-Warning 'nvidia-smi not found: is the NVIDIA driver installed? The server will fall back to the CPU (slow for large-v3).'
}

New-Item -ItemType Directory -Force -Path $Dir, (Join-Path $Dir 'models') | Out-Null
$bin = Join-Path $Dir 'bin'

# 1. whisper.cpp's prebuilt CUDA build, from the official release
$exe = Get-ChildItem -Path $bin -Recurse -Filter 'whisper-server.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $exe) {
  # newest release that has a Windows CUDA x64 build (a fresh release can have no builds attached yet)
  Say 'Finding a whisper.cpp release with an NVIDIA (CUDA) Windows build (github.com/ggml-org/whisper.cpp)'
  $rels = Invoke-RestMethod -Uri 'https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=20' -Headers @{ 'User-Agent' = 'photon-setup' }
  $asset = $null
  $rel = $null
  foreach ($r in $rels) {
    if ($r.draft -or $r.prerelease) { continue }
    $assets = @($r.assets | Where-Object { $_.name -match '\.zip$' -and $_.name -match '(cublas|cuda)' -and $_.name -match 'x64' -and $_.name -notmatch 'arm64' })
    if ($assets.Count -eq 0) { continue }
    $asset = $assets | Where-Object { $_.name -match '12\.' } | Select-Object -First 1
    if (-not $asset) { $asset = $assets | Select-Object -First 1 }
    $rel = $r
    break
  }
  if (-not $asset) { throw "None of the last $(@($rels).Count) whisper.cpp releases has a Windows CUDA x64 build." }
  Say "Downloading $($asset.name) ($([math]::Round($asset.size / 1MB)) MB) from $($rel.tag_name)"
  $zip = Join-Path $Dir $asset.name
  Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zip
  Expand-Archive -Path $zip -DestinationPath $bin -Force
  Remove-Item $zip
  $exe = Get-ChildItem -Path $bin -Recurse -Filter 'whisper-server.exe' | Select-Object -First 1
  if (-not $exe) { throw 'whisper-server.exe is not in that download.' }
}
Say "Server: $($exe.FullName)"

# 2. The model, from Hugging Face (resumes if it was cut off)
$modelFile = Join-Path (Join-Path $Dir 'models') "ggml-$Model.bin"
$minSize = @{ 'large-v3' = 2.8GB; 'large-v3-turbo' = 1.4GB; 'medium' = 1.3GB; 'small' = 0.4GB }[$Model]
if (-not (Test-Path $modelFile) -or (Get-Item $modelFile).Length -lt $minSize) {
  Say "Downloading ggml-$Model.bin from huggingface.co/ggerganov/whisper.cpp (large-v3 is about 3.1 GB)"
  & curl.exe -L --fail --retry 5 -C - -o $modelFile "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$Model.bin"
  if ($LASTEXITCODE -ne 0) { throw "Model download failed (curl exit $LASTEXITCODE). Run the script again to resume." }
}
Say "Model: $modelFile ($([math]::Round((Get-Item $modelFile).Length / 1GB, 2)) GB)"

# 3. Firewall: this one port, local network only
if (-not $NoFirewall) {
  $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (Get-NetFirewallRule -DisplayName 'Photon Whisper server' -ErrorAction SilentlyContinue) {
    Say 'Firewall rule already there'
  } elseif ($isAdmin) {
    New-NetFirewallRule -DisplayName 'Photon Whisper server' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -RemoteAddress LocalSubnet -Profile Domain, Private | Out-Null
    Say "Firewall: TCP $Port open to the local network only"
  } else {
    Write-Warning "Not an admin PowerShell, so no firewall rule. Photon on other computers can't reach this one until you run, as admin:"
    Write-Host "  New-NetFirewallRule -DisplayName 'Photon Whisper server' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -RemoteAddress LocalSubnet -Profile Domain,Private"
  }
}

# 4. A start script, and the server itself
$log = Join-Path $Dir 'whisper-server.log'
$cmd = Join-Path $Dir 'start-whisper.cmd'
$serverArgs = "-m `"$modelFile`" --host 0.0.0.0 --port $Port --inference-path /v1/audio/transcriptions -l auto -t 4"
Set-Content -Path $cmd -Encoding ASCII -Value "@echo off`r`ncd /d `"$($exe.DirectoryName)`"`r`n`"$($exe.FullName)`" $serverArgs"
Say "Start it again any time with: $cmd"

if ($Autostart) {
  $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"`"$cmd`" > `"$log`" 2>&1`""
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
  Register-ScheduledTask -TaskName 'Photon Whisper server' -Action $action -Trigger $trigger -Settings (New-ScheduledTaskSettingsSet -ExecutionTimeLimit 0) -Force | Out-Null
  Say 'Starts at each sign-in (scheduled task "Photon Whisper server")'
}

if (-not $NoStart) {
  Get-Process whisper-server -ErrorAction SilentlyContinue | Stop-Process -Force
  $outLog = Join-Path $Dir 'whisper-server.out.log'
  Remove-Item $log, $outLog -ErrorAction SilentlyContinue
  $proc = Start-Process -FilePath $exe.FullName -ArgumentList $serverArgs -WorkingDirectory $exe.DirectoryName -RedirectStandardError $log -RedirectStandardOutput $outLog -WindowStyle Hidden -PassThru
  Say 'Loading the model onto the card...'
  $up = $false
  for ($i = 0; $i -lt 90 -and -not $up; $i++) {
    Start-Sleep -Seconds 2
    if ($proc.HasExited) { break }
    try { Invoke-WebRequest -Uri "http://127.0.0.1:$Port/" -UseBasicParsing -TimeoutSec 3 | Out-Null; $up = $true } catch { }
  }
  if (-not $up) {
    foreach ($f in $log, $outLog) { if (Test-Path $f) { Get-Content $f -Tail 30 } }
    if ($proc.HasExited) { throw "The server stopped (exit code $($proc.ExitCode)). Logs: $log, $outLog" }
    throw "The server didn't come up in 3 minutes. Logs: $log, $outLog"
  }
  $gpu = Select-String -Path $log, $outLog -Pattern 'CUDA|cuda|GPU' -SimpleMatch:$false | Select-Object -First 3
  if ($gpu) { $gpu | ForEach-Object { Write-Host "   $($_.Line)" } } else { Write-Warning "The log doesn't mention CUDA: it may be running on the CPU. Log: $log" }
  Say "Running. In Photon, set the server address to http://$($env:COMPUTERNAME.ToLower()):$Port"
}
