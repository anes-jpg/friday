"""desktop/resources_mcp.py
FRIDAY v4 Monochrome UI & 3D Holodeck Resource MCP Server (Items #75 to #85).

Exposes mcp://friday-v4/... resources strictly adhering to the Minimal Monochrome Orb
and 3D Holodeck design system (Zero Glassmorphism, Zero Cyberpunk, Solid High-Contrast Tokens).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from mcp.server import MCPServer

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("friday.resources_mcp")

# MCP Server instance
resource_server = MCPServer(
    "friday-resources-mcp",
    description="FRIDAY v4 3D Holodeck & Minimal Monochrome Design Resources MCP Server."
)


# ==============================================================================
# #75: Core Design Tokens (mcp://friday-v4/design/core-tokens)
# ==============================================================================
@resource_server.resource("mcp://friday-v4/design/core-tokens")
def get_core_tokens() -> str:
    """Enforces solid dark/light tokens, zero glassmorphism, and orb layout state transitions."""
    tokens = {
        "schema_version": "4.0.0",
        "aesthetic": "Atmospheric Halftone Monochrome OS",
        "rules": {
            "no_glassmorphism": True,
            "no_cyberpunk_gradients": True,
            "solid_surfaces": True,
            "monochrome_contrast_ratio_min": 7.0,
            "active_signal_color": "oklch(68.5% 0.205 285.5)",  # Violet --color-acid active signal ONLY
        },
        "themes": {
            "dark": {
                "bg_ground": "#000000",
                "bg_surface": "#121212",
                "bg_elevated": "#1c1c1c",
                "border_hairline": "rgba(255, 255, 255, 0.08)",
                "border_strong": "rgba(255, 255, 255, 0.18)",
                "text_primary": "#f4f4f5",
                "text_secondary": "#a1a1aa",
                "text_muted": "#71717a",
            },
            "light": {
                "bg_ground": "#ffffff",
                "bg_surface": "#f4f4f5",
                "bg_elevated": "#e4e4e7",
                "border_hairline": "rgba(0, 0, 0, 0.08)",
                "border_strong": "rgba(0, 0, 0, 0.18)",
                "text_primary": "#09090b",
                "text_secondary": "#52525b",
                "text_muted": "#a1a1aa",
            },
        },
        "orb_modes": {
            "zen_fullscreen": {
                "hasMessages": False,
                "diameter_px": 280,
                "position": "center",
                "subframe_bezier": "cubic-bezier(0.22, 1, 0.36, 1)",
                "transition_duration_ms": 180,
            },
            "compact_docked": {
                "hasMessages": True,
                "diameter_px": 48,
                "position": "top-left",
                "subframe_bezier": "cubic-bezier(0.22, 1, 0.36, 1)",
                "transition_duration_ms": 180,
            },
        },
    }
    return json.dumps(tokens, indent=2)


# ==============================================================================
# #76: Ambient Widgets Schema (mcp://friday-v4/design/ambient-widgets)
# ==============================================================================
@resource_server.resource("mcp://friday-v4/design/ambient-widgets")
def get_ambient_widgets() -> str:
    """Flat monochrome widget schemas for SSE-pushed floating widgets."""
    widgets = {
        "widgets": [
            {
                "id": "github-trending",
                "type": "orbiting_pill",
                "title": "GitHub Activity",
                "orbit_radius": 180,
                "update_interval_sec": 300,
                "expand_on_hover": True,
            },
            {
                "id": "world-clock",
                "type": "orbiting_pill",
                "title": "World Time",
                "orbit_radius": 220,
                "update_interval_sec": 1,
                "tabular_nums": True,
            },
            {
                "id": "agenda-preview",
                "type": "orbiting_pill",
                "title": "Today's Agenda",
                "orbit_radius": 260,
                "expand_on_drag": True,
            },
        ],
        "topbar_labels": {
            "offline": "Offline",
            "idle": "Idle",
            "listening": "Listening",
            "thinking": "Thinking",
            "executing": "Executing",
        },
    }
    return json.dumps(widgets, indent=2)


# ==============================================================================
# #77: Three.js Holodeck Scenes (mcp://friday-v4/holodeck/threejs-scenes)
# ==============================================================================
@resource_server.resource("mcp://friday-v4/holodeck/threejs-scenes")
def get_threejs_scenes() -> str:
    """Declarative Three.js 3D scene-graph templates for Friday's 3D Holodeck."""
    scenes = {
        "holodeck_scenes": {
            "knowledge_graph_3d": {
                "camera": {"fov": 50, "near": 0.1, "far": 1000, "position": [0, 0, 150]},
                "controls": {"orbit": True, "damping": 0.05, "maxDistance": 400},
                "materials": {
                    "node_entity": {
                        "type": "MeshBasicMaterial",
                        "color": "#ffffff",
                        "wireframe": True,
                    },
                    "edge_relation": {
                        "type": "LineBasicMaterial",
                        "color": "rgba(255,255,255,0.2)",
                        "linewidth": 1,
                    },
                },
                "lighting": {"ambient_intensity": 1.0, "color": "#ffffff"},
            },
            "system_mesh_grid": {
                "type": "PlaneGeometry",
                "width": 500,
                "height": 500,
                "wireframe": True,
                "color": "#1a1a1a",
                "rotation": [-1.57079, 0, 0],
            },
        }
    }
    return json.dumps(scenes, indent=2)


