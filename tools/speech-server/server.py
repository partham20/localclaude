"""
Photon's own speech server: natural voices on a computer with an NVIDIA card.

  English (and any text in Latin letters): Kokoro-82M (Apache 2.0), fast enough for live voice chat.
  Tamil (any sentence with Tamil letters):  Indic Parler-TTS (Apache 2.0, AI4Bharat), only when
                                            SPEECH_TAMIL=1 and the model could be loaded (it is gated on
                                            Hugging Face, so it needs HF_TOKEN of an account that accepted it).

OpenAI-style API, so Photon (or anything else) can use it:
  POST /v1/audio/speech   {"input": "...", "voice": "af_heart", "tamil_voice": "Jaya", "speed": 1.0,
                           "response_format": "wav"}  ->  audio/wav (24 kHz mono)
  GET  /v1/audio/voices   ->  {"voices": [...], "tamil_voices": [...]}
  GET  /health            ->  {"ok": true, "english": true, "tamil": false, "device": "cuda", ...}

Mixed replies are read sentence by sentence: each sentence goes to the model for its script.
One request at a time on the card, so several people don't swamp it.

Settings (environment): SPEECH_HOST (0.0.0.0), SPEECH_PORT (8179), SPEECH_DEVICE (auto|cuda|cpu),
SPEECH_TAMIL (1 to load the Tamil model). No key: keep the port to the local network (the setup's firewall rule).
"""

import io
import logging
import os
import re
import threading
import time
import wave
from typing import Callable, Optional

import numpy as np

log = logging.getLogger("speech")
RATE = 24_000
MAX_CHARS = 4000

# Kokoro's voices (hexgrad/Kokoro-82M VOICES.md): the first letter is the accent (a American, b British),
# the second the voice (f female, m male). The best-rated ones first.
ENGLISH_VOICES = ["af_heart", "af_bella", "af_nicole", "am_michael", "am_fenrir", "bf_emma", "bm_george", "bm_fable"]
# Indic Parler-TTS's named speakers for Tamil (model card); Jaya is the recommended one.
TAMIL_VOICES = ["Jaya", "Kavitha"]

TAMIL = re.compile(r"[஀-௿]")
# a sentence ends at . ! ? । or a line break, keeping the mark
SENTENCE = re.compile(r"[^.!?।\n]+[.!?।]*\s*|\n+")


def is_tamil(text: str) -> bool:
    return bool(TAMIL.search(text))


def runs(text: str) -> list[tuple[str, str]]:
    """The text in runs of whole sentences of one language: [('ta', ...), ('en', ...), ...]."""
    out: list[tuple[str, str]] = []
    for m in SENTENCE.finditer(text):
        s = m.group(0)
        if not s.strip():
            continue
        lang = "ta" if is_tamil(s) else "en"
        if out and out[-1][0] == lang:
            out[-1] = (lang, out[-1][1] + s)
        else:
            out.append((lang, s))
    return [(lang, s.strip()) for lang, s in out if s.strip()]


def resample(audio: np.ndarray, rate: int, to: int = RATE) -> np.ndarray:
    if rate == to or audio.size == 0:
        return audio.astype(np.float32)
    try:
        import torch
        import torchaudio.functional as F

        return F.resample(torch.from_numpy(audio.astype(np.float32)), rate, to).numpy()
    except Exception:  # noqa: BLE001 - plain interpolation is fine for speech
        n = int(round(audio.size * to / rate))
        return np.interp(np.linspace(0, audio.size - 1, n), np.arange(audio.size), audio).astype(np.float32)


