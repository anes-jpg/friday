import sys
import os
import json
import asyncio
from urllib.parse import urlencode

core_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if core_dir not in sys.path:
    sys.path.insert(0, core_dir)

class BrowserTool:
    """
    Exposes Browser-use capabilities as a tool for FRIDAY's agent loop.
    Navigates sites, executes multi-step web tasks, or scrapes structured content.
    """
    def __init__(self, api_key: str = None):
        if api_key:
            os.environ["BROWSER_USE_API_KEY"] = api_key

    async def search_and_extract_async(self, objective: str, url: str = None) -> str:
        # A supplied source page must be read even when the optional autonomous
        # browser has a key. A task recap cannot replace the requested document.
        if url:
            return await self._capture_page(url, objective)

        # Check if browser-use can be instantiated with LLM
        has_key = bool(
            os.environ.get("BROWSER_USE_API_KEY") or
            os.environ.get("OPENAI_API_KEY") or
            os.environ.get("DEEPSEEK_API_KEY") or
            os.environ.get("ANTHROPIC_API_KEY")
        )

        if has_key:
            try:
                from browser_use import Agent
                agent = Agent(task=objective)
                history = await agent.run()
                recap = str(history.final_result()) if history else "No final browser recap was returned."
                return json.dumps({
                    "status": "partial", "url": None, "result": recap[:6000], "unverified": True,
                    "provenance": "Autonomous browser recap only; no observed document URL or captured source fields. Do not treat uncited claims as verified research.",
                }, ensure_ascii=False)
            except Exception as e:
                # Fall back to structured web extraction if LLM driver fails
                pass

        # Fallback: direct web search and extraction
        target_url = "https://html.duckduckgo.com/html/?" + urlencode({"q": objective})
        return await self._capture_page(target_url, objective)

    async def _capture_page(self, target_url: str, objective: str) -> str:
        from tools.stagehand_scraper import extract_web_data
        from tools.web_capture import safe_url
        extracted = await extract_web_data(target_url, objective)

        try:
            data = json.loads(extracted)
            if isinstance(data, dict):
                # core/main.py wraps this string under result. The native host
                # unwraps that capture and bounds its source-attributed fields.
                return json.dumps(data, ensure_ascii=False)
        except (ValueError, TypeError):
            pass
        return json.dumps({"status": "error", "url": safe_url(target_url),
                           "error": "The extractor returned no structured document capture."}, ensure_ascii=False)

    def search_and_extract(self, objective: str, url: str = None) -> str:
        try:
            loop = asyncio.get_event_loop()
            if loop.is_running():
                # In async context, create task or new loop
                import concurrent.futures
                with concurrent.futures.ThreadPoolExecutor() as executor:
                    future = executor.submit(asyncio.run, self.search_and_extract_async(objective, url))
                    return future.result()
            else:
                return loop.run_until_complete(self.search_and_extract_async(objective, url))
        except Exception:
            return asyncio.run(self.search_and_extract_async(objective, url))

if __name__ == "__main__":
    b = BrowserTool()
    res = b.search_and_extract("What is the latest release of Rust programming language?")
    print(res)