# ==============================================================================
# #78: Shaders & 3D Models (mcp://friday-v4/holodeck/shaders-models)
# ==============================================================================
@resource_server.resource("mcp://friday-v4/holodeck/shaders-models")
def get_shaders_models() -> str:
    """Procedural Three.js vertex displacement shaders and 3D primitives for the Orb."""
    data = {
        "shaders": {
            "orb_vertex_displacement": {
                "vertex_shader": """
                    uniform float uTime;
                    uniform float uAudioIntensity;
                    varying vec3 vNormal;
                    void main() {
                        vNormal = normal;
                        vec3 pos = position;
                        float disp = sin(pos.x * 4.0 + uTime * 2.0) * cos(pos.y * 4.0 + uTime * 2.0) * (0.05 + uAudioIntensity * 0.15);
                        pos += normal * disp;
                        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
                    }
                """,
                "fragment_shader": """
                    uniform vec3 uColor;
                    varying vec3 vNormal;
                    void main() {
                        float intensity = pow(0.6 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 2.0);
                        gl_FragColor = vec4(uColor + vec3(intensity * 0.3), 1.0);
                    }
                """,
            }
        },
        "primitives": ["SphereGeometry", "IcosahedronGeometry", "TorusKnotGeometry"],
    }
    return json.dumps(data, indent=2)


# ==============================================================================
# #79: Monochrome WebGL Math (mcp://friday-v4/holodeck/monochrome-webgl)
# ==============================================================================
@resource_server.resource("mcp://friday-v4/holodeck/monochrome-webgl")
def get_monochrome_webgl() -> str:
    """Three.js NET and WAVES particle math strictly locked to monochrome grayscale."""
    math_spec = {
        "vanta_monochrome_config": {
            "waves": {
                "color": "0x141414",
                "shininess": 10.0,
                "waveHeight": 12.0,
                "waveSpeed": 0.4,
                "zoom": 0.85,
                "backgroundAlpha": 1.0,
                "backgroundColor": "0x000000",
            },
            "net": {
                "color": "0xffffff",
                "backgroundColor": "0x0a0a0a",
                "points": 10.0,
                "maxDistance": 22.0,
                "spacing": 18.0,
                "showDots": True,
            },
        },
        "allowed_palette": ["0x000000", "0x0a0a0a", "0x141414", "0x262626", "0xffffff"],
    }
    return json.dumps(math_spec, indent=2)


# ==============================================================================
# #80: Voice UI Primitives (mcp://friday-v4/components/voice-primitives)
# ==============================================================================
@resource_server.resource("mcp://friday-v4/components/voice-primitives")
def get_voice_primitives() -> str:
    """Minimal monochrome audio frequency bars and microphone device selector schema."""
    components = {
        "voice_visualizer": {
            "type": "AudioFrequencyBars",
            "bars_count": 24,
            "max_height_px": 32,
            "bar_width_px": 2,
            "bar_gap_px": 2,
            "color_idle": "rgba(255, 255, 255, 0.2)",
            "color_active": "#ffffff",
        },
        "device_selector": {
            "type": "DropdownMenu",
            "style": "solid-monochrome",
            "border": "1px solid rgba(255, 255, 255, 0.1)",
            "bg": "#121212",
        },
    }
    return json.dumps(components, indent=2)


