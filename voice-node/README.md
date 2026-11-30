# Receptionist speech output

For AI-answered calls, Chrome’s Gemini Nano returns a transcript and proposed intake fields from each caller audio segment in one prompt. Wendy validates the fields and updates the live work order. The local Kokoro worker synthesizes the spoken replies. Configure the Firebase web app and Chrome model as described in the [submission guide](../README.md).

From the submission root, with Python 3.12 installed, set up the speech worker once.

```sh
export FOLIO_MODELS="$HOME/.local/share/folio-models"
mkdir -p "$FOLIO_MODELS"
python3.12 -m venv "$FOLIO_MODELS/venv"
"$FOLIO_MODELS/venv/bin/pip" install sherpa-onnx==1.12.26 numpy
curl -fL https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_0.tar.bz2 -o "$FOLIO_MODELS/kokoro.tar.bz2"
tar -xjf "$FOLIO_MODELS/kokoro.tar.bz2" -C "$FOLIO_MODELS"
```

Start the worker before answering a call.

```sh
KOKORO_DIR="$FOLIO_MODELS/kokoro-int8-multi-lang-v1_0" "$FOLIO_MODELS/venv/bin/python" voice-node/server.py
```

The worker binds to loopback port 4186. Override its port with `VOICE_NODE_PORT` and set the corresponding `RECEPTION_SPEECH_ORIGIN` on the desk server.

On a fresh Chrome profile, open **Call desk → Phone call** and select **Prepare Gemini Nano** if offered. Wait for the model before dialing.

Select **Call desk → Simulation → AI answers**, choose **New case** or an existing folder, then **Start AI call**. The simulated caller answers the question actually asked, using synthetic audio. For an unscripted answer, select **Type my own spoken replies** before starting. Chrome transcribes these replies through the same Nano pipeline as live calls. Watch the form update, then check the saved folder and follow-up list. For example, a customer can volunteer their name and neighborhood together or decline to give a budget.
