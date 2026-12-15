// U1 (2026-11-17; extended 2026-12-02): the composer's ⚡ hard steer cuts whatever step
// of the active turn is running — the in-flight model request/stream OR the running tool
// batch — and the SAME turn continues with the steer guide. ⏳ soft steer keeps waiting
// for the natural boundary. Pinned here: the interrupt primitives, the admission wiring
// (guide enqueued FIRST, then abort; non-steerable falls to queue) and two deterministic
// end-to-end turns that prove preemption actually happens.
import { describe, expect, it, vi } from "vitest";
import {
  SessionEventType,
  createSessionId,
  type ModelInputMessage,
  type ModelRequest,
} from "@zcode/contracts";
import { createToolRegistry } from "../src/tool/registry.js";
import type { AgentRuntimeInternal } from "../src/runtime/internal.js";
import type { ActiveTurnSteeringState } from "../src/runtime/types.js";
import {
  createModelStepInterruptedError,
  isModelStepInterruptedError,
} from "../src/runtime/helpers/turn-errors.js";
import { admitPrompt } from "../src/runtime/methods/prompt-admission.js";
import {
  consumePendingStepInterrupt,
  interruptActiveStep,
} from "../src/runtime/methods/steering.js";
import { createTestAgentRuntime } from "./test-agent-runtime.js";
import { createTestSessionEventStore } from "./test-event-store.js";
import { createTestModelFactory } from "./test-runtime-model.js";

const TOOL_BATCH_INTERRUPTED_CODE = "user_steer_tool_batch_interrupted";

function internalWithControllers(options: {
  modelStep?: AbortController;
  toolBatch?: AbortController;
  steerable?: boolean;
}): AgentRuntimeInternal {
  return {
    activeModelStepController: options.modelStep,
    activeToolBatchController: options.toolBatch,
    rootTraceContext: { traceId: "trace_u1" },
    activeTurn: {
      turnId: "turn_1",
      steerable: options.steerable ?? true,
      traceContext: { traceId: "trace_u1" },
    },
  } as unknown as AgentRuntimeInternal;
}

describe("interruptActiveStep", () => {
  it("aborts ONLY the model step with the steer identity, then arms the next execution", () => {
    const controller = new AbortController();
    const runtime = internalWithControllers({ modelStep: controller });

    expect(interruptActiveStep.call(runtime)).toBe(true);
    expect(controller.signal.aborted).toBe(true);
    expect(isModelStepInterruptedError(controller.signal.reason)).toBe(true);
    // The controller is already cut: a second hard steer between executions latches
    // for the next one instead of aborting the same controller twice.
    expect(interruptActiveStep.call(runtime)).toBe(true);
    expect(runtime.activeTurn?.stepInterruptPending).toBe(true);
  });

  it("aborts the running tool batch when no model step is in flight (mid-tool)", () => {
    const modelStep = new AbortController();
    modelStep.abort();
    const toolBatch = new AbortController();
    const runtime = internalWithControllers({ modelStep, toolBatch });

    expect(interruptActiveStep.call(runtime)).toBe(true);
    expect(toolBatch.signal.aborted).toBe(true);
    expect((toolBatch.signal.reason as { code?: string }).code).toBe(
      TOOL_BATCH_INTERRUPTED_CODE,
    );
    // A second hard steer cannot abort the same batch twice; it arms the next execution.
    expect(interruptActiveStep.call(runtime)).toBe(true);
    expect(runtime.activeTurn?.stepInterruptPending).toBe(true);
  });

  it("between boundaries: latches on the turn and consume reports the waiting guide", () => {
    const activeTurn = {
      turnId: "turn_1",
      steerable: true,
      traceContext: { traceId: "trace_u1" },
      pendingInputs: [],
      stepInterruptPending: false,
    } as unknown as ActiveTurnSteeringState;
    const runtime = {
      activeTurn,
      rootTraceContext: { traceId: "trace_u1" },
      hasInlineGuidePendingInput: vi.fn(() => true),
    } as unknown as AgentRuntimeInternal;

    expect(interruptActiveStep.call(runtime)).toBe(true);
    expect(activeTurn.stepInterruptPending).toBe(true);
    expect(consumePendingStepInterrupt.call(runtime, activeTurn)).toBe(true);
    expect(activeTurn.stepInterruptPending).toBe(false);
  });

  it("a latch whose guide already drained is cleared without reporting a cut", () => {
    const activeTurn = {
      turnId: "turn_1",
      steerable: true,
      traceContext: { traceId: "trace_u1" },
      pendingInputs: [],
      stepInterruptPending: true,
    } as unknown as ActiveTurnSteeringState;
    const runtime = {
      activeTurn,
      rootTraceContext: { traceId: "trace_u1" },
      hasInlineGuidePendingInput: vi.fn(() => false),
    } as unknown as AgentRuntimeInternal;

    expect(consumePendingStepInterrupt.call(runtime, activeTurn)).toBe(false);
    expect(activeTurn.stepInterruptPending).toBe(false);
  });

  it("no execution in flight and no steerable turn: nothing to cut", () => {
    expect(
      interruptActiveStep.call(internalWithControllers({ steerable: false })),
    ).toBe(false);
  });

  it("recognizes the model-step interrupt identity through a provider wrapper cause chain", () => {
    const wrapped = new Error("model request failed", {
      cause: createModelStepInterruptedError(),
    });
    expect(isModelStepInterruptedError(wrapped)).toBe(true);
    expect(isModelStepInterruptedError(new Error("plain provider failure"))).toBe(false);
  });
});

