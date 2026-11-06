"""Regressions for hotspot address selection and private Tailscale endpoints."""
import json
from pathlib import Path
import socket
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import companion_gateway as gateway


class NetworkTests(unittest.TestCase):
    def test_tailscale_address_is_discovered_without_repository_config(self):
        state = {"BackendState":"Running","TailscaleIPs":["100.80.1.2"],"Self":{"DNSName":"desktop.example.ts.net."}}
        with patch.object(gateway, "tailscale_json", side_effect=[state, {}]), patch.object(gateway, "local_ip", return_value="192.168.137.1"):
            addresses = gateway.discover_addresses()
        self.assertEqual("http://100.80.1.2:18420", addresses["tailscaleAddress"])
        self.assertEqual("http://192.168.137.1:18420", addresses["localAddress"])
        self.assertIsNone(addresses["tailscaleHttpsAddress"])

    def test_https_is_advertised_only_when_private_serve_targets_this_gateway(self):
        state = {"BackendState":"Running","TailscaleIPs":["100.80.1.2"],"Self":{"DNSName":"desktop.example.ts.net."}}
        for proxy, funnel, ready in [("http://127.0.0.1:18420", False, True), ("http://127.0.0.1:9999", False, False), ("http://127.0.0.1:18420", True, False)]:
            serve = {"Web":{"desktop.example.ts.net:443":{"Handlers":{"/":{"Proxy":proxy}}}}, "AllowFunnel":{"desktop.example.ts.net:443":funnel}}
            with patch.object(gateway, "tailscale_json", side_effect=[state, serve]), patch.object(gateway, "local_ip", return_value="192.168.1.9"):
                addresses = gateway.discover_addresses()
            self.assertEqual("https://desktop.example.ts.net" if ready else None, addresses["tailscaleHttpsAddress"])

    def test_tailscale_access_failure_stays_visible_and_keeps_lan_available(self):
        with patch.object(gateway, "tailscale_json", side_effect=RuntimeError("Access is denied")), patch.object(gateway, "local_ip", return_value="192.168.1.9"):
            addresses = gateway.discover_addresses()
        self.assertIsNone(addresses["tailscaleAddress"])
        self.assertIn("Access is denied", addresses["tailscaleMessage"])
        self.assertEqual("http://192.168.1.9:18420", addresses["address"])

    def test_hotspot_address_wins_over_outbound_wifi(self):
        addresses = {"Wi-Fi": [SimpleNamespace(family=socket.AF_INET, address="192.168.1.9")],
            "Local Area Connection* 10": [SimpleNamespace(family=socket.AF_INET, address="192.168.137.1")]}
        states = {name: SimpleNamespace(isup=True) for name in addresses}
        with patch.object(gateway.psutil, "net_if_addrs", return_value=addresses), patch.object(gateway.psutil, "net_if_stats", return_value=states):
            self.assertEqual("192.168.137.1", gateway.local_ip())

    def test_inactive_hotspot_does_not_replace_the_active_route(self):
        addresses = {"Hotspot": [SimpleNamespace(family=socket.AF_INET, address="192.168.137.1")]}
        with patch.object(gateway.psutil, "net_if_addrs", return_value=addresses), patch.object(gateway.psutil, "net_if_stats", return_value={"Hotspot": SimpleNamespace(isup=False)}), patch.object(gateway.socket, "socket") as sock:
            sock.return_value.__enter__.return_value.getsockname.return_value = ("192.168.1.9", 1234)
            self.assertEqual("192.168.1.9", gateway.local_ip())

    def test_stale_repository_https_config_does_not_override_live_state(self):
        with patch.object(gateway, "tailscale_json", return_value={"BackendState":"Stopped"}), patch.object(gateway, "local_config", return_value={"remoteUrl": "https://desktop.example.ts.net/"}), patch.object(gateway, "local_ip", return_value="192.168.137.1"):
            self.assertEqual("http://192.168.137.1:18420", gateway.connection_address())

    def test_invalid_remote_configuration_falls_back_to_hotspot(self):
        for remote in ("http://desktop.example.ts.net", "https://desktop.example", "https://user:pass@desktop.example.ts.net", "https://desktop.example.ts.net/path"):
            with patch.object(gateway, "tailscale_json", return_value={"BackendState":"Stopped"}), patch.object(gateway, "local_config", return_value={"remoteUrl": remote}), patch.object(gateway, "local_ip", return_value="192.168.137.1"):
                self.assertEqual("http://192.168.137.1:18420", gateway.connection_address())

    def test_configuration_accepts_windows_utf8_bom(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "companion-local.json"
            config.write_text(json.dumps({"remoteUrl":"https://desktop.example.ts.net"}), encoding="utf-8-sig")
            with patch.object(gateway, "local_config_path", config):
                self.assertEqual("https://desktop.example.ts.net", gateway.local_config()["remoteUrl"])


if __name__ == "__main__":
    unittest.main()
