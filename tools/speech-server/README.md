# Our own speech server for Photon

Photon can read replies aloud (voice chat and the Read aloud button) in natural voices from a computer with an
NVIDIA graphics card. It's off until the admin sets it up, and each person picks it.

- **English:** [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0). Small (about 2 GB on the card)
  and fast enough for live voice chat.
- **Tamil and Malayalam:** [Indic Parler-TTS](https://huggingface.co/ai4bharat/indic-parler-tts) (Apache 2.0, AI4Bharat),
  optional. Both are among its officially supported languages, and one copy of the model reads both. Each sentence
  with Tamil or Malayalam letters goes to it with a speaker of that language (Jaya or Kavitha; Anjali or Harish), so
  mixed replies work. It's gated on Hugging Face:
  sign in, accept its conditions on the model page, and make a read token.

Both fit beside Whisper large-v3 (tools/whisper-server) on a 12 GB card.

## On the GPU computer (Windows)

```powershell
powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1                        # English
powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1 -Tamil -HfToken hf_...  # English, Tamil and Malayalam
```

Everything goes into `%LOCALAPPDATA%\PhotonSpeech` and needs no admin: uv (one .exe), a private Python 3.11,
PyTorch's CUDA build, the packages in `requirements.txt`, and the models on first start (Kokoro about 330 MB,
Indic Parler about 3.8 GB). Only the firewall rule for TCP 8179 (local network only) needs an admin PowerShell;
without one it prints the command. It starts the server, saves a sample at `sample.wav`, and writes
`start-speech.cmd` to start it again.

Options: `-Port 8179`, `-Cuda cu128`, `-Cpu`, `-NoFirewall`, `-Autostart` (start at each sign-in), `-NoStart`.
The script's header says how to undo it.

Linux or anything else: `pip install torch torchaudio` (CUDA build) and `pip install -r requirements.txt`, then
`SPEECH_TAMIL=1 python server.py` (`SPEECH_INDIC=1` is the same). Any other OpenAI-style `/v1/audio/speech` server that returns WAV works too.

## The API

- `POST /v1/audio/speech` `{"input": "...", "voice": "af_heart", "tamil_voice": "Jaya", "malayalam_voice": "Anjali", "speed": 1.0}` → WAV, 24 kHz mono
- `GET /v1/audio/voices`, `GET /health` (says whether Tamil and Malayalam are loaded, and why not)

## In Photon (admin)

Settings → General → Voice chat → **Speech server address**: `http://<pc-name>:8179`, then **Check the speech
server**. Under Admin → Features, **Replies read by our own speech server** sets who may pick it (guests are off by
default). Each person then picks **Our own speech server** under "Replies read by", and its English, Tamil and
Malayalam voices. If the server is down, the device's own voice reads and says why.

**A voice for each language** (optional, admin feature **A reply voice for each language**): each person can send
English, Tamil or Malayalam sentences to a different voice, like the device's voice for English and this server's
Indic Parler for Malayalam. Unset, everything goes to the voice under "Replies read by".

Tests (no models needed): `python -m pytest tools/speech-server`.
