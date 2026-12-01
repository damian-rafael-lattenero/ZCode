import { describe, expect, it } from "vitest";
import type { ToolEntry } from "../src/tool/types.js";
import type { ToolRegistry } from "../src/tool/registry.js";
import { isToolCallDetachable } from "../src/tool/executor/detached-tool-task-support.js";

type RegistryEntries = Record<string, Pick<ToolEntry, "backgrounding"> | undefined>;

function registryWith(entries: RegistryEntries): Pick<ToolRegistry, "get"> {
  return {
    get: (name: string) => entries[name] as ToolEntry | undefined,
  } as Pick<ToolRegistry, "get">;
}

describe("isToolCallDetachable — the scheduled row's backgroundable fact", () => {
  it("generic read-only tools opt in through ToolEntry.backgrounding", () => {
    expect(
      isToolCallDetachable({
        toolName: "Grep",
        registry: registryWith({ Grep: { backgrounding: { supported: true } } }),
        bashHandoffSupported: false,
        subagentHandoffSupported: false,
      }),
    ).toBe(true);
  });

  it("Bash is detachable when the execution port exposes the handoff", () => {
    expect(
      isToolCallDetachable({
        toolName: "Bash",
        registry: registryWith({}),
        bashHandoffSupported: true,
        subagentHandoffSupported: false,
      }),
    ).toBe(true);
  });

  it("Bash is not detachable when the port lacks the handoff", () => {
    expect(
      isToolCallDetachable({
        toolName: "Bash",
        registry: registryWith({}),
        bashHandoffSupported: false,
        subagentHandoffSupported: true,
      }),
    ).toBe(false);
  });

  it("Bash never borrows the generic capability (dedicated lifecycle stays authoritative)", () => {
    expect(
      isToolCallDetachable({
        toolName: "Bash",
        registry: registryWith({ Bash: { backgrounding: { supported: true } } }),
        bashHandoffSupported: false,
        subagentHandoffSupported: false,
      }),
    ).toBe(false);
  });

  it("Agent and its Task alias follow the subagent handoff port", () => {
    const input = {
      registry: registryWith({}),
      bashHandoffSupported: false,
    };
    expect(
      isToolCallDetachable({ ...input, toolName: "Agent", subagentHandoffSupported: true }),
    ).toBe(true);
    expect(
      isToolCallDetachable({ ...input, toolName: "Task", subagentHandoffSupported: true }),
    ).toBe(true);
    expect(
      isToolCallDetachable({ ...input, toolName: "Agent", subagentHandoffSupported: false }),
    ).toBe(false);
  });

  it("a plain tool with no capability on any leg stays out", () => {
    expect(
      isToolCallDetachable({
        toolName: "Write",
        registry: registryWith({ Write: {} }),
        bashHandoffSupported: true,
        subagentHandoffSupported: true,
      }),
    ).toBe(false);
  });

  it("workflow dispatch tools never advertise a handoff", () => {
    for (const toolName of ["Workflow", "CreateWorkflow", "ResumeWorkflowRun"]) {
      expect(
        isToolCallDetachable({
          toolName,
          registry: registryWith({ [toolName]: { backgrounding: { supported: true } } }),
          bashHandoffSupported: true,
          subagentHandoffSupported: true,
        }),
      ).toBe(false);
    }
  });
});
