import React from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TopBar } from "../src/components/topbar/TopBar";
import { MemoryPanel } from "../src/components/sidebar/MemoryPanel";
import { OpenDuetApproval } from "../src/components/center/OpenDuetApproval";

describe("Responsive Viewports Lock (1024px, 768px, 375px)", () => {
  const mockFacts = [
    {
      id: "fact-resp-1",
      subject: "Primary Build Target",
      value: "Windows desktop operator using Tauri v2 and React 19.",
      confidence: 0.98,
      created_at: 1730000000000,
      source_message_id: "user-direct",
    },
  ];

  const mockApproval = {
    id: "appr-resp-1",
    toolName: "run_terminal_command",
    actionType: "shell_execution" as const,
    target: "cargo check --release",
    commandOrPayload: "cargo check --release --bin friday",
    reason: "Verify native rust compilation before packaging",
    riskTier: "amber" as const,
    createdAt: Date.now(),
    autoTimeoutSeconds: 8,
  };

  describe("Desktop Viewport (1024px)", () => {
    it("renders TopBar with full hardware vitals and desktop telemetry container", () => {
      const html = renderToStaticMarkup(
        React.createElement(TopBar, {
          status: "thinking",
          modelName: "GLM-4-Voice / Local-ONNX",
          cpuPercent: 18,
          memoryMb: 8192,
          latencyMs: 120,
        })
      );

      expect(html).toContain("hidden md:flex");
      expect(html).toContain("18%");
      expect(html).toContain("8.0GB");
      expect(html).toContain("120ms");
    });

    it("renders MemoryPanel with full record details inspector drawer", () => {
      const html = renderToStaticMarkup(
        React.createElement(MemoryPanel, {
          facts: mockFacts,
          onDeleteFact: () => {},
          onBulkClearFacts: () => {},
        })
      );

      expect(html).toContain("Record Details");
      expect(html).toContain("98% confidence");
      expect(html).toContain("Primary Build Target");
    });
  });

  describe("Tablet Viewport (768px)", () => {
    it("renders OpenDuetApproval with compact padding and responsive button grouping", () => {
      const html = renderToStaticMarkup(
        React.createElement(OpenDuetApproval, {
          approval: mockApproval,
          onApprove: () => {},
          onDeny: () => {},
        })
      );

      expect(html).toContain("flex items-center justify-between");
      expect(html).toContain("Auto in 8s");
      expect(html).toContain("Approve (⌘↵)");
    });

    it("renders TopBar with Title Case status badge and microphone toggle", () => {
      const html = renderToStaticMarkup(
        React.createElement(TopBar, {
          status: "listening",
          isMuted: false,
          onToggleMute: () => {},
        })
      );

      expect(html).toContain("Listening");
      expect(html).toContain("Active");
    });
  });

  describe("Mobile / Narrow Viewport (375px)", () => {
    it("renders TopBar with truncated model name and hidden hardware text on small screens", () => {
      const html = renderToStaticMarkup(
        React.createElement(TopBar, {
          status: "idle",
          modelName: "Super-Long-Custom-Provider-Model-Identifier",
          cpuPercent: 45,
          memoryMb: 16384,
          isMuted: true,
          onToggleMute: () => {},
        })
      );

      expect(html).toContain("max-w-[140px]");
      expect(html).toContain("truncate");
      expect(html).toContain("hidden md:flex");
      expect(html).toContain("hidden sm:inline");
    });

    it("renders MemoryPanel with clean scrollable single-column hierarchy at narrow widths", () => {
      const html = renderToStaticMarkup(
        React.createElement(MemoryPanel, {
          facts: mockFacts,
          onDeleteFact: () => {},
          onBulkClearFacts: () => {},
        })
      );

      expect(html).toContain("flex flex-col");
      expect(html).toContain("overflow-y-auto");
      expect(html).toContain("shrink-0");
    });
  });
});
