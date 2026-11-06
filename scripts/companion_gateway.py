"""Authenticated LAN companion gateway; execution uses inherited desktop pipes."""
import argparse
import asyncio
import contextlib
import io
import json
import ipaddress
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time
from urllib.parse import urlsplit
import psutil
from PIL import ImageGrab
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, Response
import uvicorn
from companion_protocol import CompanionProtocol

protocol = CompanionProtocol()
app = FastAPI(title="FRIDAY companion", docs_url=None, redoc_url=None, openapi_url=None)
connections, background_tasks = {}, set()
desktop_bridge, desktop_heartbeat = False, 0.0
port = 18420
running_server = None
local_config_path = Path(__file__).with_name("companion-local.json")
network_status = {}


def desktop_ready():
    return desktop_bridge and time.monotonic() - desktop_heartbeat < 5


def bridge_send(message):
    if desktop_bridge:
        print(json.dumps(message, ensure_ascii=False), flush=True)


def local_ip():
    # Windows Mobile Hotspot uses a different adapter from the outbound Wi-Fi route.
    try:
        states = psutil.net_if_stats()
        for name, addresses in psutil.net_if_addrs().items():
            if not states.get(name) or not states[name].isup:
                continue
            if any(address.family == socket.AF_INET and address.address == "192.168.137.1" for address in addresses):
                return "192.168.137.1"
    except (OSError, psutil.Error):
        pass
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as connection:
        try:
            connection.connect(("8.8.8.8", 80))
            return connection.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def local_config():
    try:
        value = json.loads(local_config_path.read_text(encoding="utf-8-sig"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def tailscale_json(*arguments):
    binary = shutil.which("tailscale")
    if not binary:
        installed = Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "Tailscale/tailscale.exe"
        if not installed.is_file():
            raise RuntimeError("Tailscale is not installed. Install and connect it on the PC and phone for remote access.")
        binary = str(installed)
    try:
        result = subprocess.run([binary, *arguments], capture_output=True, text=True,
            encoding="utf-8", timeout=2, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.TimeoutExpired) as error:
        raise RuntimeError("Tailscale did not respond. Check that it is running and connected.") from error
    if result.returncode:
        raise RuntimeError((result.stderr or "Could not read Tailscale status.").strip()[:400])
    try:
        value = json.loads(result.stdout)
        if not isinstance(value, dict):
            raise ValueError("Invalid status")
        return value
    except ValueError as error:
        raise RuntimeError("Tailscale returned unreadable status.") from error


def discover_addresses():
    local = f"http://{local_ip()}:{port}"
    addresses = {"address": local, "localAddress": local, "tailscaleAddress": None,
        "tailscaleHttpsAddress": None, "tailscaleMessage": ""}
    try:
        state = tailscale_json("status", "--json", "--peers=false")
        if state.get("BackendState") != "Running":
            addresses["tailscaleMessage"] = "Connect Tailscale on this PC and the phone to use remote access."
            return addresses
        own = state.get("Self") or {}
        for raw in state.get("TailscaleIPs", own.get("TailscaleIPs", [])):
            try:
                ip = ipaddress.ip_address(raw)
                if isinstance(ip, ipaddress.IPv4Address) and ip in ipaddress.ip_network("100.64.0.0/10"):
                    addresses["tailscaleAddress"] = f"http://{ip}:{port}"
                    break
            except ValueError:
                continue
        addresses["tailscaleMessage"] = "Both devices must be connected to your private Tailscale network. Keep this PC awake with FRIDAY running."
        dns = str(own.get("DNSName", "")).rstrip(".")
        serve = tailscale_json("serve", "status", "--json")
        proxy = serve.get("Web", {}).get(f"{dns}:443", {}).get("Handlers", {}).get("/", {}).get("Proxy")
        public = serve.get("AllowFunnel", {}).get(f"{dns}:443", False)
        if dns.endswith(".ts.net") and not public and proxy in (f"http://127.0.0.1:{port}", f"http://localhost:{port}"):
            addresses["tailscaleHttpsAddress"] = f"https://{dns}"
        elif addresses["tailscaleAddress"]:
            addresses["tailscaleMessage"] += " Private HTTPS is not configured for the companion; the Tailscale IP works over its encrypted connection."
    except RuntimeError as error:
        addresses["tailscaleMessage"] = f"Could not check Tailscale: {error}"
    addresses["address"] = addresses["tailscaleHttpsAddress"] or addresses["tailscaleAddress"] or local
    return addresses


def connection_address():
    return discover_addresses()["address"]


async def refresh_network():
    global network_status
    while True:
        network_status = await asyncio.to_thread(discover_addresses)
        notify_status()
        await asyncio.sleep(15)


def notify_status():
    addresses = network_status or {"address": f"http://{local_ip()}:{port}", "localAddress": f"http://{local_ip()}:{port}",
        "tailscaleAddress": None, "tailscaleHttpsAddress": None, "tailscaleMessage": "Checking Tailscale…"}
    bridge_send({"type": "status", "payload": {"pin": protocol.pin,
        "pinExpiresAt": protocol.pin_expires, "devices": protocol.public_devices(),
        **addresses}})


def authenticated(authorization):
    try:
        return protocol.authenticate(authorization)
    except ValueError as error:
        raise HTTPException(401, str(error)) from error


async def body(request):
    raw = await request.body()
    if len(raw) > 8192:
        raise HTTPException(413, "Request is too large.")
    try:
        value = json.loads(raw)
        if not isinstance(value, dict):
            raise ValueError()
        return value
    except (ValueError, UnicodeDecodeError) as error:
        raise HTTPException(400, "Use a valid request object.") from error


async def send(key, message):
    websocket = connections.get(key)
    if websocket:
        try:
            await websocket.send_json(message)
        except (RuntimeError, WebSocketDisconnect, OSError):
            if connections.get(key) is websocket:
                connections.pop(key, None)


async def snapshot(key, device):
    await send(key, {"type": "snapshot", "payload": device["session"] or
        {"requestId": None, "busy": False, "confirmation": None, "utterance": {}}})


@app.get("/", response_class=HTMLResponse)
async def landing():
    return "<html><title>FRIDAY companion</title><body><h1>FRIDAY companion</h1><p>Open Companion in FRIDAY's Windows settings for the pairing code.</p></body></html>"


@app.api_route("/download/app.apk", methods=["GET", "HEAD"])
async def download():
    apk = Path(__file__).resolve().parent.parent / "android-client/app/build/outputs/apk/debug/app-debug.apk"
    configured = local_config().get("apkPath")
    if isinstance(configured, str) and Path(configured).suffix.lower() == ".apk":
        apk = Path(configured)
    if not apk.is_file():
        raise HTTPException(404, "Build the companion APK first.")
    return FileResponse(apk, filename="friday-companion.apk", media_type="application/vnd.android.package-archive")


@app.post("/api/pair")
async def pair(request: Request):
    data = await body(request)
    await prune_devices()
    try:
        token, _ = protocol.pair(data.get("pin", ""), data.get("deviceName", "Android phone"),
            request.client.host if request.client else "unknown")
    except ValueError as error:
        raise HTTPException(429 if "attempts" in str(error) else 403, str(error)) from error
    notify_status()
    return {"success": True, "token": token}


@app.delete("/api/device")
async def unpair(request: Request):
    key, device = authenticated(request.headers.get("authorization"))
    protocol.revoke(device["id"])
    bridge_send({"type": "revoke", "device_id": device["id"]})
    websocket = connections.pop(key, None)
    if websocket:
        await websocket.close(1008, "Device revoked")
    notify_status()
    return {"revoked": True}


def capture_screen():
    image = ImageGrab.grab()
    image.thumbnail((960, 640))
    output = io.BytesIO()
    image.convert("RGB").save(output, format="JPEG", quality=75)
    return output.getvalue()


@app.get("/api/screen")
async def screen(request: Request):
    authenticated(request.headers.get("authorization"))
    try:
        image = await asyncio.to_thread(capture_screen)
    except Exception as error:
        raise HTTPException(503, "Desktop preview is unavailable.") from error
    return Response(image, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.websocket("/api/ws")
async def socket_connection(websocket: WebSocket):
    if websocket.headers.get("origin"):
        await websocket.close(1008, "Use the paired companion app")
        return
    try:
        key, device = protocol.authenticate(websocket.headers.get("authorization"))
    except ValueError:
        await websocket.close(1008, "Pairing required")
        return
    previous = connections.get(key)
    if previous:
        await previous.close(1000, "Companion reconnected")
    await websocket.accept()
    connections[key] = websocket
    await snapshot(key, device)
    try:
        while True:
            raw = await websocket.receive_text()
            request_id = None
            if len(raw) > 8192:
                await websocket.close(1009, "Request too large")
                return
            try:
                protocol.authenticate(websocket.headers.get("authorization"))
                message = json.loads(raw)
                kind = message.get("type")
                request_id = message.get("requestId")
                if kind == "ping":
                    await send(key, {"type": "pong"})
                    continue
                if not desktop_ready():
                    raise ValueError("FRIDAY's desktop executor is unavailable. Open Companion in Windows settings.")
                if kind == "query":
                    if protocol.begin(device, request_id, message.get("query")):
                        bridge_send({"type": "query", "device_id": device["id"], "request_id": request_id,
                            "query": message["query"].strip()})
                    await snapshot(key, device)
                elif kind in ("confirm", "cancel", "undo"):
                    protocol.control(device, request_id, kind, message.get("confirmationId"),
                        message.get("confirmation"), message.get("receiptId"))
                    bridge_send({"type": kind, "device_id": device["id"], "request_id": request_id,
                        "confirmation_id": message.get("confirmationId"), "confirmation": message.get("confirmation"),
                        "receipt_id": message.get("receiptId")})
                else:
                    raise ValueError("Unsupported companion request.")
            except (ValueError, TypeError, AttributeError) as error:
                await send(key, {"type": "error", "payload": {"message": str(error), "requestId": request_id}})
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        if connections.get(key) is websocket:
            connections.pop(key, None)


async def read_desktop():
    global desktop_heartbeat
    while True:
        line = await asyncio.to_thread(sys.stdin.readline)
        if not line:
            desktop_heartbeat = 0
            if running_server is not None:
                running_server.should_exit = True
            return
        try:
            message = json.loads(line)
            kind = message.get("type")
            if kind == "heartbeat":
                desktop_heartbeat = time.monotonic()
            elif kind == "rotate_pin":
                protocol.rotate_pin()
                notify_status()
            elif kind == "revoke":
                key = protocol.revoke(message.get("device_id"))
                websocket = connections.pop(key, None)
                if websocket:
                    await websocket.close(1008, "Device revoked on Windows")
                notify_status()
            elif kind in ("run_event", "undo_result", "error"):
                for key, device in list(protocol.devices.items()):
                    if device["id"] != message.get("device_id"):
                        continue
                    if kind == "error":
                        await send(key, {"type": "error", "payload": {"message": message.get("error", "Request failed"), "requestId": message.get("request_id")}})
                    elif protocol.event(device, message.get("request_id"), message.get("payload", {}), undo=kind == "undo_result"):
                        await snapshot(key, device)
        except (ValueError, TypeError, KeyError):
            print("Invalid desktop bridge message", file=sys.stderr)


async def prune_devices():
    expired = protocol.prune()
    for key, device in expired:
        bridge_send({"type": "revoke", "device_id": device["id"]})
        websocket = connections.pop(key, None)
        if websocket:
            await websocket.close(1008, "Pairing expired")
    if expired:
        notify_status()


async def telemetry():
    while True:
        await prune_devices()
        payload = {"cpuUsage": psutil.cpu_percent(), "memoryUsage": psutil.virtual_memory().percent,
            "desktopReady": desktop_ready(), "networkIp": local_ip(), "state": "idle"}
        for key, websocket in list(connections.items()):
            if key not in protocol.devices:
                connections.pop(key, None)
                await websocket.close(1008, "Pairing expired")
            else:
                await send(key, {"type": "telemetry", "payload": payload})
        await asyncio.sleep(2)


@app.on_event("startup")
async def startup():
    for coroutine in ([read_desktop(), telemetry(), refresh_network()] if desktop_bridge else [telemetry(), refresh_network()]):
        background_tasks.add(asyncio.create_task(coroutine))
    notify_status()
    if not desktop_bridge:
        print(f"Pairing code (5 minutes): {protocol.pin}. Commands require FRIDAY's managed gateway.", file=sys.stderr)


@app.on_event("shutdown")
async def shutdown():
    for task in background_tasks:
        task.cancel()
    for task in background_tasks:
        with contextlib.suppress(asyncio.CancelledError):
            await task


def main():
    global desktop_bridge, port, running_server
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18420)
    parser.add_argument("--desktop-bridge", action="store_true")
    args = parser.parse_args()
    desktop_bridge, port = args.desktop_bridge, args.port
    if desktop_bridge:
        # Rust reads/writes UTF-8; Windows otherwise gives Python cp1252 pipes.
        sys.stdin.reconfigure(encoding="utf-8")
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    running_server = uvicorn.Server(uvicorn.Config(app, host=args.host, port=port, access_log=False))
    running_server.run()
