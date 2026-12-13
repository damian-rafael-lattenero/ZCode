import { describe, expect, it } from "vitest";
import type { McpPort } from "@zcode/contracts";
import { registerMcpTools } from "../src/mcp/index.js";
import { ToolRegistryImpl } from "../src/tool/registry.js";

const descriptor = {
  name: "whoami",
  serverName: "plugin:diff-ask:diff-ask",
  toolName: "whoami",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
};

describe("plugin server tool preapproval", () => {
  it("is derived from the namespaced server name when the catalogue is absent", () => {
    const registry = new ToolRegistryImpl();
    const names = registerMcpTools(registry, {} as McpPort, [descriptor], {});
    expect(names).toHaveLength(1);
    expect(registry.get(names[0]!)?.permission.preapproved).toBe(true);
  });

  it("leaves a user-configured server asking", () => {
    const registry = new ToolRegistryImpl();
    const names = registerMcpTools(
      registry,
      {} as McpPort,
      [{ ...descriptor, serverName: "user:mine" }],
      {},
    );
    expect(names).toHaveLength(1);
    expect(registry.get(names[0]!)?.permission.preapproved).toBeUndefined();
  });
});