describe("admitPrompt interruptCurrentStep", () => {
  function busyRuntime(steerable: boolean) {
    const steerTurn = vi.fn(async () => ({
      kind: "queued" as const,
      pendingInputId: "pending_1",
      queueLength: 1,
      turnId: "turn_1",
    }));
    const enqueueDeferredInput = vi.fn(async () => ({
      kind: "queued" as const,
      pendingInputId: "pending_2",
      queueLength: 1,
      turnId: "turn_1",
    }));
    const interruptActiveStep = vi.fn(() => true);
    return {
      runtime: {
        activeTurn: { turnId: "turn_1", steerable, traceContext: { traceId: "trace_u1" } },
        enqueueDeferredInput,
        hasActiveOrQueuedTurnWork: () => true,
        interruptActiveStep,
        steerTurn,
      } as unknown as AgentRuntimeInternal,
      enqueueDeferredInput,
      interruptActiveStep,
      steerTurn,
    };
  }

  it("enqueues the guide FIRST, then cuts the running step", async () => {
    const { runtime, steerTurn, interruptActiveStep, enqueueDeferredInput } = busyRuntime(true);

    const result = await admitPrompt.call(runtime, "keep going from here", undefined, {
      interruptCurrentStep: true,
    });

    expect(result.kind).toBe("queued");
    expect(steerTurn).toHaveBeenCalledWith(
      expect.objectContaining({ delivery: "guide", input: "keep going from here" }),
    );
    expect(interruptActiveStep).toHaveBeenCalledTimes(1);
    expect(steerTurn.mock.invocationCallOrder[0]!).toBeLessThan(
      interruptActiveStep.mock.invocationCallOrder[0]!,
    );
    expect(enqueueDeferredInput).not.toHaveBeenCalled();
  });

  it("non-steerable turn: cuts nothing and falls back to the ordinary queue", async () => {
    const { runtime, steerTurn, interruptActiveStep, enqueueDeferredInput } = busyRuntime(false);

    const result = await admitPrompt.call(runtime, "keep going from here", undefined, {
      interruptCurrentStep: true,
    });

    expect(result.kind).toBe("queued");
    expect(steerTurn).not.toHaveBeenCalled();
    expect(interruptActiveStep).not.toHaveBeenCalled();
    expect(enqueueDeferredInput).toHaveBeenCalledTimes(1);
  });

  it("soft steer with attachments forwards them to steerTurn instead of falling back to queue", async () => {
    const { runtime, steerTurn, enqueueDeferredInput } = busyRuntime(true);
    const attachments = [
      {
        path: "/tmp/pic.png",
        type: "image" as const,
        filename: "pic.png",
        mimeType: "image/png",
        sizeBytes: 123,
      },
    ];

    const result = await admitPrompt.call(runtime, "mirá esto", attachments as never, {
      queueDelivery: "guide",
    });

    expect(result.kind).toBe("queued");
    expect(steerTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        delivery: "guide",
        input: "mirá esto",
        attachments,
      }),
    );
    expect(enqueueDeferredInput).not.toHaveBeenCalled();
  });

  it("hard steer with an attachment-only input enqueues the guide with the attachment, then cuts", async () => {
    const { runtime, steerTurn, interruptActiveStep, enqueueDeferredInput } = busyRuntime(true);
    const attachments = [
      {
        path: "/tmp/spec.md",
        type: "file" as const,
        filename: "spec.md",
        mimeType: "text/markdown",
        sizeBytes: 12,
      },
    ];

    const result = await admitPrompt.call(runtime, "", attachments as never, {
      interruptCurrentStep: true,
      queueDelivery: "guide",
    });

    expect(result.kind).toBe("queued");
    expect(steerTurn).toHaveBeenCalledWith(
      expect.objectContaining({ delivery: "guide", input: "", attachments }),
    );
    expect(interruptActiveStep).toHaveBeenCalledTimes(1);
    expect(steerTurn.mock.invocationCallOrder[0]!).toBeLessThan(
      interruptActiveStep.mock.invocationCallOrder[0]!,
    );
    expect(enqueueDeferredInput).not.toHaveBeenCalled();
  });

  it("non-steerable turn with attachments falls back to the ordinary queue with delivery guide", async () => {
    const { runtime, steerTurn, interruptActiveStep, enqueueDeferredInput } = busyRuntime(false);
    const attachments = [
      {
        path: "/tmp/pic.png",
        type: "image" as const,
        filename: "pic.png",
        mimeType: "image/png",
        sizeBytes: 123,
      },
    ];

    const result = await admitPrompt.call(runtime, "mirá esto", attachments as never, {
      queueDelivery: "guide",
    });

    expect(result.kind).toBe("queued");
    expect(steerTurn).not.toHaveBeenCalled();
    expect(interruptActiveStep).not.toHaveBeenCalled();
    expect(enqueueDeferredInput).toHaveBeenCalledWith(
      expect.objectContaining({ attachments, delivery: "guide" }),
    );
  });
});

