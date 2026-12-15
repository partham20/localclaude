# Our own speech server for Photon

Photon can read replies aloud (voice chat and the Read aloud button) in natural voices from a computer with an
NVIDIA graphics card. It's off until the admin sets it up, and each person picks it.

- **English:** [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0). Small (about 2 GB on the card)
  and fast enough for live voice chat.
- **Tamil:** [Indic Parler-TTS](https://huggingface.co/ai4bharat/indic-parler-tts) (Apache 2.0, AI4Bharat), optional.
  Each sentence with Tamil letters goes to it, so mixed Tamil and English replies work. It's gated on Hugging Face:
  sign in, accept its conditions on the model page, and make a read token.

Both fit beside Whisper large-v3 (tools/whisper-server) on a 12 GB card.

## On the GPU computer (Windows)

```powershell
powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1                        # English
powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1 -Tamil -HfToken hf_...  # English and Tamil
```

Everything goes into `%LOCALAPPDATA%\PhotonSpeech` and needs no admin: uv (one .exe), a private Python 3.11,
PyTorch's CUDA build, the packages in `requirements.txt`, and the models on first start (Kokoro about 330 MB,
Indic Parler about 3.8 GB). Only the firewall rule for TCP 8179 (local network only) needs an admin PowerShell;
without one it prints the command. It starts the server, saves a sample at `sample.wav`, and writes
`start-speech.cmd` to start it again.

Options: `-Port 8179`, `-Cuda cu128`, `-Cpu`, `-NoFirewall`, `-Autostart` (start at each sign-in), `-NoStart`.
The script's header says how to undo it.

Linux or anything else: `pip install torch torchaudio` (CUDA build) and `pip install -r requirements.txt`, then
`SPEECH_TAMIL=1 python server.py`. Any other OpenAI-style `/v1/audio/speech` server that returns WAV works too.

## The API

- `POST /v1/audio/speech` `{"input": "...", "voice": "af_heart", "tamil_voice": "Jaya", "speed": 1.0}` → WAV, 24 kHz mono
- `GET /v1/audio/voices`, `GET /health` (says whether Tamil is loaded, and why not)

## In Photon (admin)

Settings → General → Voice chat → **Speech server address**: `http://<pc-name>:8179`, then **Check the speech
server**. Under Admin → Features, **Replies read by our own speech server** sets who may pick it (guests are off by
default). Each person then picks **Our own speech server** under "Replies read by", and its English and Tamil
voices. If the server is down, the device's own voice reads and says why.

Tests (no models needed): `python -m pytest tools/speech-server`.
