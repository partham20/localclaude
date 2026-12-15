"""A small speech-to-text server for Kili (shrirajh/parakeet-tamil-kili), Tamil and Tamil-English,
that answers like OpenAI's /v1/audio/transcriptions, so Photon's "Whisper on our own server" can use it.

Run it from the parakeet-tamil-kili folder (after `uv sync --extra onnx` and downloading onnx/ to kili/onnx):

    uv run python kili_server.py --dir kili/onnx --port 8179

POST /v1/audio/transcriptions  multipart form with `file` (WAV or any soundfile format)  ->  {"text": "..."}
GET  /                          ->  ok (for health checks)
Only standard library besides Kili's own ONNX runtime. No key: keep it on the local network.
"""

import argparse
import json
import os
import tempfile
import threading
import time
from email.parser import BytesParser
from email.policy import default as email_policy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from kili.infer.onnx_run import OnnxASR, load_audio

MAX_BYTES = 50 * 1024 * 1024  # about 25 minutes of 16 kHz WAV


def form_file(content_type: str, body: bytes) -> bytes | None:
    """The bytes of the `file` field of a multipart/form-data body."""
    msg = BytesParser(policy=email_policy).parsebytes(b"Content-Type: " + content_type.encode() + b"\r\n\r\n" + body)
    for part in msg.iter_parts():
        if part.get_param("name", header="content-disposition") == "file":
            return part.get_payload(decode=True)
    return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default="kili/onnx", help="folder with Kili's ONNX export")
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8179)
    ap.add_argument("--threads", type=int, default=None, help="CPU threads for the encoder (default: all)")
    ap.add_argument("--precision", choices=["int8", "fp32"], default="int8")
    args = ap.parse_args()

    t0 = time.time()
    asr = OnnxASR(args.dir, threads=args.threads, precision=args.precision)
    lock = threading.Lock()  # one recording at a time on the model
    print(f"Kili loaded from {args.dir} ({args.precision}) in {time.time() - t0:.1f} s", flush=True)

    class Handler(BaseHTTPRequestHandler):
        def send_json(self, code: int, obj: dict) -> None:
            data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:  # noqa: N802
            body = b"ok\n"
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self) -> None:  # noqa: N802
            if self.path.split("?")[0].rstrip("/") not in ("/v1/audio/transcriptions", "/inference"):
                return self.send_json(404, {"error": {"message": "Use POST /v1/audio/transcriptions"}})
            n = int(self.headers.get("Content-Length") or 0)
            if n <= 0 or n > MAX_BYTES:
                return self.send_json(413, {"error": {"message": "No recording, or it is too big"}})
            audio_bytes = form_file(self.headers.get("Content-Type", ""), self.rfile.read(n))
            if not audio_bytes:
                return self.send_json(400, {"error": {"message": "Send the recording as the form field 'file'"}})
            fd, path = tempfile.mkstemp(suffix=".wav")
            try:
                with os.fdopen(fd, "wb") as f:
                    f.write(audio_bytes)
                t = time.time()
                audio = load_audio(path)
                with lock:
                    text = asr.transcribe(audio)
                print(f"{len(audio) / 16000:.1f} s of audio in {time.time() - t:.2f} s", flush=True)
                self.send_json(200, {"text": text})
            except Exception as e:  # a bad file must not stop the server
                self.send_json(500, {"error": {"message": f"Couldn't read that recording: {e}"}})
            finally:
                try:
                    os.remove(path)
                except OSError:
                    pass

        def log_message(self, fmt: str, *a) -> None:
            pass

    print(f"Listening on http://{args.host}:{args.port}/v1/audio/transcriptions", flush=True)
    ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