# ==============================================================================
# #81: Structured Flow Config Schema (mcp://friday-v4/schemas/flow-config)
# ==============================================================================
@resource_server.resource("mcp://friday-v4/schemas/flow-config")
def get_flow_config_schema() -> str:
    """JSON schema for authoring and validating structured multi-step voice conversation flows."""
    schema = {
        "$schema": "http://json-schema.org/draft-07/schema#",
        "title": "FridayVoiceFlowConfig",
        "type": "object",
        "required": ["flow_id", "nodes", "edges"],
        "properties": {
            "flow_id": {"type": "string"},
            "title": {"type": "string"},
            "nodes": {
                "type": "array",
                "items": {
                    "type": "object",
                    "required": ["id", "type"],
                    "properties": {
                        "id": {"type": "string"},
                        "type": {"type": "string", "enum": ["listen", "say", "execute", "branch", "confirm"]},
                        "payload": {"type": "object"},
                    },
                },
            },
            "edges": {
                "type": "array",
                "items": {
                    "type": "object",
                    "required": ["source", "target"],
                    "properties": {
                        "source": {"type": "string"},
                        "target": {"type": "string"},
                        "condition": {"type": "string"},
                    },
                },
            },
        },
    }
    return json.dumps(schema, indent=2)


# ==============================================================================
# #82: Approval Card Primitives (mcp://friday-v4/components/approval-cards)
# ==============================================================================
@resource_server.resource("mcp://friday-v4/components/approval-cards")
def get_approval_cards() -> str:
    """Monochrome 1-click confirmation card feed matching OpenDuetApproval.tsx."""
    spec = {
        "tiers": {
            "green": {
                "requires_user_action": False,
                "timeout_sec": 0,
                "narration": "silent_execution_past_tense",
            },
            "amber": {
                "requires_user_action": True,
                "timeout_sec": 8,
                "auto_accept_on_timeout": True,
                "phrase_confirm": "go ahead",
            },
            "red": {
                "requires_user_action": True,
                "timeout_sec": 0,
                "auto_accept_on_timeout": False,
                "requires_typed_or_explicit_confirm": True,
            },
        },
        "styling": {
            "border_radius": "8px",
            "border": "1px solid rgba(255, 255, 255, 0.12)",
            "background": "#141414",
        },
    }
    return json.dumps(spec, indent=2)


# ==============================================================================
# #83: Screen Inspector Component (mcp://friday-v4/components/screen-inspector)
# ==============================================================================
@resource_server.resource("mcp://friday-v4/components/screen-inspector")
def get_screen_inspector() -> str:
    """Live browser/DOM trajectory stream specification for ScreenPanel.tsx."""
    spec = {
        "component": "ScreenInspector",
        "target_panel": "ScreenPanel.tsx",
        "stream_type": "mjpeg_or_bitmap_snapshots",
        "max_frame_rate_fps": 15,
        "bounding_box_overlay": {
            "color": "#ffffff",
            "border_style": "1px dashed #ffffff",
            "show_labels": True,
        },
    }
    return json.dumps(spec, indent=2)


# ==============================================================================
# #84: Headless ComfyUI Node Graph (mcp://friday-v4/media/comfy-workflows)
# ==============================================================================
@resource_server.resource("mcp://friday-v4/media/comfy-workflows")
def get_comfy_workflows() -> str:
    """Headless ComfyUI JSON node-graph workflows for local GPU texture generation."""
    workflows = {
        "workflows": {
            "holodeck_texture_generate": {
                "description": "Procedural heightmap and normal map generation for 3D terrain.",
                "nodes": {
                    "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "sdxl_base.safetensors"}},
                    "2": {"class_type": "CLIPTextEncode", "inputs": {"text": "monochrome grayscale geometric terrain grid"}},
                    "3": {"class_type": "KSampler", "inputs": {"steps": 20, "cfg": 7.0, "sampler_name": "euler"}},
                    "4": {"class_type": "VAEDecode", "inputs": {}},
                    "5": {"class_type": "SaveImage", "inputs": {"filename_prefix": "holodeck_texture"}},
                },
            }
        }
    }
    return json.dumps(workflows, indent=2)


