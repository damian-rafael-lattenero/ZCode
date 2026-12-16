import type { IServiceAccessor } from "@zcode/services";
import {
  WRITING_ASSIST_REWRITE_MODEL_ID,
  WRITING_ASSIST_REWRITE_PROVIDER_ID,
  WRITING_ASSIST_REWRITE_REASONING_LEVEL,
} from "@zcode/shared";
import { logger } from "@/logger.js";
import {
  buildRewriteMessages,
  parseRewriteResponse,
  REWRITE_MAX_OUTPUT_TOKENS,
  REWRITE_QUERY_SOURCE,
  REWRITE_TIMEOUT_MS,
} from "./rewrite.js";
import type { SentenceRewrite, WritingAssistResult } from "./types.js";

export interface RewriteWorkspaceTarget {
  readonly workspacePath?: string;
  readonly workspaceIdentity?: string;
}

export interface RewriteSettingsSnapshot {
  readonly lastActiveWorkspace?: unknown;
  readonly recentProjects?: readonly string[];
}

export interface RewriteSentenceRequest {
  readonly services: Pick<IServiceAccessor, "modelSelectionService" | "zcodeAgentService">;
  readonly settings: RewriteSettingsSnapshot | null;
  readonly sentence: string;
  readonly target?: RewriteWorkspaceTarget;
  readonly signal?: AbortSignal;
}

interface ResolvedWorkspaceTarget {
  readonly workspacePath: string;
  readonly workspaceIdentity?: string;
}

function resolveWorkspaceTarget(
  settings: RewriteSettingsSnapshot | null,
  target: RewriteWorkspaceTarget | undefined,
): ResolvedWorkspaceTarget | null {
  const active = settings?.lastActiveWorkspace;
  const activeRecord =
    active && typeof active === "object" ? (active as Record<string, unknown>) : null;
  const workspacePath =
    target?.workspacePath ??
    (typeof activeRecord?.workspacePath === "string" ? activeRecord.workspacePath : null) ??
    settings?.recentProjects?.[0] ??
    null;
  if (!workspacePath) {
    return null;
  }
  const workspaceIdentity =
    target?.workspaceIdentity ??
    (typeof activeRecord?.workspaceIdentity === "string"
      ? activeRecord.workspaceIdentity
      : undefined);
  return workspaceIdentity ? { workspacePath, workspaceIdentity } : { workspacePath };
}

function isAbortLikeError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.name === "AbortError" || error.name === "TimeoutError";
}

function abortError(): Error {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

/**
 * AbortSignal cannot cross the host RPC boundary (it serializes to a plain
 * object, and the host's `signal.addEventListener` throws). Race the RPC
 * promise against the local signal instead; the host request is bounded by
 * `requestTimeoutMs`.
 */
function awaitUnlessAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) {
    return promise;
  }
  if (signal.aborted) {
    return Promise.reject(abortError());
  }
  return new Promise<T>((resolve, reject) => {
    const handleAbort = () => reject(abortError());
    signal.addEventListener("abort", handleAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", handleAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", handleAbort);
        reject(error);
      },
    );
  });
}

/**
 * Ask the configured ZCode model for sentence rewrites through the existing
 * workspace text-generation protocol (same path as commit messages). All
 * failures come back as typed values; text is never logged.
 */
export async function rewriteSentenceWithModel(
  request: RewriteSentenceRequest,
): Promise<WritingAssistResult<SentenceRewrite[]>> {
  const sentence = request.sentence.trim();
  if (!sentence) {
    return { ok: false, error: { code: "invalid-response", message: "Empty sentence" } };
  }

  let hasConfiguredModel = false;
  try {
    const view = await request.services.modelSelectionService.getView();
    hasConfiguredModel = view.preferredSelection != null;
  } catch (error) {
    logger.warn("[writing-assist] model selection view read failed", {
      errorName: error instanceof Error ? error.name : "unknown",
    });
    return {
      ok: false,
      error: { code: "no-model", message: "The configured model could not be read" },
    };
  }
  if (!hasConfiguredModel) {
    return { ok: false, error: { code: "no-model", message: "No model is configured" } };
  }
  const selection = {
    providerId: WRITING_ASSIST_REWRITE_PROVIDER_ID,
    modelId: WRITING_ASSIST_REWRITE_MODEL_ID,
    options: { reasoningLevel: WRITING_ASSIST_REWRITE_REASONING_LEVEL },
  };

  const workspace = resolveWorkspaceTarget(request.settings, request.target);
  if (!workspace) {
    return { ok: false, error: { code: "unavailable", message: "No workspace is open" } };
  }

  const timeoutSignal =
    typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(REWRITE_TIMEOUT_MS)
      : null;
  const signal: AbortSignal | undefined =
    request.signal && timeoutSignal
      ? AbortSignal.any([request.signal, timeoutSignal])
      : (request.signal ?? timeoutSignal ?? undefined);

  try {
    const response = await awaitUnlessAborted(
      request.services.zcodeAgentService.generateWorkspaceText({
        workspacePath: workspace.workspacePath,
        ...(workspace.workspaceIdentity ? { workspaceIdentity: workspace.workspaceIdentity } : {}),
        selection,
        messages: buildRewriteMessages(sentence),
        querySource: REWRITE_QUERY_SOURCE,
        maxOutputTokens: REWRITE_MAX_OUTPUT_TOKENS,
        requestTimeoutMs: REWRITE_TIMEOUT_MS,
      }),
      signal,
    );
    return parseRewriteResponse(response.text, sentence);
  } catch (error) {
    if (request.signal?.aborted) {
      return { ok: false, error: { code: "cancelled", message: "Rewrite cancelled" } };
    }
    if (timeoutSignal?.aborted || isAbortLikeError(error)) {
      return { ok: false, error: { code: "timeout", message: "The model request timed out" } };
    }
    logger.warn("[writing-assist] sentence rewrite request failed", {
      errorName: error instanceof Error ? error.name : "unknown",
    });
    return {
      ok: false,
      error: { code: "failed", message: "The model request failed" },
    };
  }
}
