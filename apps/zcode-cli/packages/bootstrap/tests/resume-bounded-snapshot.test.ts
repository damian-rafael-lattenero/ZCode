import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { createSqliteSessionStore } from "@zcode/adapters/storage";
import { zcodeProtocolMethods, zcodeSessionStateSnapshotSchema } from "@zcode/shared";
import { V4_METHODS } from "@zcode/shared/zcode-protocol-v4";
import type {
  MessageId,
  MessagePart,
  ModelId,
  ModelProviderId,
  SessionId,
} from "@zcode/contracts";
import { ZCodeProtocolAgentServer } from "../src/zcode-protocol/server.js";
import { ZCodeProtocolNdjsonConnection } from "../src/zcode-protocol/transport.js";
import { createFakeApp } from "./helpers/fake-zcode-app.js";

const workspace = { workspacePath: "/workspace/app", workspaceKey: "/workspace/app" };

type Store = Awaited<ReturnType<typeof createSqliteSessionStore>>;

async function saveText(
  store: Store,
  sessionId: SessionId,
  messageId: MessageId,
  text: string,
  created: number,
): Promise<void> {
  await store.saveMessage({
    id: messageId,
    sessionID: sessionId,
    role: "user",
    time: { created },
    agent: "zcode-agent",
    model: { providerId: "glm" as ModelProviderId, modelId: "glm-4-air" as ModelId },
    tools: {},
  });
  await store.savePart({
    id: `${messageId}_text` as MessagePart["id"],
    sessionID: sessionId,
    messageID: messageId,
    type: "text",
    text,
    time: { start: created, end: created },
  } as MessagePart);
}

async function requestResult(server: ZCodeProtocolAgentServer, message: unknown) {
  const response = await server.handleMessage(message as never);
  if (!response || !("result" in response)) {
    throw new Error(`Expected protocol success: ${JSON.stringify(response)}`);
  }
  return response.result;
}

function attachPreferences(server: ZCodeProtocolAgentServer): void {
  server.setNotificationSink((message) => {
    if (
      "id" in message &&
      message.method === zcodeProtocolMethods.sessionRequestRuntimePreferences
    ) {
      void server.handleMessage({
        id: message.id,
        result: {
          nativeSearchEnhancementsEnabled: false,
          toolSearchMode: "auto",
          totalTokensReminderEnabled: false,
          agentAlwaysBackgroundEnabled: false,
          memoryEnabled: false,
          modelContextBudgetStrategy: "legacy",
        },
      });
    }
  });
}

