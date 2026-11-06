import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  TopBar,
  TITLE_CASE_STATUS_LABELS,
  type FridayOrbState,
} from "../src/components/topbar/TopBar";

describe("TopBar Component", () => {
  it("renders FRIDAY identity wordmark and model name", () => {
    const html = renderToStaticMarkup(
      React.createElement(TopBar, {
        status: "idle",
        modelName: "GLM-4-Voice / Local-ONNX",
      })
    );

    expect(html).toContain('role="banner"');
    expect(html).toContain("FRIDAY");
    expect(html).toContain("GLM-4-Voice / Local-ONNX");
  });

  it("renders friendly Title Case status labels for all states", () => {
    const states: FridayOrbState[] = [
      "idle",
      "offline",
      "listening",
      "thinking",
      "speaking",
      "error",
    ];

    states.forEach((st) => {
      const html = renderToStaticMarkup(
        React.createElement(TopBar, {
          status: st,
        })
      );
      const expectedLabel = TITLE_CASE_STATUS_LABELS[st];
      expect(html).toContain(expectedLabel);
    });
  });

  it("renders Blackout privacy PRIVATE seal when isBlackoutMode is true", () => {
    const htmlWithBlackout = renderToStaticMarkup(
      React.createElement(TopBar, {
        status: "idle",
        isBlackoutMode: true,
      })
    );
    expect(htmlWithBlackout).toContain("PRIVATE");
    expect(htmlWithBlackout).toContain('aria-label="Blackout privacy mode active"');

    const htmlWithoutBlackout = renderToStaticMarkup(
      React.createElement(TopBar, {
        status: "idle",
        isBlackoutMode: false,
      })
    );
    expect(htmlWithoutBlackout).not.toContain("PRIVATE");
  });

  it("renders hardware vitals telemetry with tabular-telemetry class", () => {
    const html = renderToStaticMarkup(
      React.createElement(TopBar, {
        status: "thinking",
        cpuPercent: 12,
        memoryMb: 4096,
        latencyMs: 140,
      })
    );

    expect(html).toContain("tabular-telemetry");
    expect(html).toContain("12%");
    expect(html).toContain("4.0GB");
    expect(html).toContain("140ms");
  });

  it("renders microphone mute state controls", () => {
    const htmlActive = renderToStaticMarkup(
      React.createElement(TopBar, {
        status: "listening",
        isMuted: false,
        onToggleMute: vi.fn(),
      })
    );
    expect(htmlActive).toContain("Active");
    expect(htmlActive).toContain('aria-label="Mute microphone"');

    const htmlMuted = renderToStaticMarkup(
      React.createElement(TopBar, {
        status: "idle",
        isMuted: true,
        onToggleMute: vi.fn(),
      })
    );
    expect(htmlMuted).toContain("Muted");
    expect(htmlMuted).toContain('aria-label="Unmute microphone"');
  });
});