# ==============================================================================
# #85: Community MCP Directory (mcp://friday-v4/registry/mcp-directory)
# ==============================================================================
@resource_server.resource("mcp://friday-v4/registry/mcp-directory")
def get_mcp_directory() -> str:
    """Local JSON directory of community MCP servers wired into Friday's Plugin Marketplace."""
    directory = {
        "plugins": [
            {"id": "github", "name": "GitHub Operations", "category": "DevOps", "installed": True},
            {"id": "slack", "name": "Slack Communicator", "category": "Communication", "installed": True},
            {"id": "sqlite", "name": "SQLite Analytics", "category": "Database", "installed": True},
            {"id": "postgres", "name": "Postgres Manager", "category": "Database", "installed": True},
            {"id": "sentry", "name": "Sentry Error Triage", "category": "Observability", "installed": True},
            {"id": "crawl4ai", "name": "Crawl4AI Web Scraper", "category": "Web Scraping", "installed": True},
        ]
    }
    return json.dumps(directory, indent=2)


# ==============================================================================
# App Runner & Self-Test
# ==============================================================================

def get_sse_app():
    """Returns the Starlette ASGI application for streaming resources."""
    return resource_server.sse_app()


def run_server(host: str = "127.0.0.1", port: int = 8001):
    """Runs the Resource MCP Server with uvicorn."""
    import uvicorn
    app = get_sse_app()
    logger.info(f"Starting FRIDAY Resource MCP Server on http://{host}:{port}/sse")
    uvicorn.run(app, host=host, port=port)


async def self_test():
    """Verifies all 11 MCP resources are registered and readable."""
    logger.info("Initializing Resource MCP Server self-test...")
    start_t = time.perf_counter()

    expected_uris = [
        "mcp://friday-v4/design/core-tokens",
        "mcp://friday-v4/design/ambient-widgets",
        "mcp://friday-v4/holodeck/threejs-scenes",
        "mcp://friday-v4/holodeck/shaders-models",
        "mcp://friday-v4/holodeck/monochrome-webgl",
        "mcp://friday-v4/components/voice-primitives",
        "mcp://friday-v4/schemas/flow-config",
        "mcp://friday-v4/components/approval-cards",
        "mcp://friday-v4/components/screen-inspector",
        "mcp://friday-v4/media/comfy-workflows",
        "mcp://friday-v4/registry/mcp-directory",
    ]

    resources = await resource_server.list_resources()
    listed_uris = [str(r.uri) for r in resources]
    logger.info(f"Registered resources count: {len(listed_uris)}")

    for uri in expected_uris:
        assert uri in listed_uris, f"Missing expected resource URI: {uri}"
        t0 = time.perf_counter()
        content = await resource_server.read_resource(uri)
        read_elapsed = (time.perf_counter() - t0) * 1000
        assert len(content) > 0, f"Empty content returned for {uri}"
        parsed = json.loads(content[0].content)
        assert isinstance(parsed, dict), f"Expected JSON object for {uri}"
        logger.info(f"Resource OK ({read_elapsed:.2f}ms): {uri}")

    total_elapsed = (time.perf_counter() - start_t) * 1000
    logger.info(f"Resource MCP Server self-test COMPLETE in {total_elapsed:.2f}ms — All 11 resources verified.")
    return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="FRIDAY Resource MCP Server")
    parser.add_argument("--serve", action="store_true", help="Run the SSE resource server")
    parser.add_argument("--host", default="127.0.0.1", help="Host address (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8001, help="Port (default: 8001)")
    args = parser.parse_args()

    if args.serve:
        run_server(host=args.host, port=args.port)
    else:
        asyncio.run(self_test())
