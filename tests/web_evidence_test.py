"""Offline Python capture receipts; never calls a provider or public website."""
import asyncio
import gzip
import importlib.util
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import sys
import threading
from types import ModuleType, SimpleNamespace
import unittest
import zlib
from unittest.mock import AsyncMock, Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "core"))
from tools.browser_agent import BrowserTool
from tools.stagehand_scraper import extract_web_data
from tools.web_capture import capture_document


class PythonWebEvidenceTests(unittest.IsolatedAsyncioTestCase):
    async def capture(self, html, url="https://example.com/product", status=200):
        async def chunks():
            yield html.encode()
        response = SimpleNamespace(aiter_raw=chunks, url=url, status_code=status, headers={}, encoding="utf-8")
        stream = AsyncMock()
        stream.__aenter__.return_value = response
        client = SimpleNamespace(stream=Mock(return_value=stream))
        context = AsyncMock()
        context.__aenter__.return_value = client
        with patch("httpx.AsyncClient", return_value=context):
            result = json.loads(await extract_web_data("https://example.com/requested", "read listing"))
        return result

    async def test_browse_preserves_structured_capture_for_the_existing_bridge_envelope(self):
        capture = {"status": "success", "url": "https://example.com/product", "title": "Observed listing",
                   "content": "Page lists 120 DZD", "images": [{"url": "https://example.com/photo.jpg"}],
                   "links": [{"url": "https://example.com/buy", "label": "Buy"}],
                   "locations": [{"address": "Observed street"}]}
        with patch.dict(os.environ, {}, clear=True), patch("tools.stagehand_scraper.extract_web_data", AsyncMock(return_value=json.dumps(capture))):
            result = await BrowserTool().search_and_extract_async("find a product")
        self.assertEqual(json.loads(result), capture)
        # core/main.py keeps returning a JSON string inside result.
        self.assertEqual(json.loads(json.loads(json.dumps({"result": result}))["result"]), capture)

    async def test_autonomous_recap_is_explicitly_unverified_and_has_no_captured_url(self):
        module = ModuleType("browser_use")
        history = SimpleNamespace(final_result=lambda: "Supposedly available at 120 DZD")
        module.Agent = lambda **kwargs: SimpleNamespace(run=AsyncMock(return_value=history))
        with patch.dict(os.environ, {"OPENAI_API_KEY": "fixture"}, clear=True), patch.dict(sys.modules, {"browser_use": module}):
            result = json.loads(await BrowserTool().search_and_extract_async("find a product"))
        self.assertEqual(result["status"], "partial")
        self.assertIsNone(result["url"])
        self.assertTrue(result["unverified"])
        self.assertNotIn("content", result)
        self.assertIn("recap", result["provenance"].lower())

    async def test_supplied_url_is_captured_before_autonomous_browser_even_with_a_key(self):
        url = "https://example.com/exact-listing?sku=observed"
        capture = {"status": "success", "url": url, "title": "Exact source", "content": "Observed listing", "images": [{"url": "https://example.com/real.jpg", "source_url": url}]}
        module = ModuleType("browser_use")
        module.Agent = Mock(side_effect=AssertionError("The supplied source must not become an autonomous task"))
        extraction = AsyncMock(return_value=json.dumps(capture))
        with patch.dict(os.environ, {"OPENAI_API_KEY": "fixture"}, clear=True), patch.dict(sys.modules, {"browser_use": module}), patch("tools.stagehand_scraper.extract_web_data", extraction):
            result = json.loads(await BrowserTool().search_and_extract_async("An unrelated task must not replace this URL", url))
        self.assertEqual(result, capture)
        extraction.assert_awaited_once_with(url, "An unrelated task must not replace this URL")
        module.Agent.assert_not_called()

    async def test_extract_preserves_redirected_document_images_buy_links_and_declared_locations(self):
        html = '''<html><head><title>Observed &amp; listing</title><link rel="canonical" href="/canonical">
        <meta property="og:image" content="/social.jpg"><script type="application/ld+json">
        {"@type":"Product","name":"Observed phone","offers":{"@type":"Offer","price":"120",
        "priceCurrency":"DZD","url":"/buy","seller":{"@type":"LocalBusiness","name":"Page seller",
        "address":{"@type":"PostalAddress","streetAddress":"Observed street","addressLocality":"Observed city"},
        "geo":{"@type":"GeoCoordinates","latitude":"36.7","longitude":"3.1"}}}}
        </script></head><body><nav><a href="/unrelated">Unrelated navigation</a></nav><main>
        <h1>Observed phone</h1><p>Actual listing information and observed condition.</p>
        <img src="data:image/gif;base64,AAAA" data-src="/lazy.jpg" alt="">
        <a href="/buy">Buy this listing</a><address>Second observed street</address></main></body></html>'''
        result = await self.capture(html, "https://example.com/final-page")
        self.assertEqual(result["url"], "https://example.com/final-page")
        self.assertEqual(result["title"], "Observed & listing")
        self.assertEqual(result["canonical_url"], "https://example.com/canonical")
        self.assertEqual([image["url"] for image in result["images"]], ["https://example.com/social.jpg", "https://example.com/lazy.jpg"])
        self.assertTrue(all(image["source_url"] == result["url"] for image in result["images"]))
        self.assertEqual(result["links"][0]["url"], "https://example.com/buy")
        self.assertNotIn("Unrelated navigation", result["content"])
        self.assertEqual(result["products"][0]["price"], "120")
        self.assertTrue(any(item.get("latitude") == 36.7 and item.get("longitude") == 3.1 for item in result["locations"]))
        self.assertTrue(any(item.get("address") == "Observed street, Observed city" for item in result["locations"]))

    async def test_extract_rejects_unsafe_schemes_and_credentials_before_http(self):
        for url in ("file:///private", "javascript:alert(1)", "https://user:secret@example.com/product", "http://[invalid"):
            with self.subTest(url=url), patch("httpx.AsyncClient") as client:
                result = json.loads(await extract_web_data(url))
                self.assertEqual(result["status"], "error")
                client.assert_not_called()

    async def test_search_uses_destination_href_and_keeps_snippets_with_their_result(self):
        html = '''<html><body><div class="result__body"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fone">First result</a>
        <span class="result__url">example.com/one</span><a class="result__snippet">Observed first price.</a></div>
        <div class="result__body"><a class="result__a" href="https://example.com/two">Second result</a>
        <a class="result__snippet">Observed second price.</a></div></body></html>'''
        result = await self.capture(html, "https://html.duckduckgo.com/html/?q=product")
        self.assertEqual([item["url"] for item in result["results"]], ["https://example.com/one", "https://example.com/two"])
        self.assertEqual([item["snippet"] for item in result["results"]], ["Observed first price.", "Observed second price."])

    async def test_observation_bounds_and_unsafe_image_urls(self):
        html = "<main>" + "".join(f'<img src="/{i}.jpg" alt="Photo"><a href="/listing/{i}">Listing {i}</a>' for i in range(30))
        html += '<img src="https://user:secret@example.com/private.jpg"><a href="javascript:alert(1)">Unsafe</a></main>'
        result = await self.capture(html)
        self.assertEqual(len(result["images"]), 8)
        self.assertEqual(len(result["links"]), 12)
        self.assertNotIn("secret", json.dumps(result))
        self.assertNotIn("javascript", json.dumps(result))

    async def test_http_errors_remain_errors(self):
        result = await self.capture("Unavailable", status=403)
        self.assertEqual(result["status"], "error")
        self.assertNotIn("images", result)

    async def test_extractor_error_is_preserved_by_browse(self):
        capture = {"status": "error", "url": "https://example.com/product", "error": "HTTP 403"}
        with patch.dict(os.environ, {}, clear=True), patch("tools.stagehand_scraper.extract_web_data", AsyncMock(return_value=json.dumps(capture))):
            result = json.loads(await BrowserTool().search_and_extract_async("find a product"))
        self.assertEqual(result, capture)

    async def test_invalid_or_duplicate_search_result_cannot_steal_another_snippet(self):
        html = '''<a class="result__a" href="javascript:bad">Invalid</a><span class="result__snippet">Wrong price</span>
        <a class="result__a" href="https://example.com/one">Observed one</a><span class="result__snippet">First price</span>
        <a class="result__a" href="https://example.com/one">Duplicate</a><span class="result__snippet">Duplicate price</span>
        <a class="result__a" href="https://example.com/two">Observed two</a><span class="result__snippet">Second price</span>'''
        result = await self.capture(html)
        self.assertEqual([item["snippet"] for item in result["results"]], ["First price", "Second price"])

    async def test_scripts_and_invalid_coordinates_do_not_create_images_or_map_points(self):
        html = '''<script>"<img src='/fabricated.jpg'><a href='/fabricated'>Invented</a>"</script>
        <script type="application/ld+json">{"@graph":[{"@type":"GeoCoordinates","latitude":91,"longitude":3},
        {"@type":"GeoCoordinates","latitude":"NaN","longitude":3}]}</script>
        <main><p>Observed document description.</p><img srcset="/small.jpg 1x, /large.jpg 2x"></main>'''
        result = await self.capture(html)
        self.assertEqual([item["url"] for item in result["images"]], ["https://example.com/large.jpg"])
        self.assertEqual(result["locations"], [])
        self.assertNotIn("Invented", result["content"])
        with self.assertRaisesRegex(ValueError, "2 MB"):
            capture_document("x" * 2_000_001, "https://example.com/product")

    async def test_oversized_jsonld_is_ignored_without_truncating_it_into_valid_metadata(self):
        html = '<script type="application/ld+json">{"@type":"GeoCoordinates","latitude":36.7,"longitude":3.1}' + " " * 128_000 + '</script><main>Observed text.</main>'
        result = await self.capture(html)
        self.assertEqual(result["locations"], [])

    async def test_jsonld_product_image_objects_preserve_contenturl_and_safe_url_fallback(self):
        html = '''<script type="application/ld+json">{"@type":"Product","name":"Observed product","image":[
        {"@type":"ImageObject","url":"/image-page","contentUrl":"/product-photo.jpg"},
        {"@type":"ImageObject","contentUrl":"javascript:bad","url":"/safe-fallback.jpg"},
        {"@type":"ImageObject","contentUrl":"//media.example.com/declared.jpg"},
        "file:///private.jpg",{"contentUrl":"https://user:secret@example.com/private.jpg"}]}</script>
        <main><p>Observed listing with source-declared product pictures.</p></main>'''
        result = await self.capture(html)
        self.assertEqual([image["url"] for image in result["images"]], ["https://example.com/product-photo.jpg", "https://example.com/safe-fallback.jpg", "https://media.example.com/declared.jpg"])
        self.assertTrue(all(image["source_url"] == result["url"] and image["alt"] == "Observed product" for image in result["images"]))
        self.assertNotIn("secret", json.dumps(result))

    async def test_direct_file_loading_retains_the_previous_standalone_import_path(self):
        path = ROOT / "core/tools/stagehand_scraper.py"
        spec = importlib.util.spec_from_file_location("standalone_capture_fixture", path)
        module = importlib.util.module_from_spec(spec)
        with patch.object(sys, "path", [str(path.parent)] + sys.path):
            spec.loader.exec_module(module)
        self.assertTrue(callable(module.extract_web_data))

    async def test_real_local_http_redirect_preserves_capture_without_optional_parser_packages(self):
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == "/requested":
                    self.send_response(302)
                    self.send_header("Location", "/listing")
                    self.end_headers()
                    return
                body = b'<title>Captured local listing</title><main><p>Observed listing condition.</p><img src="/picture.jpg"><a href="/buy">Buy listing</a></main>'
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        origin = f"http://127.0.0.1:{server.server_port}"
        try:
            result = json.loads(await extract_web_data(origin + "/requested"))
            self.assertEqual(result["status"], "success")
            self.assertEqual(result["url"], origin + "/listing")
            self.assertEqual(result["images"][0]["url"], origin + "/picture.jpg")
            self.assertEqual(result["images"][0]["source_url"], origin + "/listing")
            self.assertEqual(result["links"][0]["url"], origin + "/buy")
        finally:
            await asyncio.to_thread(server.shutdown)
            server.server_close()
            thread.join(timeout=2)

    async def held_chunked_response(self, *, encoding="identity", status=200, redirect=False):
        # The server withholds the chunked terminator. A bounded reader must
        # return before the server completes rather than buffering client.get.
        release = threading.Event()
        completed = threading.Event()
        body = b"<main>" + b"x" * 2_100_000 + b"</main>"
        if encoding == "gzip":
            body = gzip.compress(body)
        elif encoding == "deflate":
            body = zlib.compress(body)

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_GET(self):
                if redirect and self.path == "/listing":
                    final = b"<title>Observed final page</title><main><p>Observed final content.</p><img src='/real.jpg'></main>"
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Content-Length", str(len(final)))
                    self.send_header("Connection", "close")
                    self.end_headers()
                    self.wfile.write(final)
                    return
                self.send_response(302 if redirect else status)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Transfer-Encoding", "chunked")
                self.send_header("Connection", "close")
                if redirect:
                    self.send_header("Location", "/listing")
                if encoding != "identity":
                    self.send_header("Content-Encoding", encoding)
                self.end_headers()
                try:
                    for start in range(0, len(body), 65_536):
                        chunk = body[start:start+65_536]
                        self.wfile.write(f"{len(chunk):X}\r\n".encode() + chunk + b"\r\n")
                        self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    pass
                release.wait(timeout=5)
                try:
                    self.wfile.write(b"0\r\n\r\n")
                    self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    pass
                completed.set()

            def log_message(self, format, *args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        server.daemon_threads = True
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        url = f"http://127.0.0.1:{server.server_port}/held-document"
        try:
            result = json.loads(await asyncio.wait_for(extract_web_data(url), timeout=2))
            self.assertFalse(completed.is_set(), "The body must be refused while the HTTP response is still open")
            if redirect:
                self.assertEqual(result["status"], "success")
                self.assertTrue(result["url"].endswith("/listing"))
                self.assertEqual(result["title"], "Observed final page")
                self.assertTrue(result["images"][0]["url"].endswith("/real.jpg"))
                self.assertEqual(result["images"][0]["source_url"], result["url"])
            else:
                self.assertEqual(result["status"], "error")
                self.assertEqual(result["url"], url)
                self.assertNotIn("content", result)
                self.assertNotIn("images", result)
                self.assertIn("2 MB" if status == 200 else "403", result["error"])
        finally:
            release.set()
            await asyncio.to_thread(server.shutdown)
            server.server_close()
            thread.join(timeout=2)

    async def test_real_oversized_chunked_response_is_refused_before_http_completion(self):
        await self.held_chunked_response()

    async def test_real_compressed_expansion_is_refused_before_http_completion(self):
        for encoding in ("gzip", "deflate"):
            with self.subTest(encoding=encoding):
                await self.held_chunked_response(encoding=encoding)

    async def test_real_http_error_is_returned_without_buffering_its_chunked_body(self):
        await self.held_chunked_response(status=403)

    async def test_real_redirect_does_not_buffer_its_intermediate_chunked_body(self):
        await self.held_chunked_response(redirect=True)

    async def test_real_compressed_document_preserves_declared_character_encoding(self):
        document = "<title>Annonce café</title><main><p>État vérifié sur la page.</p><img src='/photo.jpg'></main>".encode("iso-8859-1")

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == "/raw-deflate":
                    compressor = zlib.compressobj(wbits=-zlib.MAX_WBITS)
                    body = compressor.compress(document) + compressor.flush()
                elif self.path == "/deflate":
                    body = zlib.compress(document)
                else:
                    body = gzip.compress(document)
                self.send_response(200)
                self.send_header("Content-Encoding", "deflate" if "deflate" in self.path else "gzip")
                self.send_header("Content-Type", "text/html; charset=iso-8859-1")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        origin = f"http://127.0.0.1:{server.server_port}"
        try:
            for path in ("/gzip", "/deflate", "/raw-deflate"):
                with self.subTest(path=path):
                    result = json.loads(await extract_web_data(origin + path))
                    self.assertEqual(result["status"], "success")
                    self.assertEqual(result["title"], "Annonce café")
                    self.assertIn("État vérifié", result["content"])
                    self.assertEqual(result["images"][0]["url"], origin + "/photo.jpg")
        finally:
            await asyncio.to_thread(server.shutdown)
            server.server_close()
            thread.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
