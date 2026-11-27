"""Loopback speech worker for the web desk. Audio is mono 8 kHz G.711 mu-law."""
import base64
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os

from voice_engine import phone_voice, recognizer, synthesizer, transcribe


class Voice(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        try:
            length = int(self.headers.get('Content-Length', 0))
            if not 0 < length <= 400_000:
                return self.send_error(413)
            payload = json.loads(self.rfile.read(length))
            if self.path == '/listen':
                audio = base64.b64decode(payload['audio'], validate=True)
                if not 0 < len(audio) <= 240_000:
                    return self.send_error(400)
                result = {'heard': transcribe(asr, audio)}
            elif self.path == '/speak':
                text = payload['text']
                if not isinstance(text, str) or not 0 < len(text) <= 500:
                    return self.send_error(400)
                audio = phone_voice(tts, text, 16 if payload.get('caller') else 3)
                result = {'audio': base64.b64encode(audio).decode()}
            else:
                return self.send_error(404)
            body = json.dumps(result).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (ValueError, TypeError, KeyError):
            self.send_error(400)


if __name__ == '__main__':
    asr, tts = recognizer(), synthesizer()
    port = int(os.getenv('VOICE_NODE_PORT', '4186'))
    print(f'Voice node listening on loopback port {port}', flush=True)
    HTTPServer(('127.0.0.1', port), Voice).serve_forever()
