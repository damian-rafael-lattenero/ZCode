/** @vitest-environment jsdom */

// The background Bash detail pane must name its producer: the command the terminal
// received, its state, when it started, and the failure code when the runtime refuses.
// The wire only carries the output tail, so command/start ride the side-tab request.

import { createElement } from "react";
import { cleanup, render, screen } from "./fork-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BackgroundBashSidePaneTab } from "@/lib/workspaceSidePane.js";

const preview = vi.hoisted(() => ({
  latest: null as Record<string, unknown> | null,
  error: null as string | null,
  errorCode: null as string | null,
}));

vi.mock("@/hooks/useBackgroundBashOutput.js", () => ({
  useBackgroundBashOutput: () => ({
    latest: preview.latest,
    display: preview.latest,
    error: preview.error,
    errorCode: preview.errorCode,
    refresh: vi.fn(),
    following: true,
    pause: vi.fn(),
    resume: vi.fn(),
  }),
}));

vi.mock("@/i18n/IntlProvider.js", () => ({
  useZCodeIntl: () => ({
    intl: { formatMessage: ({ id }: { id: string }) => id },
    locale: "en-US",
  }),
}));

function tab(overrides: Partial<BackgroundBashSidePaneTab> = {}): BackgroundBashSidePaneTab {
  return {
    id: "bash-tab-1",
    type: "bash-output",
    workspaceKey: "/repo",
    ownerTaskId: "session-1",
    workspacePath: "/repo",
    rootSessionId: "session-1",
    sessionId: "session-1",
    workId: "exec_abc",
    title: "Watch the API logs",
    command: "tail -f /var/log/api.log",
    startedAt: Date.UTC(2026, 11, 1, 15, 42, 10),
    ...overrides,
  };
}

function output(overrides: Record<string, unknown> = {}) {
  return {
    kind: "output",
    workId: "exec_abc",
    status: "running",
    output: "line one\nline two\n",
    truncated: false,
    outputPath: "/tmp/zcode/exec_abc.output",
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  preview.latest = null;
  preview.error = null;
  preview.errorCode = null;
});

async function renderPane(tabValue: BackgroundBashSidePaneTab) {
  const { BackgroundBashOutputSidePane } = await import(
    "@/app-shell/BackgroundBashOutputSidePane.js"
  );
  render(createElement(BackgroundBashOutputSidePane, { tab: tabValue, visible: true }));
}

describe("BackgroundBashOutputSidePane identity header", () => {
  it("shows the command the terminal received, not just its human title", async () => {
    preview.latest = output();
    await renderPane(tab());

    const command = screen.getByTestId("background-bash-command");
    expect(command.textContent).toContain("tail -f /var/log/api.log");
    expect(screen.getByTestId("background-bash-work-id").textContent).toBe("exec_abc");
    expect(screen.getByTestId("background-bash-output").textContent).toContain("line two");
  });

  it("reports the live status and the start time", async () => {
    preview.latest = output();
    await renderPane(tab());

    expect(screen.getByTestId("background-bash-status").textContent).toBe(
      "bashOutput.status.running",
    );
    expect(screen.getByTestId("background-bash-statusbar").textContent).toMatch(
      /\d{1,2}:\d{2}:\d{2}/u,
    );
  });

  it("falls back to the title when the command was not captured", async () => {
    preview.latest = output();
    await renderPane(tab({ command: undefined }));

    expect(screen.getByTestId("background-bash-command").textContent).toContain(
      "Watch the API logs",
    );
  });

  it("shows the failure code next to the message when the runtime refuses", async () => {
    preview.error = "read_failed";
    preview.errorCode = "ENOENT";
    await renderPane(tab());

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("bashOutput.error.read_failed");
    expect(alert.textContent).toContain("[ENOENT]");
  });
});
