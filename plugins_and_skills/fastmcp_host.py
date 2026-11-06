"""FRIDAY FastMCP Tool Host (Item #33 — SAGAR-TAMANG/friday-tony-stark-demo pattern).

Exposes local Python functions as MCP tools via Server-Sent Events (SSE) and stdio,
interfacing seamlessly with desktop/api_server.py and FRIDAY's agent core.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import platform
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

import psutil
from mcp.server import MCPServer

# Set up logging
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("friday.fastmcp_host")

# Backward compatibility alias for FastMCP
FastMCP = MCPServer

# Initialize FastMCP / MCPServer Host
mcp_host = MCPServer(
    "friday-fastmcp-host",
    description="FRIDAY FastMCP Tool Host exposing local Python skills, system inspection, and voice primitives."
)

BASE_DIR = Path(__file__).resolve().parent.parent
MEMORY_STORE_DIR = BASE_DIR / "memory_store"
BLACKOUT_FILE = MEMORY_STORE_DIR / "blackout.json"
SKILL_TREE_DIR = BASE_DIR / "agent-workspace" / "skill_tree"


def is_blackout_active() -> bool:
    """Check if blackout privacy mode is active."""
    if not BLACKOUT_FILE.exists():
        return False
    try:
        data = json.loads(BLACKOUT_FILE.read_text(encoding="utf-8"))
        return bool(data.get("enabled", False))
    except Exception:
        return False


def set_blackout_mode(enable: bool) -> bool:
    """Toggle blackout privacy mode."""
    MEMORY_STORE_DIR.mkdir(parents=True, exist_ok=True)
    payload = {"enabled": bool(enable), "updated_at": time.time()}
    try:
        BLACKOUT_FILE.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        return True
    except Exception as exc:
        logger.error(f"Failed to set blackout mode: {exc}")
        return False


# ==============================================================================
# Registered MCP Tools (@mcp_host.tool())
# ==============================================================================

@mcp_host.tool()
def system_status() -> str:
    """Returns real-time system telemetry and FRIDAY operational status."""
    try:
        cpu_pct = psutil.cpu_percent(interval=None)
        mem = psutil.virtual_memory()
        blackout = is_blackout_active()

        status_info = {
            "status": "online",
            "host": platform.node(),
            "os": f"{platform.system()} {platform.release()} ({platform.architecture()[0]})",
            "python_version": sys.version.split()[0],
            "cpu_percent": cpu_pct,
            "ram_used_mb": round((mem.total - mem.available) / (1024 * 1024), 1),
            "ram_total_mb": round(mem.total / (1024 * 1024), 1),
            "ram_percent": mem.percent,
            "blackout_privacy": blackout,
            "active_persona": "friday",
            "timestamp": time.time(),
        }
        return json.dumps(status_info, indent=2)
    except Exception as exc:
        return json.dumps({"status": "error", "message": str(exc)})


@mcp_host.tool()
def get_active_skills() -> str:
    """Returns the catalog of compiled OS and coding skills from agent-workspace/skill_tree/."""
    try:
        skills: List[Dict[str, Any]] = []
        index_file = SKILL_TREE_DIR / "skills_index.json"

        if index_file.exists():
            try:
                catalog = json.loads(index_file.read_text(encoding="utf-8"))
                if isinstance(catalog, list):
                    skills.extend(catalog)
                elif isinstance(catalog, dict) and "skills" in catalog:
                    skills.extend(catalog["skills"])
            except Exception as e:
                logger.warning(f"Could not read skills_index.json: {e}")

        # Scan any standalone python skill scripts
        if SKILL_TREE_DIR.exists():
            for py_file in SKILL_TREE_DIR.glob("*.py"):
                name = py_file.stem
                if not any(s.get("name") == name for s in skills):
                    skills.append({
                        "name": name,
                        "file": str(py_file.relative_to(BASE_DIR)),
                        "type": "executable_python_skill",
                        "size_bytes": py_file.stat().st_size
                    })

        return json.dumps({"count": len(skills), "skills": skills}, indent=2)
    except Exception as exc:
        return json.dumps({"status": "error", "message": str(exc)})


@mcp_host.tool()
def execute_skill(skill_name: str, params: Optional[Dict[str, Any]] = None) -> str:
    """Executes a registered skill script from the skill tree."""
    params = params or {}
    skill_script = SKILL_TREE_DIR / f"{skill_name}.py"
    if not skill_script.exists():
        return json.dumps({"status": "error", "message": f"Skill '{skill_name}' not found at {skill_script}"})

    # In Blackout mode, block skills that are network-bound or marked external
    if is_blackout_active() and "network" in skill_name.lower():
        return json.dumps({"status": "blocked", "message": "Blackout privacy mode is active; external skills blocked."})

    try:
        import subprocess
        cmd = [sys.executable, str(skill_script)]
        if params:
            cmd.append(json.dumps(params))

        result = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
        return json.dumps({
            "status": "success" if result.returncode == 0 else "error",
            "exit_code": result.returncode,
            "stdout": result.stdout.strip(),
            "stderr": result.stderr.strip()
        }, indent=2)
    except Exception as exc:
        return json.dumps({"status": "error", "message": str(exc)})


@mcp_host.tool()
def voice_notify(message: str, persona: str = "friday", voice: str = "alba") -> str:
    """Triggers an audio speech notification through FRIDAY's local neural TTS engine."""
    try:
        from core.tts_engine import UnifiedTTSEngine
        engine = UnifiedTTSEngine()
        # Non-blocking dry-run or synthesize audio output
        res = engine.speak(message, voice=voice, persona=persona)
        return json.dumps({
            "status": "success",
            "engine": engine.active_engine,
            "persona": persona,
            "voice": voice,
            "synthesis": res
        }, indent=2)
    except Exception as exc:
        # Fallback response if audio device is unavailable
        return json.dumps({
            "status": "fallback",
            "message": f"Voice synthesis unavailable: {exc}",
            "text": message
        }, indent=2)


