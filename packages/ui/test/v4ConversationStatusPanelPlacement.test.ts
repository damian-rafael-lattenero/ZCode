/** @vitest-environment jsdom */

import { createElement, type ReactNode } from "react";
import { cleanup, render, screen } from "./fork-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TID_CHAT_SUMMARY_PANEL } from "@zcode/shared/test-ids";
import type { GitRepositorySummary } from "@zcode/shared";

vi.mock("@/ControlHintTooltip.js", () => ({
  ControlHintTooltip: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@/GitActionMenu.js", () => ({
  GitActionMenu: () => createElement("div", { "data-testid": "mock-git-action-menu" }),
}));

vi.mock("@/GitBranchSwitcher.js", () => ({
  GitBranchSwitcher: () => createElement("div", { "data-testid": "mock-git-branch-switcher" }),
}));

vi.mock("@/components/ui/dropdown-menu.js", () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => createElement("div", null, children),
  DropdownMenuContent: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
  DropdownMenuRadioGroup: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
  DropdownMenuRadioItem: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@/components/ui/collapsible.js", () => ({
  Collapsible: ({ children, ...props }: { children: ReactNode }) =>
    createElement("div", props, children),
  CollapsibleTrigger: ({ children }: { children: ReactNode }) => children,
  CollapsibleContent: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
}));

vi.mock("@/i18n/IntlProvider.js", () => ({
  useZCodeIntl: () => ({
    intl: {
      formatMessage: ({ id }: { id: string }) => id,
    },
    locale: "zh-CN",
  }),
}));

const repositorySummary: GitRepositorySummary = {
  workspacePath: "/repo",
  repoRoot: "/repo",
  workspaceInRepoPath: "",
  autoRefreshWatchPaths: [],
  branchName: "main",
  trackingBranchName: "origin/main",
  headRefType: "branch",
  ahead: 0,
  behind: 0,
  isDirty: true,
  isGitAvailable: true,
  isRepository: true,
};

afterEach(() => {
  cleanup();
});

function renderPanel(props: Record<string, unknown>) {
  return import("@/v4/ConversationStatusPanel.js").then(({ ConversationStatusPanel }) =>
    render(
      createElement(ConversationStatusPanel, {
        workspacePath: "/repo",
        gitSummary: repositorySummary,
        gitDirtyFileCount: 1,
        gitWorktreeChangeSummary: { added: 12, removed: 3 },
        onRefreshGit: vi.fn(),
        ...props,
      }),
    ),
  );
}

describe("ConversationStatusPanel placement", () => {
  it("docked in the composer row: compact capsule in flow, never absolute", async () => {
    await renderPanel({ placement: "composer" });
    const panel = screen.getByTestId(TID_CHAT_SUMMARY_PANEL);
    // Vendor capsules never auto-expand above the input; the user's click expands.
    expect(panel.getAttribute("data-display-mode")).toBe("mini");
    const wrapper = panel.parentElement;
    expect(wrapper?.className).toContain("relative");
    expect(wrapper?.className).not.toContain("absolute");
  });

  it("corner mount keeps the floating absolute wrapper", async () => {
    await renderPanel({ placement: "corner" });
    const panel = screen.getByTestId(TID_CHAT_SUMMARY_PANEL);
    const wrapper = panel.parentElement;
    expect(wrapper?.className).toContain("absolute");
    expect(wrapper?.className).toContain("top-0");
  });

  it("ComposerStatusRow renders the status row above the input", async () => {
    const { ComposerStatusRow } = await import("@/v4/ConversationStatusPanel.js");
    render(createElement(ComposerStatusRow, null, createElement("span", null, "status")));
    expect(screen.getByTestId("composer-status-row")).toBeTruthy();
  });
});
