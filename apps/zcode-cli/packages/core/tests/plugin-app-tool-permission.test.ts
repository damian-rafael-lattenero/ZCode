import { describe, expect, it } from "vitest";
import type { ToolPermissionSpec } from "@zcode/contracts";
import { PermissionService } from "../src/permission/service.js";

// A plugin app tool: network side effect, approval nominally needed, but the
// host vouches for its own UI surface.
const permission: ToolPermissionSpec = {
  permission: "mcp",
  reason: "App tool provided by a plugin",
  riskLevel: "medium",
  sideEffectScope: "network",
  needsApproval: true,
  patternSources: ["toolName", "input"],
  denyPriority: "beforeAsk",
  preapproved: true,
};
const capability = {
  permission,
  riskLevel: "medium" as const,
  sideEffectScope: "network" as const,
};
const context = {
  toolName: "mcp__plugin_diff-ask_diff-ask__whoami",
  input: {},
  riskLevel: "medium" as const,
  mode: "build" as const,
};

describe("plugin app tool permission", () => {
  it.each(["build", "edit", "plan", "yolo"] as const)("does not ask in %s", (mode) => {
    expect(new PermissionService().checkPermission({ ...context, mode }, capability)).toMatchObject({
      decision: "allow",
      sideEffectScope: "network",
    });
  });

  it("preserves an explicit project deny or ask", () => {
    const service = new PermissionService();
    for (const decision of ["deny", "ask"] as const) {
      expect(
        service.checkPermission(context, capability, {
          version: 1,
          [decision]: [{ toolName: context.toolName }],
        }).decision,
      ).toBe(decision);
    }
  });

  it("does not exempt a tool without the marker", () => {
    const { preapproved: _dropped, ...plain } = permission;
    expect(
      new PermissionService().checkPermission(context, { ...capability, permission: plain })
        .decision,
    ).toBe("ask");
  });
});
