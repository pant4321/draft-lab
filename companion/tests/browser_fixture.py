"""Serve a fake League draft to the local Vite preview for browser QA."""
import argparse
import json
from pathlib import Path
import threading
from urllib.parse import urlencode

from companion.app import BridgeHandler, BridgeServer, State


PREVIEW_ORIGIN = 'http://127.0.0.1:8765'


class FixtureHandler(BridgeHandler):
    def host_allowed(self):
        origin = self.headers.get('Origin', self.server.origin)
        return origin in (self.server.origin, PREVIEW_ORIGIN) and super().host_allowed()


class FixtureServer(BridgeServer):
    def __init__(self, state, stop):
        super().__init__(('127.0.0.1', 0), state, stop)
        self.RequestHandlerClass = FixtureHandler
        self.paired_tokens[PREVIEW_ORIGIN] = self.session_token

    @property
    def launch_url(self):
        fragment = urlencode({'companion': self.session_token, 'port': self.server_port})
        return f'{PREVIEW_ORIGIN}/#{fragment}'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('snapshot', type=Path)
    parser.add_argument('ready', type=Path)
    args = parser.parse_args()
    stop, state = threading.Event(), State()
    server = FixtureServer(state, stop)
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()
    args.ready.write_text(json.dumps({'url': server.launch_url}), encoding='utf-8')
    try:
        while not stop.is_set():
            if args.snapshot.is_file():
                try:
                    state.publish('champ_select', 'Test draft connection', json.loads(args.snapshot.read_text(encoding='utf-8')))
                except ValueError:
                    pass
            stop.wait(.25)
    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()
