import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  OpenDuetApproval,
  type PendingToolApproval,
} from "../src/components/center/OpenDuetApproval";

describe("OpenDuetApproval Component", () => {
  const baseApproval: PendingToolApproval = {
    id: "approval-1",
    toolName: "run_terminal_command",
    actionType: "shell_execution",
    target: "powershell.exe -Command git status",
    commandOrPayload: "git status --porcelain",
    reason: "Inspect repository state before applying updates",
    riskTier: "amber",
    createdAt: Date.now(),
    autoTimeoutSeconds: 8,
  };

  it("renders with alertdialog accessibility semantics and tool details", () => {
    const html = renderToStaticMarkup(
      React.createElement(OpenDuetApproval, {
        approval: baseApproval,
        onApprove: vi.fn(),
        onDeny: vi.fn(),
      })
    );

    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('id="approval-title-approval-1"');
    expect(html).toContain("run_terminal_command");
    expect(html).toContain("powershell.exe -Command git status");
    expect(html).toContain("Inspect repository state before applying updates");
  });

  it("renders amber risk badge and auto-timeout countdown", () => {
    const html = renderToStaticMarkup(
      React.createElement(OpenDuetApproval, {
        approval: baseApproval,
        onApprove: vi.fn(),
        onDeny: vi.fn(),
      })
    );

    expect(html).toContain("amber");
    expect(html).toContain("Auto in 8s");
  });

  it("renders green risk badge for safe auto-eligible actions", () => {
    const greenApproval: PendingToolApproval = {
      ...baseApproval,
      id: "approval-2",
      actionType: "general_tool",
      riskTier: "green",
      autoTimeoutSeconds: undefined,
    };

    const html = renderToStaticMarkup(
      React.createElement(OpenDuetApproval, {
        approval: greenApproval,
        onApprove: vi.fn(),
        onDeny: vi.fn(),
      })
    );

    expect(html).toContain("green");
    expect(html).toContain("border-emerald-500/20");
    expect(html).not.toContain("Auto in");
  });

  it("renders red high-impact tier with expanded payload code block", () => {
    const redApproval: PendingToolApproval = {
      ...baseApproval,
      id: "approval-3",
      actionType: "process_termination",
      riskTier: "red",
      commandOrPayload: "kill -9 4120",
      autoTimeoutSeconds: undefined,
    };

    const html = renderToStaticMarkup(
      React.createElement(OpenDuetApproval, {
        approval: redApproval,
        onApprove: vi.fn(),
        onDeny: vi.fn(),
      })
    );

    expect(html).toContain("red");
    expect(html).toContain("border-rose-500/40");
    expect(html).toContain("kill -9 4120");
    expect(html).toContain("<pre");
  });

  it("renders session persistence toggle and standard confirmation affordances", () => {
    const html = renderToStaticMarkup(
      React.createElement(OpenDuetApproval, {
        approval: baseApproval,
        onApprove: vi.fn(),
        onDeny: vi.fn(),
      })
    );

    expect(html).toContain("Always allow for this session");
    expect(html).toContain("Deny (Esc)");
    expect(html).toContain("Approve (⌘↵)");
  });
});
