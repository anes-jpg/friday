"""Session-only companion credentials and request ownership; no desktop actions."""
import hashlib
import secrets
import time
import uuid


class CompanionProtocol:
    def __init__(self, clock=time.time):
        self.clock, self.devices, self.attempts = clock, {}, {}
        self.rotate_pin()

    def rotate_pin(self):
        self.pin = f"{secrets.randbelow(1_000_000):06d}"
        self.pin_expires = self.clock() + 300

    def pair(self, pin, name, peer):
        now = self.clock()
        count, until = self.attempts.get(peer, (0, now + 60))
        if now >= until:
            count, until = 0, now + 60
        if count >= 5:
            raise ValueError("Too many pairing attempts. Wait one minute.")
        self.attempts[peer] = (count + 1, until)
        if now >= self.pin_expires or not secrets.compare_digest(str(pin), self.pin):
            raise ValueError("Pairing code is incorrect or expired. Check FRIDAY on Windows.")
        self.prune()
        if len(self.devices) >= 4:
            raise ValueError("Four phones are paired. Revoke a device on Windows first.")
        token = secrets.token_urlsafe(32)
        device = {"id": str(uuid.uuid4()), "name": str(name)[:80] or "Android phone",
                  "expiresAt": now + 86400, "session": None, "seen": set()}
        self.devices[self.key(token)] = device
        self.rotate_pin()
        return token, device

    @staticmethod
    def key(token):
        return hashlib.sha256(token.encode()).hexdigest()

    def authenticate(self, authorization):
        if not authorization or not authorization.startswith("Bearer "):
            raise ValueError("Pair this phone with FRIDAY on Windows.")
        key = self.key(authorization[7:])
        device = self.devices.get(key)
        if device is None or device["expiresAt"] <= self.clock():
            raise ValueError("Pairing expired or was revoked. Pair again on Windows.")
        return key, device

    def prune(self):
        expired = []
        for key, device in list(self.devices.items()):
            if device["expiresAt"] <= self.clock():
                expired.append((key, device))
                del self.devices[key]
        for peer, (_, until) in list(self.attempts.items()):
            if until <= self.clock():
                del self.attempts[peer]
        return expired

    def public_devices(self):
        return [{"id": d["id"], "name": d["name"], "expiresAt": d["expiresAt"]}
                for d in self.devices.values() if d["expiresAt"] > self.clock()]

    def revoke(self, device_id):
        for key, device in list(self.devices.items()):
            if device["id"] == device_id:
                del self.devices[key]
                return key
        return None

    def begin(self, device, request_id, text):
        try:
            uuid.UUID(request_id)
        except (ValueError, TypeError, AttributeError) as error:
            raise ValueError("Invalid request identifier.") from error
        if not isinstance(text, str) or not text.strip() or len(text) > 4000:
            raise ValueError("Use an instruction between 1 and 4,000 characters.")
        session = device["session"]
        if request_id in device["seen"]:
            if session and session["requestId"] == request_id:
                return False
            raise ValueError("That request was already submitted; it will not run again.")
        if session and session["busy"]:
            raise ValueError("Finish or cancel the current desktop request first.")
        if len(device["seen"]) >= 256:
            raise ValueError("Pair again to start a new companion session.")
        device["seen"].add(request_id)
        started = int(self.clock() * 1000)
        device["session"] = {"requestId": request_id, "busy": True, "confirmation": None,
            "startedAtMs": started,
            "sequence": 0, "terminal": False,
            "utterance": {"heard": {"transcript": text.strip(), "isFinal": True}, "plan": [],
                "doing": {"activeStep": "Queued on desktop", "startedAtMs": started, "elapsedMs": 0}, "result": None}}
        return True

    def control(self, device, request_id, action, confirmation_id=None, confirmation=None, receipt=None):
        session = device["session"]
        if not session or session["requestId"] != request_id:
            raise ValueError("This request belongs to another or an earlier session.")
        if action == "confirm":
            plan = session["confirmation"]
            if not plan or plan["id"] != confirmation_id:
                raise ValueError("That approval is no longer active.")
            if plan.get("expiresAtMs") and plan["expiresAtMs"] <= self.clock() * 1000:
                raise ValueError("Approval expired. Ask FRIDAY for a new preview.")
            expected = "confirm" if plan["tier"] == "red" else "go ahead"
            if confirmation != expected:
                raise ValueError(f"Enter {expected} to approve this plan.")
        elif action == "undo":
            result = session["utterance"].get("result") or {}
            if session["busy"] or not receipt or result.get("actionId") != receipt or not result.get("isReversible"):
                raise ValueError("No matching undo receipt is available for this request.")
        elif action != "cancel":
            raise ValueError("Unsupported companion action.")

    def event(self, device, request_id, payload, undo=False):
        session = device["session"]
        if not session or session["requestId"] != request_id:
            return False
        sequence = payload.get("sequence")
        if undo:
            if not session["terminal"]:
                return False
        else:
            if session["terminal"] or (sequence is not None and sequence <= session["sequence"]):
                return False
            if sequence is not None:
                session["sequence"] = sequence
        utterance = session["utterance"]
        status, detail = payload.get("status"), payload.get("detail", {})
        if status in ("completed", "failed", "cancelled", "interrupted"):
            session["terminal"] = True
            session["busy"], session["confirmation"], utterance["doing"] = False, None, None
            receipt = detail.get("undo_receipt")
            utterance["result"] = {"summary": detail.get("say") or detail.get("error") or detail.get("message") or status.title(),
                "details": detail.get("show"), "isReversible": status == "completed" and bool(receipt),
                "actionId": receipt, "timestampMs": payload.get("timestamp", int(self.clock() * 1000))}
        elif status == "awaiting_confirmation" and detail.get("plan"):
            plan = detail["plan"]
            session["confirmation"] = {"id": plan["id"], "tier": str(plan["tier"]).lower(),
                "prompt": plan["heard"], "details": plan.get("diff"), "expiresAtMs": plan.get("expires_at")}
            utterance["doing"] = None
            utterance["plan"] = [{"id": str(i), "title": step["description"],
                "risk": str(step["tier"]).lower(), "status": "pending"} for i, step in enumerate(plan["steps"])]
        elif status in ("queued", "running"):
            session["confirmation"] = None
            started = session.setdefault("startedAtMs", payload.get("timestamp", int(self.clock() * 1000)))
            utterance["doing"] = {"activeStep": detail.get("message", "Working on desktop"),
                "startedAtMs": started, "elapsedMs": max(0, int(self.clock() * 1000) - started)}
        return True
