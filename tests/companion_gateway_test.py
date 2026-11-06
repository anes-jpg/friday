"""Exercise authenticated HTTP/WebSockets and the actual inherited-pipe transport."""
import io
import json
import os
from pathlib import Path
import queue
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import companion_gateway as gateway
from companion_protocol import CompanionProtocol
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
import httpx
from websockets.sync.client import connect


class GatewayTests(unittest.TestCase):
    def setUp(self):
        self.tailscale = patch.object(gateway, "tailscale_json", return_value={"BackendState":"Stopped"})
        self.tailscale.start()
        self.addCleanup(self.tailscale.stop)
        gateway.network_status = {}
        gateway.protocol = CompanionProtocol()
        gateway.connections.clear()
        gateway.background_tasks.clear()
        gateway.desktop_bridge = False
        self.client = TestClient(gateway.app).__enter__()
        self.messages = []
        self.bridge = patch.object(gateway, "bridge_send", self.messages.append)
        self.bridge.start()

    def tearDown(self):
        gateway.desktop_bridge = False
        self.client.__exit__(None, None, None)
        self.bridge.stop()

    def pair(self):
        response = self.client.post("/api/pair", json={"pin": gateway.protocol.pin, "deviceName": "Test phone"})
        self.assertEqual(200, response.status_code)
        return {"Authorization": "Bearer " + response.json()["token"]}

    def ready(self):
        gateway.desktop_bridge = True
        gateway.desktop_heartbeat = time.monotonic()

    def desktop(self, message):
        with patch.object(sys, "stdin", io.StringIO(json.dumps(message) + "\n")):
            self.client.portal.call(gateway.read_desktop)

    def test_public_page_has_no_pairing_secret_and_screen_requires_authentication(self):
        self.assertNotIn(gateway.protocol.pin, self.client.get("/").text)
        with patch.object(gateway, "capture_screen", return_value=b"preview") as capture:
            for headers in ({}, {"Authorization": "Bearer unknown"}):
                self.assertEqual(401, self.client.get("/api/screen", headers=headers).status_code)
            capture.assert_not_called()
            headers = self.pair()
            response = self.client.get("/api/screen", headers=headers)
            self.assertEqual(b"preview", response.content)
            self.assertEqual("no-store", response.headers["cache-control"])
            self.assertEqual(200, self.client.delete("/api/device", headers=headers).status_code)
            self.assertEqual(401, self.client.get("/api/screen", headers=headers).status_code)

    def test_socket_rejects_unpaired_clients_and_browser_origins(self):
        for headers in ({}, {"Authorization": "Bearer unknown"}, {**self.pair(), "Origin": "https://example.com"}):
            with self.assertRaises(WebSocketDisconnect):
                with self.client.websocket_connect("/api/ws", headers=headers):
                    self.fail("Untrusted socket was accepted")

    def test_deployed_gateway_downloads_the_configured_companion_apk(self):
        with tempfile.TemporaryDirectory() as directory:
            apk = Path(directory) / "app-debug.apk"
            apk.write_bytes(b"companion package")
            with patch.object(gateway, "local_config", return_value={"apkPath": str(apk)}):
                response = self.client.get("/download/app.apk")
                self.assertEqual(200, response.status_code)
                self.assertEqual(b"companion package", response.content)
                self.assertIn("friday-companion.apk", response.headers["content-disposition"])
                self.assertEqual(200, self.client.head("/download/app.apk").status_code)

    def test_unavailable_executor_does_not_create_a_success_or_queue(self):
        with self.client.websocket_connect("/api/ws", headers=self.pair()) as ws:
            self.assertFalse(ws.receive_json()["payload"]["busy"])
            ws.send_json({"type": "query", "requestId": "00000000-0000-4000-8000-000000000001", "query": "Read the desktop"})
            self.assertEqual("error", ws.receive_json()["type"])
            self.assertFalse(any(m["type"] == "query" for m in self.messages))

    def test_query_approval_completion_and_reconnect_are_routed_by_request(self):
        headers = self.pair()
        request = "00000000-0000-4000-8000-000000000001"
        with self.client.websocket_connect("/api/ws", headers=headers) as ws:
            ws.receive_json()
            self.ready()
            ws.send_json({"type": "query", "requestId": request, "query": "Write a file"})
            self.assertTrue(ws.receive_json()["payload"]["busy"])
            query = next(m for m in self.messages if m["type"] == "query")
            self.desktop({"type": "run_event", "device_id": query["device_id"], "request_id": request,
                "payload": {"sequence": 1, "status": "awaiting_confirmation", "detail": {"plan": {
                    "id": "approval", "tier": "Red", "heard": "Write a file", "diff": "Full diff", "steps": []}}}})
            self.assertEqual("Full diff", ws.receive_json()["payload"]["confirmation"]["details"])
            self.ready()
            ws.send_json({"type": "confirm", "requestId": request, "confirmationId": "approval", "confirmation": "go ahead"})
            self.assertEqual("error", ws.receive_json()["type"])
            ws.send_json({"type": "confirm", "requestId": request, "confirmationId": "approval", "confirmation": "confirm"})
            # Processing the desktop result also confirms the preceding socket message was consumed.
            self.desktop({"type": "run_event", "device_id": query["device_id"], "request_id": request,
                "payload": {"sequence": 2, "status": "completed", "detail": {"say": "Saved file", "undo_receipt": "receipt"}}})
            self.assertEqual("receipt", ws.receive_json()["payload"]["utterance"]["result"]["actionId"])
        with self.client.websocket_connect("/api/ws", headers=headers) as ws:
            snapshot = ws.receive_json()["payload"]
            self.assertFalse(snapshot["busy"])
            self.assertEqual("Saved file", snapshot["utterance"]["result"]["summary"])


