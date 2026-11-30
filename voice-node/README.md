# Private receptionist node

The AI receptionist runs its speech and text models on the server side. The web desk uses the speech worker for English Whisper recognition and Kokoro synthesis, and Ollama for grounded field extraction and question wording. During development all three services can run on one computer. The optional Twilio employee call desk has its own routing.

From the submission root, with Python 3.12, Node.js and Ollama installed, choose a model directory outside the submission. Run these setup commands once.

```sh
export FOLIO_MODELS="$HOME/.local/share/folio-models"
mkdir -p "$FOLIO_MODELS"
python3.12 -m venv "$FOLIO_MODELS/venv"
"$FOLIO_MODELS/venv/bin/pip" install sherpa-onnx==1.12.26 numpy
curl -fL https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-base.en.tar.bz2 -o "$FOLIO_MODELS/whisper.tar.bz2"
tar -xjf "$FOLIO_MODELS/whisper.tar.bz2" -C "$FOLIO_MODELS"
curl -fL https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_0.tar.bz2 -o "$FOLIO_MODELS/kokoro.tar.bz2"
tar -xjf "$FOLIO_MODELS/kokoro.tar.bz2" -C "$FOLIO_MODELS"
curl -fL https://huggingface.co/ggml-org/gemma-3-1b-it-GGUF/resolve/main/gemma-3-1b-it-Q4_K_M.gguf -o "$FOLIO_MODELS/gemma.gguf"
echo 'FROM ./gemma.gguf' > "$FOLIO_MODELS/Modelfile"
```

In one terminal start Ollama with `OLLAMA_NO_CLOUD=1 OLLAMA_HOST=127.0.0.1:11504 ollama serve`. In the setup shell, import the downloaded weights once and start the worker.

```sh
OLLAMA_HOST=127.0.0.1:11504 ollama create folio-gemma -f "$FOLIO_MODELS/Modelfile"
WHISPER_DIR="$FOLIO_MODELS/sherpa-onnx-whisper-base.en" KOKORO_DIR="$FOLIO_MODELS/kokoro-int8-multi-lang-v1_0" "$FOLIO_MODELS/venv/bin/python" voice-node/server.py
```

Start the web desk as described in the submission README. The desk defaults to the speech worker at port 4186 and the folio-gemma model at port 11504. Override these with `RECEPTION_SPEECH_ORIGIN`, `RECEPTION_MODEL` and `OLLAMA_ORIGIN` on the desk process if needed. The worker binds to loopback and supports `VOICE_NODE_PORT`.

Select **Call desk → Simulation → AI answers**, choose **New case** or an existing folder, then **Start AI call**. The simulated caller answers the question actually asked, using synthetic audio. For an unscripted answer, select **Type my own spoken replies** before starting. The server transcribes those synthesized replies through the same pipeline. Watch the form update, then check the saved folder and follow-up list. For example, a customer can volunteer their name and neighborhood together or decline to give a budget.
