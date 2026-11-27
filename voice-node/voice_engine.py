"""Speech engines used by the receptionist node. Runtime inference stays on this host."""
import audioop
import io
import os
from pathlib import Path
import wave

import numpy as np
import sherpa_onnx

ROOT = Path(__file__).resolve().parents[2]


def synthesizer():
    folder = Path(os.getenv("KOKORO_DIR", ROOT / ".local/local-voice/kokoro-int8-multi-lang-v1_0"))
    model = sherpa_onnx.OfflineTtsKokoroModelConfig(
        model=str(folder / "model.int8.onnx"), voices=str(folder / "voices.bin"),
        tokens=str(folder / "tokens.txt"), data_dir=str(folder / "espeak-ng-data"),
        lexicon=str(folder / "lexicon-us-en.txt"), lang="en-us",
    )
    return sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(
        model=sherpa_onnx.OfflineTtsModelConfig(kokoro=model, num_threads=4, provider="cpu")
    ))


def recognizer():
    folder = Path(os.getenv("WHISPER_DIR", ROOT / ".local/receptionist/sherpa-onnx-whisper-base.en"))
    return sherpa_onnx.OfflineRecognizer.from_whisper(
        encoder=str(folder / "base.en-encoder.int8.onnx"), decoder=str(folder / "base.en-decoder.int8.onnx"),
        tokens=str(folder / "base.en-tokens.txt"), num_threads=4, language="en",
    )


def phone_voice(tts, text, speaker):
    generated = tts.generate(text, sid=speaker, speed=1.02)
    pcm = (np.asarray(generated.samples).clip(-1, 1) * 32767).astype("<i2").tobytes()
    phone, _ = audioop.ratecv(pcm, 2, 1, generated.sample_rate, 8000, None)
    return audioop.lin2ulaw(phone, 2)


def transcribe(asr, payload):
    pcm = audioop.ulaw2lin(payload, 2)
    up, _ = audioop.ratecv(pcm, 2, 1, 8000, 16000, None)
    stream = asr.create_stream()
    stream.accept_waveform(16000, np.frombuffer(up, dtype="<i2").astype(np.float32) / 32768)
    asr.decode_stream(stream)
    return stream.result.text.strip()


def wav_bytes(ulaw):
    blob = io.BytesIO()
    with wave.open(blob, "wb") as wav:
        wav.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
        wav.writeframes(audioop.ulaw2lin(ulaw, 2))
    return blob.getvalue()