describe("bounded session resume snapshot", () => {
  it("limits returned messages and reuses activation messages for the snapshot", async () => {
    const store = await createSqliteSessionStore({ dbPath: ":memory:" });
    const sessionId = "sess_resume_message_limit" as SessionId;
    try {
      await store.createSession({
        id: sessionId,
        projectID: "project_resume_message_limit" as never,
        slug: "resume-message-limit",
        directory: workspace.workspacePath,
        path: workspace.workspacePath,
        title: "Bounded resume",
        version: "test-version",
        time: { created: 1, updated: 4 },
      });
      await saveText(store, sessionId, "msg_u0" as MessageId, "first", 2);
      await saveText(store, sessionId, "msg_u1" as MessageId, "second", 3);
      await saveText(store, sessionId, "msg_u2" as MessageId, "third", 4);
      const server = new ZCodeProtocolAgentServer({
        createZCodeApp: (options) => createFakeApp(options),
        cwd: workspace.workspacePath,
        sessionStore: store,
        version: "test-version",
      });
      attachPreferences(server);
      const messagesRead = vi.spyOn(store, "messages");

      const full = zcodeSessionStateSnapshotSchema.parse(
        await requestResult(server, {
          id: 1,
          method: zcodeProtocolMethods.sessionResume,
          params: { sessionId },
        }),
      );
      expect(full.messages).toHaveLength(3);
      expect(messagesRead).toHaveBeenCalledTimes(1);

      const limited = zcodeSessionStateSnapshotSchema.parse(
        await requestResult(server, {
          id: 2,
          method: zcodeProtocolMethods.sessionResume,
          params: { sessionId, messageLimit: 1 },
        }),
      );
      expect(limited.messages).toHaveLength(1);
      expect(JSON.stringify(limited.messages[0])).toContain("third");
      expect(messagesRead).toHaveBeenCalledTimes(2);
    } finally {
      await store.close();
    }
  });

  it("keeps full-history derived metadata when returning a bounded message tail", async () => {
    const store = await createSqliteSessionStore({ dbPath: ":memory:" });
    const sessionId = "sess_resume_metadata" as SessionId;
    try {
      await store.createSession({
        id: sessionId,
        projectID: "project_resume_metadata" as never,
        slug: "resume-metadata",
        directory: workspace.workspacePath,
        path: workspace.workspacePath,
        title: "Bounded metadata",
        version: "test-version",
        time: { created: 1, updated: 5 },
      });
      await saveText(store, sessionId, "msg_u0" as MessageId, "first", 2);
      await store.saveMessage({
        id: "msg_a0" as MessageId,
        sessionID: sessionId,
        role: "assistant",
        time: { created: 3, completed: 4 },
        parentID: "msg_u0" as MessageId,
        providerId: "glm" as ModelProviderId,
        modelId: "glm-4-air" as ModelId,
        mode: "plan",
        agent: "zcode-agent",
        path: { cwd: workspace.workspacePath, root: workspace.workspacePath },
        cost: 0,
        tokens: {
          input: 12345,
          output: 67,
          reasoning: 0,
          cache: { read: 2345, write: 678 },
        },
      });
      await saveText(store, sessionId, "msg_u1" as MessageId, "second", 5);
      const server = new ZCodeProtocolAgentServer({
        createZCodeApp: (options) => createFakeApp(options),
        cwd: workspace.workspacePath,
        sessionStore: store,
        version: "test-version",
      });
      attachPreferences(server);

      const full = zcodeSessionStateSnapshotSchema.parse(
        await requestResult(server, {
          id: 1,
          method: zcodeProtocolMethods.sessionResume,
          params: { sessionId },
        }),
      );
      const limited = zcodeSessionStateSnapshotSchema.parse(
        await requestResult(server, {
          id: 2,
          method: zcodeProtocolMethods.sessionResume,
          params: { sessionId, messageLimit: 1 },
        }),
      );

      expect(full.messages).toHaveLength(3);
      expect(limited.messages).toHaveLength(1);
      expect(JSON.stringify(limited.messages[0])).toContain("second");
      expect(limited.runtime.contextUsage).toEqual(full.runtime.contextUsage);
      expect(limited.runtime.contextUsage?.used).toBe(12412);
    } finally {
      await store.close();
    }
  });

  it("admits read-only V4 rows/plans and plugin surfaces while session resume is pending", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const resumeStarted = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const rowsRange = Promise.withResolvers<void>();
    const plans = Promise.withResolvers<void>();
    const surfaces = Promise.withResolvers<void>();
    const transport = new ZCodeProtocolNdjsonConnection({
      input,
      output,
      async handleMessage(message) {
        if (!("method" in message) || !("id" in message)) return;
        if (message.method === zcodeProtocolMethods.sessionResume) {
          resumeStarted.resolve();
          await finish.promise;
        }
        if (message.method === V4_METHODS.conversationRowsRange) rowsRange.resolve();
        if (message.method === V4_METHODS.conversationPlans) plans.resolve();
        if (message.method === zcodeProtocolMethods.pluginsListUiSurfaces) surfaces.resolve();
        return { id: message.id, result: {} };
      },
    });
    transport.start();
    try {
      input.write(
        JSON.stringify({ id: 1, method: zcodeProtocolMethods.sessionResume }) +
          "\n" +
          JSON.stringify({ id: 2, method: V4_METHODS.conversationRowsRange }) +
          "\n" +
          JSON.stringify({ id: 3, method: V4_METHODS.conversationPlans }) +
          "\n" +
          JSON.stringify({ id: 4, method: zcodeProtocolMethods.pluginsListUiSurfaces }) +
          "\n",
      );
      await resumeStarted.promise;
      await Promise.all([rowsRange.promise, plans.promise, surfaces.promise]);
    } finally {
      finish.resolve();
      input.end();
      await transport.waitForClose();
    }
  });
});
