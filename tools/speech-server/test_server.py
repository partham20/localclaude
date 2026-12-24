"""Checks the speech server without the models: python -m pytest tools/speech-server (needs fastapi, httpx, numpy)."""

import io
import wave

import numpy as np
from fastapi.testclient import TestClient

from server import RATE, Speech, make_app, runs


def fake(tag: list):
    def speak(text, voice, speed):
        tag.append((text, voice, speed))
        return np.full(int(RATE * 0.5), 0.1, np.float32)

    return speak


def test_runs_split_by_script():
    text = "Hello there. நான் நல்லா இருக்கேன். Okay, see you!\n\nமீண்டும் பார்க்கலாம்."
    assert runs(text) == [("en", "Hello there."), ("ta", "நான் நல்லா இருக்கேன்."), ("en", "Okay, see you!"), ("ta", "மீண்டும் பார்க்கலாம்.")]
    # code-switched: a Tamil sentence with English words stays Tamil
    assert runs("Build pass ஆயிடுச்சு டா. Next step deploy.") == [("ta", "Build pass ஆயிடுச்சு டா."), ("en", "Next step deploy.")]
    assert runs("  \n ") == []


def test_speech_routes_and_falls_back():
    en, ta = [], []
    s = Speech(fake(en), fake(ta), "cpu")
    audio = s.speak("Hi. வணக்கம். Bye.", "am_michael", "Kavitha", 1.15)
    assert [t for t, *_ in en] == ["Hi.", "Bye."] and en[0][1:] == ("am_michael", 1.15)
    assert ta == [("வணக்கம்.", "Kavitha", 1.15)]
    assert audio.size > RATE * 1.5
    # no Tamil model: Kokoro reads it (badly) rather than dropping it
    en2 = []
    Speech(fake(en2), None, "cpu").speak("வணக்கம்.", "", "", 1)
    assert en2[0][0] == "வணக்கம்."


def test_api():
    s = Speech(fake([]), None, "cpu", "gated")
    c = TestClient(make_app(s))
    h = c.get("/health").json()
    assert h["ok"] and h["english"] and not h["tamil"] and h["tamil_error"] == "gated"
    r = c.post("/v1/audio/speech", json={"input": "Hello there.", "voice": "af_heart"})
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav"
    with wave.open(io.BytesIO(r.content)) as w:
        assert w.getframerate() == RATE and w.getnchannels() == 1 and w.getnframes() > 0
    assert c.post("/v1/audio/speech", json={"input": "  "}).status_code == 400
    assert c.post("/v1/audio/speech", json={"input": "x", "speed": 5}).status_code == 422
    assert c.get("/v1/audio/voices").json()["tamil_voices"] == []


def test_malayalam():
    text = "Hello. ഞാൻ സുഖമായിരിക്കുന്നു. நான் நல்லா இருக்கேன்."
    assert runs(text) == [("en", "Hello."), ("ml", "ഞാൻ സുഖമായിരിക്കുന്നു."), ("ta", "நான் நல்லா இருக்கேன்.")]
    en, indic = [], []
    s = Speech(fake(en), fake(indic), "cpu")
    s.speak(text, "af_heart", "Kavitha", 1, "Harish")
    assert [(t, v) for t, v, _ in indic] == [("ഞാൻ സുഖമായിരിക്കുന്നു.", "Harish"), ("நான் நல்லா இருக்கேன்.", "Kavitha")]
    # a Tamil speaker never reads Malayalam: it gets Malayalam's first speaker
    indic.clear()
    s.speak("ശരി.", "", "Jaya", 1, "Jaya")
    assert indic[0][1] == "Anjali"
    c = TestClient(make_app(s))
    assert c.get("/health").json()["malayalam"] is True
    assert c.get("/v1/audio/voices").json()["malayalam_voices"] == ["Anjali", "Harish"]
    assert c.post("/v1/audio/speech", json={"input": "ശരി.", "malayalam_voice": "Harish"}).status_code == 200
    assert indic[-1][1] == "Harish"


def test_health_names_the_service_and_card():
    c = TestClient(make_app(Speech(fake([]), None, "cuda", gpu="NVIDIA RTX A2000 12GB", tamil_wanted=True, tamil_error="GatedRepoError: 401")))
    h = c.get("/health").json()
    assert h["service"] == "photon-speech" and h["device"] == "cuda" and h["gpu"] == "NVIDIA RTX A2000 12GB"
    assert h["tamil"] is False and h["tamil_wanted"] is True and h["tamil_error"].startswith("GatedRepoError")


def test_port_in_use_is_named():
    import socket

    from server import port_problem

    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    s.listen(1)
    try:
        assert "already in use" in port_problem("127.0.0.1", s.getsockname()[1])
    finally:
        s.close()