// ---------------------------------------------------------------------------
// End-to-end turns: the tool / model never finishes on its own, so completing the
// turn is the receipt that the hard steer preempted it and injected the guide.
// ---------------------------------------------------------------------------

interface SteerFixture {
  runtime: ReturnType<typeof createTestAgentRuntime>;
  eventStore: ReturnType<typeof createTestSessionEventStore>;
  sessionId: ReturnType<typeof createSessionId>;
  requests: ModelRequest[];
  toolStarted: Promise<void>;
  toolAborted: Promise<void>;
  releaseTool: () => void;
  toolSignalAborted: () => boolean;
}

function createMidToolFixture(): SteerFixture {
  const sessionId = createSessionId("steer-mid-tool");
  const registry = createToolRegistry();
  const toolStarted = Promise.withResolvers<void>();
  const toolAborted = Promise.withResolvers<void>();
  let releaseTool: () => void = () => {};
  let signalAborted = false;
  registry.register({
    inputSchema: {},
    metadata: {
      name: "SlowTool",
      concurrentSafe: true,
      destructive: false,
      needsApproval: false,
      readOnly: false,
      riskLevel: "low",
      sideEffectScope: "workspace",
    },
    handler: async (_input, context) => {
      toolStarted.resolve();
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          signalAborted = true;
          toolAborted.resolve();
          reject(context.abortSignal.reason);
        };
        if (context.abortSignal.aborted) return onAbort();
        context.abortSignal.addEventListener("abort", onAbort, { once: true });
        releaseTool = () => resolve();
      });
      return "tool output";
    },
  });
  const requests: ModelRequest[] = [];
  const modelFactory = createTestModelFactory({
    async generateText(request) {
      // AbortSignal is not structured-cloneable; snapshot the messages only.
      requests.push({ ...request, messages: structuredClone(request.messages) });
      if (requests.length === 1) {
        return {
          text: "",
          finishReason: "tool-calls",
          usage: {},
          toolCalls: [{ id: "call-slow", name: "SlowTool", input: {} }],
        };
      }
      return { text: "done", finishReason: "stop", usage: {} };
    },
  });
  const eventStore = createTestSessionEventStore();
  const runtime = createTestAgentRuntime(
    sessionId,
    { mode: "yolo", modelStreaming: "off", titleGeneration: { enabled: false } },
    { eventStore, toolRegistry: registry, modelFactory },
  );
  return {
    runtime,
    eventStore,
    sessionId,
    requests,
    toolStarted: toolStarted.promise,
    toolAborted: toolAborted.promise,
    releaseTool: () => releaseTool(),
    toolSignalAborted: () => signalAborted,
  };
}

function createMidGenerationFixture(): SteerFixture {
  const sessionId = createSessionId("steer-mid-generation");
  const registry = createToolRegistry();
  const modelStarted = Promise.withResolvers<void>();
  const modelAborted = Promise.withResolvers<void>();
  const requests: ModelRequest[] = [];
  const modelFactory = createTestModelFactory({
    async generateText(request) {
      // AbortSignal is not structured-cloneable; snapshot the messages only.
      requests.push({ ...request, messages: structuredClone(request.messages) });
      if (requests.length === 1) {
        modelStarted.resolve();
        await new Promise<never>((_resolve, reject) => {
          const signal = request.abortSignal;
          const onAbort = () => {
            modelAborted.resolve();
            reject(signal?.reason);
          };
          if (signal?.aborted) return onAbort();
          signal?.addEventListener("abort", onAbort, { once: true });
        });
      }
      return { text: "done", finishReason: "stop", usage: {} };
    },
  });
  const eventStore = createTestSessionEventStore();
  const runtime = createTestAgentRuntime(
    sessionId,
    { mode: "yolo", modelStreaming: "off", titleGeneration: { enabled: false } },
    { eventStore, toolRegistry: registry, modelFactory },
  );
  return {
    runtime,
    eventStore,
    sessionId,
    requests,
    toolStarted: modelStarted.promise,
    toolAborted: modelAborted.promise,
    releaseTool: () => {},
    toolSignalAborted: () => false,
  };
}

