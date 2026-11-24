"""Bounded observations from an HTTP document, never inferred seller facts."""
import html
from html.parser import HTMLParser
import json
import math
from urllib.parse import parse_qs, urljoin, urlsplit

MAX_HTML_BYTES = 2_000_000


def safe_url(raw, base=None):
    if not isinstance(raw, str) or len(raw) > 2000 or any(ord(char) < 32 for char in raw):
        return None
    raw = html.unescape(raw).strip()
    if not raw or raw.startswith("#"):
        return None
    try:
        url = urljoin(base, raw) if base else raw
        parsed = urlsplit(url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username is not None or parsed.password is not None:
            return None
        parsed.port  # Reject malformed ports rather than passing them to HTTP.
        return url
    except ValueError:
        return None


def text_value(raw, limit=500):
    return " ".join(str(raw).split())[:limit] if isinstance(raw, (str, int, float)) else ""


class PageCapture(HTMLParser):
    def __init__(self, url):
        super().__init__(convert_charrefs=True)
        self.url = url
        self.stack = []
        self.tags = 0
        self.title = ""
        self.canonical = None
        self.images = []
        self.image_urls = set()
        self.links = []
        self.main_links = []
        self.products = []
        self.locations = []
        self.headings = []
        self.results = []
        self.search_urls = set()
        self.current_search = None
        self.content = []
        self.main_content = []
        self.content_size = 0
        self.main_size = 0
        self.main_seen = False

    def add_image(self, raw, alt=""):
        url = safe_url(raw, self.url)
        if url and url not in self.image_urls and len(self.images) < 8:
            self.image_urls.add(url)
            self.images.append({"url": url, "alt": text_value(alt, 240), "source_url": self.url})

    def handle_starttag(self, tag, attributes):
        self.tags += 1
        if self.tags > 10_000:
            return
        attrs = dict(attributes)
        inherited_hidden = bool(self.stack and self.stack[-1]["hidden"])
        hidden = inherited_hidden or tag in ("head", "script", "style", "noscript", "nav", "header", "footer", "aside", "svg", "form", "button")
        hidden = hidden or attrs.get("aria-hidden") == "true" or attrs.get("role") in ("navigation", "banner", "contentinfo", "search", "menu", "dialog")
        main = tag in ("main", "article") or bool(self.stack and self.stack[-1]["main"])
        self.main_seen = self.main_seen or tag in ("main", "article")
        if tag == "meta" and (attrs.get("property") or attrs.get("name") or "").lower() in ("og:image", "og:image:url", "twitter:image", "twitter:image:src"):
            self.add_image(attrs.get("content"))
        if tag == "link" and "canonical" in (attrs.get("rel") or "").lower().split() and self.canonical is None:
            self.canonical = safe_url(attrs.get("href"), self.url)
        if tag == "img" and not hidden:
            alt = attrs.get("alt") or ""
            if not any(word in alt.lower() for word in ("logo", "tracking", "spacer", "avatar", "favicon")):
                source = next((safe_url(attrs.get(key), self.url) for key in ("src", "data-src", "data-original", "data-lazy-src") if safe_url(attrs.get(key), self.url)), None)
                if source is None:
                    for item in reversed((attrs.get("srcset") or attrs.get("data-srcset") or "").split(",")):
                        candidate = item.strip().split()
                        if candidate and safe_url(candidate[0], self.url):
                            source = candidate[0]
                            break
                self.add_image(source, alt)
        if tag in ("p", "div", "section", "h1", "h2", "h3", "h4", "li", "tr", "br") and not hidden:
            self.add_content("\n", main)
        if tag not in ("area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"):
            capture = tag in ("title", "h1", "h2", "h3", "a", "address") or "result__snippet" in (attrs.get("class") or "").split() or (tag == "script" and (attrs.get("type") or "").lower() == "application/ld+json")
            self.stack.append({"tag": tag, "attrs": attrs, "hidden": hidden, "main": main, "parts": [] if capture else None, "size": 0, "truncated": False})

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if self.stack and self.stack[-1]["tag"] == tag:
            self.handle_endtag(tag)

    def add_content(self, data, main):
        if self.content_size < 16_000:
            part = data[:16_000-self.content_size]
            self.content.append(part)
            self.content_size += len(part)
        if main and self.main_size < 16_000:
            part = data[:16_000-self.main_size]
            self.main_content.append(part)
            self.main_size += len(part)

    def handle_data(self, data):
        if self.tags > 10_000:
            return
        for frame in self.stack:
            limit = 128_000 if frame["tag"] == "script" else 8000
            if frame["parts"] is not None and frame["size"] < limit:
                part = data[:limit-frame["size"]]
                frame["parts"].append(part)
                frame["size"] += len(part)
                frame["truncated"] = frame["truncated"] or len(part) < len(data)
            elif frame["parts"] is not None:
                frame["truncated"] = True
        if not self.stack or not self.stack[-1]["hidden"]:
            self.add_content(data + " ", bool(self.stack and self.stack[-1]["main"]))

    def handle_endtag(self, tag):
        for index in range(len(self.stack)-1, -1, -1):
            if self.stack[index]["tag"] == tag:
                frames, self.stack = self.stack[index:], self.stack[:index]
                for frame in reversed(frames):
                    self.finish_frame(frame)
                break

    def finish_frame(self, frame):
        if frame["parts"] is None:
            return
        tag, attrs = frame["tag"], frame["attrs"]
        raw = "".join(frame["parts"])
        text = text_value(raw, 8000)
        classes = (attrs.get("class") or "").split()
        if tag == "title" and not self.title:
            self.title = text[:240]
        if tag == "script" and not frame["truncated"]:
            try:
                self.declared_entities(json.loads(raw), 0)
            except (ValueError, RecursionError):
                pass  # Invalid page-declared metadata supplies no observations.
        if tag in ("h1", "h2", "h3") and not frame["hidden"] and text and len(self.headings) < 10:
            self.headings.append(text[:500])
        if tag == "address" and not frame["hidden"] and text and len(self.locations) < 4:
            self.locations.append({"address": text[:500], "source_url": self.url})
        if tag == "a" and "result__a" in classes:
            self.current_search = None
            url = safe_url(attrs.get("href"), self.url)
            if url:
                parsed = urlsplit(url)
                if parsed.hostname in ("duckduckgo.com", "html.duckduckgo.com"):
                    url = safe_url(parse_qs(parsed.query).get("uddg", [url])[0])
            if url and url not in self.search_urls and len(self.results) < 6:
                self.search_urls.add(url)
                self.current_search = {"title": text[:240], "url": url, "snippet": ""}
                self.results.append(self.current_search)
        if "result__snippet" in classes and self.current_search is not None and not self.current_search["snippet"]:
            self.current_search["snippet"] = text[:1000]
        if tag == "a" and not frame["hidden"]:
            url = safe_url(attrs.get("href"), self.url)
            label = text_value(text or attrs.get("aria-label") or attrs.get("title"), 240)
            if url and label:
                observation = {"url": url, "label": label, "source_url": self.url}
                for target in (self.links, self.main_links if frame["main"] else None):
                    if target is not None and len(target) < 12 and not any(item["url"] == url for item in target):
                        target.append(observation)

    def declared_entities(self, value, depth, owner=""):
        if depth > 6:
            return
        if isinstance(value, list):
            for item in value[:32]:
                self.declared_entities(item, depth+1, owner)
            return
        if not isinstance(value, dict):
            return
        kinds = value.get("@type", [])
        kinds = [kinds] if isinstance(kinds, str) else kinds if isinstance(kinds, list) else []
        kinds = {kind.rsplit("/", 1)[-1].lower() for kind in kinds if isinstance(kind, str)}
        name = text_value(value.get("name")) or owner
        if kinds & {"product", "offer"}:
            offers = value if "offer" in kinds else value.get("offers", {})
            for offer in (offers[:4] if isinstance(offers, list) else [offers]):
                if not isinstance(offer, dict) or len(self.products) >= 4:
                    continue
                item = {"source_url": self.url}
                for key, raw in (("name", value.get("name")), ("price", offer.get("price")), ("currency", offer.get("priceCurrency")), ("availability", offer.get("availability")), ("seller", offer.get("seller", {}).get("name") if isinstance(offer.get("seller"), dict) else None)):
                    if text_value(raw):
                        item[key] = text_value(raw)
                url = safe_url(offer.get("url") or value.get("url"), self.url)
                if url:
                    item["url"] = url
                if len(item) > 1:
                    self.products.append(item)
            images = value.get("image", [])
            for image in (images[:8] if isinstance(images, list) else [images]):
                if isinstance(image, dict):
                    source = next((image.get(key) for key in ("contentUrl", "url") if safe_url(image.get(key), self.url)), None)
                else:
                    source = image
                self.add_image(source, name)
        if kinds & {"postaladdress", "geocoordinates"} and len(self.locations) < 4:
            item = {"source_url": self.url}
            address = ", ".join(text_value(value.get(key)) for key in ("streetAddress", "addressLocality", "addressRegion", "postalCode", "addressCountry") if text_value(value.get(key)))
            if address:
                item["address"] = address[:500]
            try:
                latitude, longitude = float(value["latitude"]), float(value["longitude"])
                if math.isfinite(latitude) and math.isfinite(longitude) and abs(latitude) <= 90 and abs(longitude) <= 180:
                    item.update(latitude=latitude, longitude=longitude)
            except (KeyError, ValueError, TypeError):
                pass
            if len(item) > 1:
                if name:
                    item["name"] = name[:500]
                self.locations.append(item)
        for key in ("@graph", "address", "geo", "location", "seller"):
            if key in value:
                self.declared_entities(value[key], depth+1, name)
        offers = value.get("offers", [])
        for offer in (offers[:4] if isinstance(offers, list) else [offers]):
            if isinstance(offer, dict) and "seller" in offer:
                self.declared_entities(offer["seller"], depth+1, name)

    def observation(self):
        for frame in reversed(self.stack):
            self.finish_frame(frame)
        self.stack.clear()
        content = "\n".join(" ".join(line.split()) for line in "".join(self.main_content if self.main_seen else self.content).splitlines() if line.strip())[:12_000]
        result = {"status": "success" if content or self.results else "partial", "url": self.url, "title": self.title,
                  "content": content, "headings": self.headings, "results": self.results,
                  "images": self.images, "links": self.main_links if self.main_seen else self.links,
                  "locations": self.locations, "products": self.products,
                  "source_material": "Observed webpage data. Page-declared prices, availability and locations are unverified seller claims."}
        if self.canonical:
            result["canonical_url"] = self.canonical
        return result


def capture_document(document, url):
    if len(document.encode("utf-8")) > MAX_HTML_BYTES:
        raise ValueError("Webpage exceeds the 2 MB extraction limit")
    parser = PageCapture(url)
    parser.feed(document)
    parser.close()
    return parser.observation()