def wav_bytes(audio: np.ndarray, rate: int = RATE) -> bytes:
    pcm = (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return buf.getvalue()


# ---- the two models (each a function: text, voice, speed -> float32 audio at RATE)

Engine = Callable[[str, str, float], np.ndarray]


def pick_device(want: str) -> str:
    import torch

    if want in ("cuda", "cpu"):
        return want
    return "cuda" if torch.cuda.is_available() else "cpu"


def load_kokoro(device: str) -> Engine:
    from kokoro import KPipeline

    pipes: dict[str, KPipeline] = {}
    model = None

    def speak(text: str, voice: str, speed: float) -> np.ndarray:
        nonlocal model
        v = voice if voice in ENGLISH_VOICES or re.fullmatch(r"[a-z][fm]_[a-z]+", voice or "") else ENGLISH_VOICES[0]
        lang = v[0] if v[0] in "ab" else "a"
        if lang not in pipes:
            # both accents share one copy of the model on the card
            pipes[lang] = KPipeline(lang_code=lang, repo_id="hexgrad/Kokoro-82M", device=device, model=model if model is not None else True)
            model = pipes[lang].model
        parts = [np.asarray(a.detach().cpu() if hasattr(a, "detach") else a, dtype=np.float32) for _, _, a in pipes[lang](text, voice=v, speed=speed) if a is not None]
        return np.concatenate(parts) if parts else np.zeros(0, np.float32)

    speak("Ready.", ENGLISH_VOICES[0], 1.0)  # downloads the model and voice, and warms up the card
    return speak


def load_parler(device: str) -> Engine:
    import torch
    from parler_tts import ParlerTTSForConditionalGeneration
    from transformers import AutoTokenizer

    repo = "ai4bharat/indic-parler-tts"
    dtype = torch.bfloat16 if device == "cuda" else torch.float32
    model = ParlerTTSForConditionalGeneration.from_pretrained(repo, torch_dtype=dtype).to(device)
    tok = AutoTokenizer.from_pretrained(repo)
    desc_tok = AutoTokenizer.from_pretrained(model.config.text_encoder._name_or_path)
    rate = model.config.sampling_rate

    def speak(text: str, voice: str, speed: float) -> np.ndarray:
        who = voice if voice in TAMIL_VOICES else TAMIL_VOICES[0]
        pace = "a slightly fast pace" if speed > 1.1 else "a slow pace" if speed < 0.9 else "a moderate pace"
        description = (
            f"{who} speaks at {pace} with a clear, natural and slightly expressive voice. "
            "The recording is of very high quality, with the speaker's voice sounding clear and very close up."
        )
        d = desc_tok(description, return_tensors="pt").to(device)
        p = tok(text, return_tensors="pt").to(device)
        with torch.inference_mode():
            out = model.generate(input_ids=d.input_ids, attention_mask=d.attention_mask, prompt_input_ids=p.input_ids, prompt_attention_mask=p.attention_mask)
        return resample(out.to(torch.float32).cpu().numpy().squeeze(), rate)

    speak("வணக்கம்.", TAMIL_VOICES[0], 1.0)
    return speak


# ---- the web server


class Speech:
    """Both models behind one lock; Tamil sentences fall back to English when there's no Tamil model."""

    def __init__(self, english: Engine, tamil: Optional[Engine], device: str, tamil_error: str = ""):
        self.english = english
        self.tamil = tamil
        self.device = device
        self.tamil_error = tamil_error
        self.lock = threading.Lock()

    def speak(self, text: str, voice: str = "", tamil_voice: str = "", speed: float = 1.0) -> np.ndarray:
        gap = np.zeros(int(RATE * 0.12), np.float32)
        out: list[np.ndarray] = []
        with self.lock:
            for lang, s in runs(text):
                engine, v = (self.tamil, tamil_voice) if lang == "ta" and self.tamil else (self.english, voice)
                a = engine(s, v, speed)
                if a.size:
                    out += [a, gap]
        return np.concatenate(out[:-1]) if out else np.zeros(0, np.float32)


def make_app(speech: Speech):
    from fastapi import FastAPI, HTTPException
    from fastapi.responses import Response
    from pydantic import BaseModel, Field

    app = FastAPI(title="Photon speech server")

    class SpeechRequest(BaseModel):
        input: str = Field(max_length=MAX_CHARS * 2)
        model: str = "photon"
        voice: str = ""
        tamil_voice: str = ""
        speed: float = Field(1.0, ge=0.5, le=2.0)
        response_format: str = "wav"

    @app.get("/health")
    def health():
        return {"ok": True, "english": True, "tamil": speech.tamil is not None, "tamil_error": speech.tamil_error or None, "device": speech.device}

    @app.get("/v1/audio/voices")
    def voices():
        return {"voices": ENGLISH_VOICES, "tamil_voices": TAMIL_VOICES if speech.tamil else []}

    @app.post("/v1/audio/speech")
    def speak(req: SpeechRequest):
        text = req.input.strip()[:MAX_CHARS]
        if not text:
            raise HTTPException(400, "Nothing to say.")
        if req.response_format not in ("wav", "pcm"):
            raise HTTPException(400, "Only wav and pcm.")
        t = time.time()
        audio = speech.speak(text, req.voice, req.tamil_voice, req.speed)
        log.info("%d chars -> %.1f s of audio in %.2f s", len(text), audio.size / RATE, time.time() - t)
        if req.response_format == "pcm":
            return Response((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes(), media_type="audio/pcm")
        return Response(wav_bytes(audio), media_type="audio/wav")

    return app


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    device = pick_device(os.environ.get("SPEECH_DEVICE", "auto"))
    log.info("Loading Kokoro-82M (English) on %s", device)
    english = load_kokoro(device)
    tamil, tamil_error = None, ""
    if os.environ.get("SPEECH_TAMIL", "0") == "1":
        log.info("Loading Indic Parler-TTS (Tamil) on %s", device)
        try:
            tamil = load_parler(device)
        except Exception as e:  # noqa: BLE001 - English still works without it
            tamil_error = f"{type(e).__name__}: {e}"[:300]
            log.warning("No Tamil voice: %s", tamil_error)
    import uvicorn

    app = make_app(Speech(english, tamil, device, tamil_error))
    uvicorn.run(app, host=os.environ.get("SPEECH_HOST", "0.0.0.0"), port=int(os.environ.get("SPEECH_PORT", "8179")), log_level="info")


if __name__ == "__main__":
    main()