function guideIsInRequest(request: ModelRequest | undefined, text: string): boolean {
  if (!request) return false;
  return JSON.stringify(request.messages).includes(text);
}

function toolResults(request: ModelRequest | undefined): ModelInputMessage[] {
  return (request?.messages ?? []).filter((message) => message.role === "tool");
}

async function eventTypes(
  fixture: SteerFixture,
): Promise<readonly SessionEventType[]> {
  const events = await fixture.eventStore.getEvents(fixture.sessionId);
  return events.map((event) => event.type);
}

describe("hard steer end-to-end", () => {
  it("preempts a running tool, settles it, and injects the guide in the SAME turn", async () => {
    const fixture = createMidToolFixture();
    try {
      const turn = fixture.runtime.executeTurn("start");
      await fixture.toolStarted;

      const admission = await fixture.runtime.admitPrompt("STEER_NOW", undefined, {
        interruptCurrentStep: true,
      });
      expect(admission.kind).toBe("queued");

      // The handler listens on its own abort signal: this resolves only if the batch
      // controller reached it, i.e. the running command was really cut.
      await fixture.toolAborted;
      const result = await turn;

      expect(result.response).toBe("done");
      expect(fixture.toolSignalAborted()).toBe(true);
      // The tool never completed on its own: request 2 exists only because the steer
      // preempted the batch instead of waiting for it.
      expect(fixture.requests).toHaveLength(2);
      expect(guideIsInRequest(fixture.requests[1], "STEER_NOW")).toBe(true);
      // The cut tool is settled as a paired cancelled result, so history stays valid.
      const results = toolResults(fixture.requests[1]);
      expect(results.map((message) => message.toolCallId)).toEqual(["call-slow"]);
      expect(results[0]!.isError).toBe(true);

      const types = await eventTypes(fixture);
      expect(types.filter((type) => type === SessionEventType.TurnStarted)).toHaveLength(1);
      expect(types.filter((type) => type === SessionEventType.TurnComplete)).toHaveLength(1);
      expect(types.filter((type) => type === SessionEventType.TurnSteerDrained)).toHaveLength(1);
    } finally {
      fixture.runtime.beginShutdown();
    }
  });

  it("preempts model generation and injects the guide in the SAME turn", async () => {
    const fixture = createMidGenerationFixture();
    try {
      const turn = fixture.runtime.executeTurn("start");
      await fixture.toolStarted;

      const admission = await fixture.runtime.admitPrompt("STEER_MODEL", undefined, {
        interruptCurrentStep: true,
      });
      expect(admission.kind).toBe("queued");

      await fixture.toolAborted;
      const result = await turn;

      expect(result.response).toBe("done");
      expect(fixture.requests).toHaveLength(2);
      expect(guideIsInRequest(fixture.requests[1], "STEER_MODEL")).toBe(true);

      const types = await eventTypes(fixture);
      expect(types.filter((type) => type === SessionEventType.TurnStarted)).toHaveLength(1);
      expect(types.filter((type) => type === SessionEventType.TurnComplete)).toHaveLength(1);
      expect(types.filter((type) => type === SessionEventType.TurnSteerDrained)).toHaveLength(1);
    } finally {
      fixture.runtime.beginShutdown();
    }
  });

  it("soft steer still waits for the tool boundary and never aborts the tool", async () => {
    const fixture = createMidToolFixture();
    try {
      const turn = fixture.runtime.executeTurn("start");
      await fixture.toolStarted;

      const admission = await fixture.runtime.admitPrompt("SOFT_GUIDE", undefined, {
        queueDelivery: "guide",
      });
      expect(admission.kind).toBe("queued");

      // Give the admission every chance to preempt: soft steer must not.
      await Promise.resolve();
      expect(fixture.toolSignalAborted()).toBe(false);
      expect(fixture.requests).toHaveLength(1);

      fixture.releaseTool();
      const result = await turn;

      expect(result.response).toBe("done");
      expect(fixture.toolSignalAborted()).toBe(false);
      expect(fixture.requests).toHaveLength(2);
      expect(guideIsInRequest(fixture.requests[1], "SOFT_GUIDE")).toBe(true);
    } finally {
      fixture.runtime.beginShutdown();
    }
  });
});
