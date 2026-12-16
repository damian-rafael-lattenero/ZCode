import type { AiSdkModelAdapter } from "@zcode/adapters/model";
import type { Model } from "@zcode/contracts";
import type { AgentRuntimeDeps } from "@zcode/core";
import {
  createRegistryModelConfig,
  ModelConfig,
  ModelOptionSpecsConfig,
  validateModelSelectionOptions,
  type ModelSelection,
  type ModelSelectionValidation,
  type Provider,
  type ProviderModel,
  type ProviderRegistryView,
} from "@zcode/provider";
import {
  WRITING_ASSIST_REWRITE_BASE_MODEL_ID,
  WRITING_ASSIST_REWRITE_MODEL_ID,
  WRITING_ASSIST_REWRITE_PROVIDER_ID,
  WRITING_ASSIST_REWRITE_REASONING_LEVELS,
  WRITING_ASSIST_REWRITE_REASONING_MAP,
} from "@zcode/shared";
import { createRegistrySelectionProtocolError } from "./provider-registry-selection.js";

// FORK (writing-assist, 2026-12-16): `Improve this sentence` uses a fixed low-latency
// OpenCode Go model without adding it to the user's chat model picker. Clone the enabled
// deepseek-v4.1-flash entry so provider credentials/base URL stay intact, and expose the
// reasoning levels (including `none`) that the fast endpoint accepts.
function resolveWritingAssistRewriteModel(
  registry: ProviderRegistryModelSource,
  selection: ModelSelection,
): { readonly provider: Provider; readonly model: ProviderModel } | undefined {
  if (
    selection.providerId !== WRITING_ASSIST_REWRITE_PROVIDER_ID ||
    selection.modelId !== WRITING_ASSIST_REWRITE_MODEL_ID
  ) {
    return undefined;
  }
  const provider = registry.getProvider(selection.providerId);
  const baseModel = registry.getModel(selection.providerId, WRITING_ASSIST_REWRITE_BASE_MODEL_ID);
  if (!provider || !baseModel) {
    return undefined;
  }
  const override = new ModelConfig({
    optionSpecs: new ModelOptionSpecsConfig({
      reasoningLevel: {
        values: [...WRITING_ASSIST_REWRITE_REASONING_LEVELS],
        map: WRITING_ASSIST_REWRITE_REASONING_MAP,
      },
    }),
  });
  const modelConfig = createRegistryModelConfig(baseModel.config.overlay(override), [
    "writing-assist",
    "rewrite-model",
  ]);
  if (!modelConfig.ok) {
    return undefined;
  }
  return {
    provider,
    model: { modelId: selection.modelId, config: modelConfig.config },
  };
}

export type RuntimeModelFactory = NonNullable<AgentRuntimeDeps["modelFactory"]>;

export interface ProviderRegistryModelSource {
  getView(): ProviderRegistryView;
  getProvider(providerId: string): Provider | undefined;
  getModel(providerId: string, modelId: string): ProviderModel | undefined;
  validateSelection(selection: ModelSelection): ModelSelectionValidation;
  onDidChange(listener: () => void): () => void;
}

type ApiProviderModelAdapter = Pick<AiSdkModelAdapter, "createModel">;

interface ApiProviderModelRuntimeOptions {
  readonly registry: ProviderRegistryModelSource;
  readonly modelAdapter: ApiProviderModelAdapter;
}

/**
 * 从业务 Registry 精确查找一次完整事实，并直接创建冻结静态配置的 Model。
 */
export class ApiProviderModelRuntime {
  readonly #registry: ProviderRegistryModelSource;
  readonly #modelAdapter: ApiProviderModelAdapter;
  #started = false;

  constructor(options: ApiProviderModelRuntimeOptions) {
    this.#registry = options.registry;
    this.#modelAdapter = options.modelAdapter;
  }

  readonly modelFactory: RuntimeModelFactory = (target): Model => {
    if (!this.#started) throw new Error("ApiProviderModelRuntime 必须先 start() 再创建 Model");
    const writingAssistModel = resolveWritingAssistRewriteModel(this.#registry, target.selection);
    if (writingAssistModel) {
      const validation = validateModelSelectionOptions(writingAssistModel.model, target.selection);
      if (!validation.ok) throw createRegistrySelectionProtocolError(validation);
      return this.#createRegistryModel(
        writingAssistModel.provider,
        writingAssistModel.model,
        target,
      );
    }
    const validation = this.#registry.validateSelection(target.selection);
    if (!validation.ok) throw createRegistrySelectionProtocolError(validation);
    const providerId = target.selection.providerId;
    const modelId = target.selection.modelId;
    const provider = this.#registry.getProvider(providerId);
    if (!provider) throw new Error("Registry Selection 校验与 Provider 索引结果不一致");
    const registryModel = this.#registry.getModel(providerId, modelId);
    if (!registryModel) throw new Error("Registry Selection 校验与 Model 索引结果不一致");
    return this.#createRegistryModel(provider, registryModel, target);
  };

  start(): void {
    if (this.#started) return;
    this.#started = true;
  }

  dispose(): void {
    this.#started = false;
  }

  #createRegistryModel(
    provider: Provider,
    registryModel: ProviderModel,
    target: Parameters<RuntimeModelFactory>[0],
  ): Model {
    const config = registryModel.config;
    // 输出预算属于单次请求，由 Agent 执行链显式决定，不能在 ModelFactory 中静默绑定。
    // Selection 已在上面的 Registry 边界完成校验，Factory 不再承担任何缺省修复。
    const normalReasoningLevel = target.selection.options!.reasoningLevel!;
    return this.#modelAdapter.createModel({
      providerId: provider.providerId,
      modelId: registryModel.modelId,
      providerConfig: provider.config,
      modelConfig: config,
      // Off-Peak 与 Highspeed 都靠执行作用域的动态 requestAuth（JWT / 计划 Key / 卡 ID header）
      // 发送，必须把承载它的 source 透传给 adapter。此门禁与 runner.ts 的 requestAuthRequired
      // 门禁一一对应：漏掉 highspeed 会在这里丢掉 source，导致 runner 端 requestAuth 缺失、
      // 本轮在发送前抛 model_request_auth_missing。
      ...(provider.config.access.type === "zhipu-account" &&
      (provider.config.access.mode === "off-peak" || provider.config.access.mode === "highspeed")
        ? {
            requestDependencies: {
              requestAuth: {
                source: target.requestDependencies?.requestAuth?.source,
              },
            },
          }
        : {}),
      options: {
        reasoningLevel: normalReasoningLevel,
      },
    });
  }
}
