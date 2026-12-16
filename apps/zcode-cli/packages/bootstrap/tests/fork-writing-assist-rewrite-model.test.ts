import type { CreateAiSdkModelOptions } from "@zcode/adapters/model";
import type { Model } from "@zcode/contracts";
import {
  ModelConfig,
  ModelOptionSpecsConfig,
  ModelPropertiesConfig,
  ProviderRegistry,
  type Provider,
} from "@zcode/provider";
import {
  WRITING_ASSIST_REWRITE_BASE_MODEL_ID,
  WRITING_ASSIST_REWRITE_MODEL_ID,
  WRITING_ASSIST_REWRITE_PROVIDER_ID,
} from "@zcode/shared";
import { describe, expect, it } from "vitest";
import { ApiProviderModelRuntime } from "../src/app/provider-registry-model-runtime.js";
import { createApiKeyProviderConfig } from "./provider-config-fixtures.js";

const baseProperties = new ModelPropertiesConfig({
  requiresMfjsToolSchema: false,
  contextWindow: 1_000_000,
  inputFormat: {
    supportsText: true,
    supportsImage: true,
    supportsVideo: false,
    supportsAudio: false,
    supportsPdf: false,
  },
  outputFormat: { supportsText: true },
  supportsToolCall: true,
  supportsJsonSchemaOutput: true,
  supportsNativeWebSearch: false,
  supportsMidConversationSystem: true,
});

function baseModelConfig(): ModelConfig {
  return new ModelConfig({
    enabled: true,
    properties: baseProperties,
    optionSpecs: new ModelOptionSpecsConfig({
      reasoningLevel: {
        values: ["low", "high", "max"],
        map: '{"reasoning_effort": reasoningLevel}',
      },
      maxOutputTokens: {
        max: 384_000,
        map: '{"max_tokens": maxOutputTokens}',
      },
    }),
  });
}

function openCodeProvider(): Provider {
  return {
    providerId: WRITING_ASSIST_REWRITE_PROVIDER_ID,
    config: createApiKeyProviderConfig({
      apiFormat: "openai-chat-completions",
      apiKey: "test-key",
      baseURL: "https://opencode.ai/zen/go/v1",
      models: [WRITING_ASSIST_REWRITE_BASE_MODEL_ID],
    }),
    models: [{ modelId: WRITING_ASSIST_REWRITE_BASE_MODEL_ID, config: baseModelConfig() }],
  };
}

function fakeModel(options: CreateAiSdkModelOptions): Model {
  return {
    providerId: options.providerId,
    modelId: options.modelId,
    properties: options.modelConfig.properties,
    optionSpecs: options.modelConfig.optionSpecs,
    options: options.options,
    bind() {
      return this;
    },
    async generateText() {
      throw new Error("not used");
    },
    streamText() {
      throw new Error("not used");
    },
  };
}

describe("fork writing-assist rewrite model", () => {
  it("creates the hardcoded fast OpenCode Go model without adding it to the registry", () => {
    const provider = openCodeProvider();
    const registry = new ProviderRegistry([provider]);
    const created: CreateAiSdkModelOptions[] = [];
    const runtime = new ApiProviderModelRuntime({
      registry,
      modelAdapter: {
        createModel(options) {
          created.push(options);
          return fakeModel(options);
        },
      },
    });
    runtime.start();

    const model = runtime.modelFactory({
      selection: {
        providerId: WRITING_ASSIST_REWRITE_PROVIDER_ID,
        modelId: WRITING_ASSIST_REWRITE_MODEL_ID,
        options: { reasoningLevel: "none" },
      },
    });

    expect(model.modelId).toBe(WRITING_ASSIST_REWRITE_MODEL_ID);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      providerId: WRITING_ASSIST_REWRITE_PROVIDER_ID,
      modelId: WRITING_ASSIST_REWRITE_MODEL_ID,
      options: { reasoningLevel: "none" },
    });
    expect(created[0]?.modelConfig.optionSpecs.reasoningLevel.values).toEqual([
      "none",
      "low",
      "high",
      "max",
    ]);
    expect(created[0]?.providerConfig).toBe(provider.config);
    expect(
      registry.getModel(WRITING_ASSIST_REWRITE_PROVIDER_ID, WRITING_ASSIST_REWRITE_MODEL_ID),
    ).toBeUndefined();
  });

  it("still rejects unsupported reasoning levels for the hardcoded model", () => {
    const registry = new ProviderRegistry([openCodeProvider()]);
    const runtime = new ApiProviderModelRuntime({
      registry,
      modelAdapter: { createModel: (options) => fakeModel(options) },
    });
    runtime.start();

    expect(() =>
      runtime.modelFactory({
        selection: {
          providerId: WRITING_ASSIST_REWRITE_PROVIDER_ID,
          modelId: WRITING_ASSIST_REWRITE_MODEL_ID,
          options: { reasoningLevel: "turbo" },
        },
      }),
    ).toThrow('Reasoning effort "turbo" is not supported');
  });
});