class LivePipeTests(unittest.TestCase):
    def test_managed_gateway_uses_real_uvicorn_socket_and_private_process_pipes(self):
        with socket.socket() as available:
            available.bind(("127.0.0.1", 0))
            port = available.getsockname()[1]
        process = subprocess.Popen([sys.executable, "-u", "scripts/remote_gateway.py", "--desktop-bridge", "--port", str(port)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            env={**os.environ, "PYTHONIOENCODING": "cp1252"},
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
        output = queue.Queue()
        threading.Thread(target=lambda: [output.put(line) for line in process.stdout], daemon=True).start()
        try:
            # Rust reads UTF-8 even when Windows gives Python legacy-encoded pipes.
            status = json.loads(output.get(timeout=15).decode("utf-8"))["payload"]
            base = f"http://127.0.0.1:{port}"
            with httpx.Client(base_url=base, trust_env=False, timeout=2) as http:
                for _ in range(40):
                    try:
                        response = http.post("/api/pair", json={"pin": status["pin"]})
                        break
                    except httpx.ConnectError:
                        time.sleep(.05)
                else:
                    self.fail("Gateway never bound its listening port")
                self.assertEqual(200, response.status_code)
                headers = {"Authorization": "Bearer " + response.json()["token"]}
                process.stdin.write(b'{"type":"heartbeat"}\n'); process.stdin.flush()
                with connect(base.replace("http:", "ws:") + "/api/ws", additional_headers=headers, open_timeout=5) as ws:
                    self.assertEqual("snapshot", json.loads(ws.recv(timeout=5))["type"])
                    request = "00000000-0000-4000-8000-000000000001"
                    query = "Read the caf\u00e9 notes \u2014 \u6587\u4ef6"
                    ws.send(json.dumps({"type": "query", "requestId": request, "query": query}))
                    for _ in range(5):
                        message = json.loads(output.get(timeout=5).decode("utf-8"))
                        if message["type"] == "query": break
                    self.assertEqual(request, message["request_id"])
                    self.assertEqual(query, message["query"])
                    summary = "Saved caf\u00e9 notes \u2014 \u6587\u4ef6 \u2705"
                    process.stdin.write(json.dumps({"type":"run_event", "device_id":message["device_id"], "request_id":request,
                        "payload":{"sequence":1,"status":"completed","detail":{"say":summary}}}, ensure_ascii=False).encode("utf-8") + b"\n")
                    process.stdin.flush()
                    for _ in range(5):
                        update = json.loads(ws.recv(timeout=5))
                        if update["type"] == "snapshot" and not update["payload"]["busy"]: break
                    self.assertEqual(summary, update["payload"]["utterance"]["result"]["summary"])
            process.stdin.close()
            process.stdin = None
            self.assertEqual(0, process.wait(timeout=5), "Gateway must exit when the desktop pipe closes")
        finally:
            if process.poll() is None:
                process.kill()
            process.communicate(timeout=5)


if __name__ == "__main__":
    unittest.main()