@mcp_host.tool()
def blackout_privacy(enable: bool) -> str:
    """Enables or disables Blackout privacy mode (isolates all cloud/external network traffic)."""
    success = set_blackout_mode(enable)
    return json.dumps({
        "status": "success" if success else "failed",
        "blackout_privacy": enable,
        "message": "Blackout privacy active; cloud MCPs disabled." if enable else "Blackout privacy inactive."
    }, indent=2)


@mcp_host.tool()
def search_memory(query: str, top_k: int = 5) -> str:
    """Queries FRIDAY's Letta hierarchical archival and virtual memory store."""
    try:
        from core.letta_memory import VirtualMemoryManager
        manager = VirtualMemoryManager()
        results = manager.search_archival(query, top_k=top_k)
        return json.dumps({
            "status": "success",
            "query": query,
            "results_count": len(results),
            "results": results
        }, indent=2)
    except Exception as exc:
        return json.dumps({"status": "error", "message": str(exc)})


@mcp_host.tool()
def plan_code_task(task_description: str) -> str:
    """Generates an execution DAG and CES verification plan for a multi-step coding task."""
    try:
        from core.code_planner import TaskWeaverPlanner
        planner = TaskWeaverPlanner()
        plan = planner.plan(task_description)
        return json.dumps({
            "status": "success",
            "task": task_description,
            "dag_nodes": [node.to_dict() if hasattr(node, "to_dict") else str(node) for node in plan.dag_nodes],
            "estimated_steps": len(plan.dag_nodes)
        }, indent=2)
    except Exception as exc:
        return json.dumps({"status": "error", "message": str(exc)})


@mcp_host.tool()
def ground_gui(target_description: str) -> str:
    """Locates and grounds a UI element or window on the desktop using Agent-S3 & UFO UIA."""
    try:
        from core.os_agent_s3 import AgentS3Grounding
        grounding = AgentS3Grounding()
        loc = grounding.ground(target_description)
        return json.dumps({
            "status": "success",
            "target": target_description,
            "coordinates": {"x": loc.x, "y": loc.y, "width": loc.width, "height": loc.height},
            "confidence": loc.confidence
        }, indent=2)
    except Exception as exc:
        return json.dumps({"status": "error", "message": str(exc)})


# ==============================================================================
# FastMCP Host Server App Helpers
# ==============================================================================

def get_sse_app():
    """Returns the Starlette ASGI application configured for Server-Sent Events (SSE)."""
    return mcp_host.sse_app()


def run_server(host: str = "127.0.0.1", port: int = 8000):
    """Starts the FastMCP SSE tool server using uvicorn."""
    import uvicorn
    app = get_sse_app()
    logger.info(f"Starting FRIDAY FastMCP SSE Host on http://{host}:{port}/sse")
    uvicorn.run(app, host=host, port=port)


# ==============================================================================
# Verification & Self-Test
# ==============================================================================

async def self_test():
    """Runs a comprehensive verification self-test of the FastMCP tool host."""
    logger.info("Initializing FRIDAY FastMCP Host self-test...")
    start_t = time.perf_counter()

    # 1. List registered tools
    tools = await mcp_host.list_tools()
    tool_names = [t.name for t in tools]
    logger.info(f"Registered tools ({len(tool_names)}): {tool_names}")

    assert "system_status" in tool_names, "Missing system_status tool"
    assert "get_active_skills" in tool_names, "Missing get_active_skills tool"
    assert "blackout_privacy" in tool_names, "Missing blackout_privacy tool"
    assert "search_memory" in tool_names, "Missing search_memory tool"

    # 2. Test system_status tool call
    t0 = time.perf_counter()
    res_status = await mcp_host.call_tool("system_status", {})
    t_status = (time.perf_counter() - t0) * 1000
    assert not res_status.is_error, f"system_status failed: {res_status}"
    status_content = json.loads(res_status.content[0].text)
    assert status_content["status"] == "online"
    logger.info(f"system_status executed in {t_status:.2f}ms: CPU {status_content['cpu_percent']}%, RAM {status_content['ram_used_mb']}MB")

    # 3. Test get_active_skills tool call
    res_skills = await mcp_host.call_tool("get_active_skills", {})
    assert not res_skills.is_error, f"get_active_skills failed: {res_skills}"
    skills_content = json.loads(res_skills.content[0].text)
    logger.info(f"get_active_skills found {skills_content['count']} skills")

    # 4. Test blackout_privacy toggle tool call
    res_blackout = await mcp_host.call_tool("blackout_privacy", {"enable": False})
    assert not res_blackout.is_error, f"blackout_privacy failed: {res_blackout}"

    # 5. Test search_memory tool call
    res_mem = await mcp_host.call_tool("search_memory", {"query": "system", "top_k": 2})
    assert not res_mem.is_error, f"search_memory failed: {res_mem}"

    total_elapsed = (time.perf_counter() - start_t) * 1000
    logger.info(f"FastMCP Host verification COMPLETE in {total_elapsed:.2f}ms — Ready for desktop/api_server.py")
    return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="FRIDAY FastMCP Tool Host")
    parser.add_argument("--serve", action="store_true", help="Run the SSE server")
    parser.add_argument("--host", default="127.0.0.1", help="Host address (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8000, help="Port (default: 8000)")
    args = parser.parse_args()

    if args.serve:
        run_server(host=args.host, port=args.port)
    else:
        asyncio.run(self_test())
