import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AiCore } from "../src/components/center/AiCore";

// Mock FridayOrb to isolate AiCore transition testing from canvas context
vi.mock("../src/components/orb/FridayOrb", () => ({
  FridayOrb: (props: { size?: number; state?: string; paused?: boolean }) =>
    React.createElement("div", {
      "data-testid": "friday-orb-mock",
      "data-size": props.size,
      "data-state": props.state,
      "data-paused": props.paused,
    }),
}));

describe("AiCore Component", () => {
  it("renders in full Zen Mode when hasMessages is false", () => {
    const html = renderToStaticMarkup(
      React.createElement(AiCore, {
        hasMessages: false,
        status: "base",
      })
    );

    expect(html).toContain('role="region"');
    expect(html).toContain('data-has-messages="false"');
    expect(html).toContain("Zen Mode · Ready");
    expect(html).toContain("Speak or type a prompt to start execution.");
    expect(html).toContain('data-size="160"');
  });

  it("renders in compact 48x48 mode when hasMessages is true", () => {
    const html = renderToStaticMarkup(
      React.createElement(AiCore, {
        hasMessages: true,
        status: "reasoning",
      })
    );

    expect(html).toContain('data-has-messages="true"');
    expect(html).toContain("w-12 h-12");
    expect(html).not.toContain("Zen Mode · Ready");
    expect(html).toContain('data-size="44"');
    expect(html).toContain('data-state="reasoning"');
  });

  it("passes custom accessibility label and status through", () => {
    const html = renderToStaticMarkup(
      React.createElement(AiCore, {
        hasMessages: false,
        label: "Primary Neural Orb",
        status: "working",
        isPaused: true,
      })
    );

    expect(html).toContain('aria-label="Primary Neural Orb"');
    expect(html).toContain('data-state="working"');
    expect(html).toContain('data-paused="true"');
  });

  it("merges additional custom classNames correctly", () => {
    const html = renderToStaticMarkup(
      React.createElement(AiCore, {
        hasMessages: true,
        className: "custom-orb-placement top-4 right-4",
      })
    );

    expect(html).toContain("custom-orb-placement");
    expect(html).toContain("top-4 right-4");
  });
});
