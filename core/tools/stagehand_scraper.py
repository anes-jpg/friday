"""HTTP extraction with a compatible JSON-string receipt for the native bridge."""
import asyncio
import json
import os
import sys
import zlib
from urllib.parse import urlsplit

# Retain the standalone Windows/vendor import behavior of this optional bridge.
if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
vendor_path = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../vendor'))
if vendor_path not in sys.path:
    sys.path.insert(0, vendor_path)

if __package__:
    from .web_capture import MAX_HTML_BYTES, capture_document, safe_url
else:
    from web_capture import MAX_HTML_BYTES, capture_document, safe_url


async def bounded_body(response):
    """Cap wire bytes and decompressed output before retaining either body."""
    encoding = response.headers.get("content-encoding", "identity").strip().lower()
    if encoding not in ("identity", "gzip", "x-gzip", "deflate"):
        raise ValueError("The document uses an unsupported content encoding")
    decoder = zlib.decompressobj(16 + zlib.MAX_WBITS) if encoding in ("gzip", "x-gzip") else None
    prefix = bytearray()
    body = bytearray()
    wire_size = 0

    def retain(chunk):
        if len(body) + len(chunk) > MAX_HTML_BYTES:
            raise ValueError("Webpage exceeds the 2 MB extraction limit")
        body.extend(chunk)

    # aiter_bytes decodes a whole incoming compressed chunk before yielding.
    # Raw iteration and zlib's max_length also bound an expansion within a chunk.
    async for raw in response.aiter_raw():
        wire_size += len(raw)
        if wire_size > MAX_HTML_BYTES:
            raise ValueError("Webpage exceeds the 2 MB extraction limit")
        if encoding == "identity":
            retain(raw)
            continue
        if decoder is None:
            prefix.extend(raw)
            if len(prefix) < 2:
                continue
            wrapped = prefix[0] & 15 == 8 and (prefix[0] * 256 + prefix[1]) % 31 == 0
            decoder = zlib.decompressobj(zlib.MAX_WBITS if wrapped else -zlib.MAX_WBITS)
            raw = bytes(prefix)
            prefix.clear()
        pending = raw
        while pending:
            if decoder.eof:
                if encoding not in ("gzip", "x-gzip"):
                    raise ValueError("The compressed document has trailing data")
                decoder = zlib.decompressobj(16 + zlib.MAX_WBITS)
            try:
                decoded = decoder.decompress(pending, MAX_HTML_BYTES-len(body)+1)
            except zlib.error as error:
                raise ValueError("The compressed document is invalid") from error
            retain(decoded)
            pending = decoder.unconsumed_tail or decoder.unused_data
    if encoding != "identity" and (decoder is None or not decoder.eof):
        raise ValueError("The compressed document did not finish")
    return bytes(body)


async def extract_web_data(url: str, instruction: str = "") -> str:
    # Preserve the historic bare-host convenience, without repairing unsafe schemes.
    candidate = url
    try:
        if isinstance(url, str) and not urlsplit(url).scheme:
            candidate = "https://" + url
    except ValueError:
        candidate = None
    target = safe_url(candidate)
    if target is None:
        return json.dumps({"status": "error", "error": "Extraction requires an HTTP(S) URL without credentials.", "url": None})
    source_url = target
    try:
        import httpx

        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            "Accept-Language": "en-US,en;q=0.9,fr;q=0.8,ar;q=0.7",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Encoding": "gzip, deflate",
        }
        # HTTPX automatic redirects read each intermediate body in full. Close
        # those responses without reading them and follow only safe page URLs.
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=False, headers=headers) as client:
            for _redirect in range(11):
                async with client.stream("GET", target) as response:
                    source_url = safe_url(str(response.url))
                    if source_url is None:
                        return json.dumps({"status": "error", "error": "The returned document URL is unsupported.", "url": target})
                    if response.status_code in (301, 302, 303, 307, 308):
                        destination = safe_url(response.headers.get("location"), source_url)
                        if destination is None:
                            return json.dumps({"status": "error", "error": "The document redirect has no supported destination.", "url": source_url})
                        target = destination
                        continue
                    if response.status_code < 200 or response.status_code >= 300:
                        return json.dumps({"status": "error", "error": f"HTTP {response.status_code} while fetching the document.", "url": source_url})
                    body = await bounded_body(response)
                    result = capture_document(body.decode(response.encoding or "utf-8", errors="replace"), source_url)
                    result["instruction"] = instruction
                    return json.dumps(result, ensure_ascii=False)
            return json.dumps({"status": "error", "error": "The document exceeded the redirect limit.", "url": source_url})
    except Exception as error:
        return json.dumps({"status": "error", "error": f"Failed to extract document: {error}", "url": source_url}, ensure_ascii=False)


if __name__ == "__main__":
    res = asyncio.run(extract_web_data("https://html.duckduckgo.com/html/?q=prix+sony+xperia+1+mark+3+en+algerie", "check price"))
    print(res)
