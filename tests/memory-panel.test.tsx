import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryPanel } from "../src/components/sidebar/MemoryPanel";
import type { Fact } from "@/lib/types";

describe("MemoryPanel Component", () => {
  const sampleFacts: Fact[] = [
    {
      id: "fact-1",
      subject: "User Profile & Role",
      value: "Senior software engineer working on Windows desktop runtime.",
      confidence: 0.95,
      created_at: 1730000000000,
      source_message_id: "user-direct",
    },
    {
      id: "fact-2",
      subject: "Writing Preferences",
      value: "Prefers concise, token-first design and zero generic placeholders.",
      confidence: 0.88,
      created_at: 1730100000000,
      source_message_id: "turn-42",
    },
  ];

  it("renders memory panel header with associative memory title and record count", () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryPanel, {
        facts: sampleFacts,
        onDeleteFact: vi.fn(),
        onBulkClearFacts: vi.fn(),
      })
    );

    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Memory Management Panel"');
    expect(html).toContain("Associative Memory");
    expect(html).toContain(">2<");
    expect(html).toContain("Clear All");
  });

  it("renders fact cards with subjects, value previews, and confidence telemetry", () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryPanel, {
        facts: sampleFacts,
        onDeleteFact: vi.fn(),
        onBulkClearFacts: vi.fn(),
      })
    );

    expect(html).toContain("User Profile &amp; Role");
    expect(html).toContain("Senior software engineer working on Windows desktop runtime.");
    expect(html).toContain("95%");
    expect(html).toContain("Writing Preferences");
    expect(html).toContain("88%");
  });

  it("renders selected record details inspector drawer", () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryPanel, {
        facts: sampleFacts,
        onDeleteFact: vi.fn(),
        onBulkClearFacts: vi.fn(),
      })
    );

    expect(html).toContain("Record Details");
    expect(html).toContain("95% confidence");
  });

  it("renders empty state placeholder when no memories are saved", () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryPanel, {
        facts: [],
        onDeleteFact: vi.fn(),
        onBulkClearFacts: vi.fn(),
      })
    );

    expect(html).toContain("No memories stored yet");
    expect(html).toContain("Conversations and extracted facts will appear here.");
    expect(html).not.toContain("Clear All");
  });

  it("renders loading state indicator when isLoading is true", () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryPanel, {
        facts: [],
        isLoading: true,
        onDeleteFact: vi.fn(),
        onBulkClearFacts: vi.fn(),
      })
    );

    expect(html).toContain("Loading saved memory…");
  });
});
