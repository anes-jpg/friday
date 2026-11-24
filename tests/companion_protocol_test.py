import sys
import unittest
import uuid
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from companion_protocol import CompanionProtocol


class ProtocolTests(unittest.TestCase):
    def setUp(self):
        self.now = 1000
        self.protocol = CompanionProtocol(lambda: self.now)
        self.token, self.device = self.protocol.pair(self.protocol.pin, "My phone", "lan")
        self.request = str(uuid.uuid4())

    def test_missing_unknown_expired_and_revoked_tokens_fail(self):
        for token in (None, "Bearer unknown"):
            with self.assertRaises(ValueError): self.protocol.authenticate(token)
        self.assertEqual(self.device, self.protocol.authenticate("Bearer " + self.token)[1])
        self.protocol.revoke(self.device["id"])
        with self.assertRaises(ValueError): self.protocol.authenticate("Bearer " + self.token)
        token, _ = self.protocol.pair(self.protocol.pin, "Phone", "lan")
        self.now += 86401
        with self.assertRaises(ValueError): self.protocol.authenticate("Bearer " + token)

    def test_pairing_code_expires_and_is_rate_limited(self):
        self.now += 301
        with self.assertRaises(ValueError): self.protocol.pair(self.protocol.pin, "Phone", "guest")
        for _ in range(4):
            with self.assertRaises(ValueError): self.protocol.pair("wrong", "Phone", "guest")
        with self.assertRaisesRegex(ValueError, "attempts"): self.protocol.pair(self.protocol.pin, "Phone", "guest")

    def test_submit_is_idempotent_and_never_simulates_success(self):
        self.assertTrue(self.protocol.begin(self.device, self.request, "Read the desktop"))
        self.assertFalse(self.protocol.begin(self.device, self.request, "Read the desktop"))
        self.assertIsNone(self.device["session"]["utterance"]["result"])
        with self.assertRaises(ValueError): self.protocol.begin(self.device, str(uuid.uuid4()), "Another request")

    def test_red_approval_is_exact_and_owned_by_request(self):
        self.protocol.begin(self.device, self.request, "Write a file")
        self.protocol.event(self.device, self.request, {"status":"awaiting_confirmation", "detail":{"plan":
            {"id":"plan", "heard":"Write a file", "tier":"Red", "diff":"Full details", "steps":[]}}})
        for request, word in ((str(uuid.uuid4()), "confirm"), (self.request, "go ahead")):
            with self.assertRaises(ValueError): self.protocol.control(self.device, request, "confirm", "plan", word)
        self.protocol.control(self.device, self.request, "confirm", "plan", "confirm")

    def test_undo_requires_a_real_matching_receipt(self):
        self.protocol.begin(self.device, self.request, "Save a file")
        self.protocol.event(self.device, self.request, {"status":"completed", "detail":{"say":"Saved", "undo_receipt":"receipt"}})
        with self.assertRaises(ValueError): self.protocol.control(self.device, self.request, "undo", receipt="other")
        self.protocol.control(self.device, self.request, "undo", receipt="receipt")

    def test_late_results_cannot_replace_a_new_request(self):
        self.protocol.begin(self.device, self.request, "First")
        self.protocol.event(self.device, self.request, {"status":"completed", "detail":{"say":"Done"}})
        new = str(uuid.uuid4())
        self.protocol.begin(self.device, new, "Second")
        self.assertFalse(self.protocol.event(self.device, self.request, {"status":"completed", "detail":{"say":"Late"}}))
        self.assertEqual("Second", self.device["session"]["utterance"]["heard"]["transcript"])

    def test_terminal_and_out_of_order_events_cannot_restart_a_finished_request(self):
        self.protocol.begin(self.device, self.request, "First")
        self.protocol.event(self.device, self.request, {"sequence": 2, "status": "running"})
        self.assertFalse(self.protocol.event(self.device, self.request, {"sequence": 1, "status": "queued"}))
        self.protocol.event(self.device, self.request, {"sequence": 3, "status": "completed", "detail": {"say": "Done"}})
        self.assertFalse(self.protocol.event(self.device, self.request, {"sequence": 4, "status": "running"}))
        self.assertFalse(self.device["session"]["busy"])

    def test_doing_preserves_start_across_progress_events_and_clears_at_completion(self):
        self.protocol.begin(self.device, self.request, "Inspect the project")
        utterance = self.device["session"]["utterance"]
        started = utterance["doing"]["startedAtMs"]
        self.assertEqual(0, utterance["doing"]["elapsedMs"])
        self.now += 3
        self.protocol.event(self.device, self.request, {"sequence": 1, "status": "running", "timestamp": 99})
        self.assertEqual(started, utterance["doing"]["startedAtMs"])
        self.assertEqual(3000, utterance["doing"]["elapsedMs"])
        self.now += 2
        self.protocol.event(self.device, self.request, {"sequence": 2, "status": "running"})
        self.assertEqual(started, utterance["doing"]["startedAtMs"])
        self.assertEqual(5000, utterance["doing"]["elapsedMs"])
        self.protocol.event(self.device, self.request, {"sequence": 3, "status": "completed"})
        self.assertIsNone(utterance["doing"])


if __name__ == "__main__": unittest.main()
