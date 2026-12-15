# Our own Whisper server for Photon

Photon's voice typing and voice chat can send recordings to a bigger Whisper running on another computer,
like **large-v3 on an NVIDIA graphics card**. It's off until the admin sets it up, and each person picks it.

## On the GPU computer (Windows)

```powershell
powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1
```

It downloads whisper.cpp's official prebuilt CUDA build and `ggml-large-v3.bin` (about 3.1 GB) into
`%LOCALAPPDATA%\PhotonWhisper`, opens TCP 8178 to the local network only (admin PowerShell needed for that
rule), and starts the server with an OpenAI-style endpoint at `/v1/audio/transcriptions`.

Options: `-Port 8178`, `-Model large-v3-turbo` (about 8 times faster, nearly as accurate), `-NoFirewall`,
`-Autostart` (start at each sign-in), `-NoStart`. The script's header says how to undo it.

Linux or anything else: any OpenAI-style transcription server works, for example whisper.cpp's
`whisper-server --inference-path /v1/audio/transcriptions -l auto`, speaches or faster-whisper-server.

## In Photon (admin)

Settings → General → Voice typing → **Server address**: `http://<pc-name>:8178`, then **Check the server**.
Under Admin → Features, **Voice typing with our own Whisper server** sets who may pick it (guests are off
by default). Each person then picks **Whisper on our own server** under "Written out by". If the server is
down, Whisper on the Photon computer writes it out instead and says why.
