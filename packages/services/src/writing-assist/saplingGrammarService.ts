import { z } from "zod";
import { createServiceLogger, type ServiceLogger } from "#src/logger/serviceLogger.js";
import type {
  IWritingAssistService,
  SaplingGrammarCheckOutcome,
  SaplingGrammarEdit,
  SaplingGrammarErrorCode,
} from "#src/writing-assist/contract.js";
import { splitTextIntoChunks } from "#src/writing-assist/saplingChunks.js";

export const SAPLING_EDITS_URL = "https://api.sapling.ai/api/v1/edits";
export const SAPLING_REQUEST_TIMEOUT_MS = 20_000;
/** Upper bound on text sent per check (Sapling free tier is 50k characters/day). */
export const SAPLING_MAX_TEXT_CHARS = 50_000;

const saplingEditSchema = z.object({
  sentence: z.string().optional().default(""),
  sentence_start: z.number().int().nonnegative(),
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  replacement: z.string(),
  error_type: z.string().optional().default(""),
  general_error_type: z.string().optional().default(""),
});

const saplingResponseSchema = z.object({
  edits: z.array(saplingEditSchema).default([]),
  "ignored-sentences": z
    .array(
      z.object({
        sentence: z.string().optional(),
        reason: z.string().optional(),
      }),
    )
    .optional(),
  degraded: z
    .object({
      sentences_degraded: z.number().optional(),
      sentences_total: z.number().optional(),
      reason: z.string().optional(),
    })
    .optional(),
});

export interface SaplingGrammarServiceOptions {
  /** Reads the current key from the host credential store; `null`/empty means unconfigured. */
  readonly getApiKey: () => Promise<string | null | undefined>;
  /** Host network stack (proxy + custom CA aware). */
  readonly fetchImpl: typeof fetch;
  readonly logger?: ServiceLogger;
}

function errorOutcome(
  code: SaplingGrammarErrorCode,
  message: string,
): SaplingGrammarCheckOutcome {
  return { ok: false, error: { code, message } };
}

function isAbortLike(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

/**
 * Sapling Edits client with sentence-preserving chunking. All failures are
 * returned as typed values; request/response text is never logged.
 */
export function createSaplingGrammarService(
  options: SaplingGrammarServiceOptions,
): IWritingAssistService {
  const logger = options.logger ?? createServiceLogger("writing-assist");
  /**
   * In-flight checks keyed by the client's requestId. RPC cannot serialize
   * AbortSignal, so cancellation crosses the boundary as a second RPC call.
   */
  const activeChecks = new Map<string, AbortController>();

  async function requestChunk(
    apiKey: string,
    chunk: { readonly start: number; readonly text: string },
    callerSignal: AbortSignal | undefined,
  ): Promise<SaplingGrammarCheckOutcome> {
    const timeoutSignal =
      typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(SAPLING_REQUEST_TIMEOUT_MS)
        : null;
    const signal =
      callerSignal && timeoutSignal
        ? AbortSignal.any([callerSignal, timeoutSignal])
        : (callerSignal ?? timeoutSignal ?? undefined);

    let response: Response;
    try {
      response = await options.fetchImpl(SAPLING_EDITS_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          key: apiKey,
          text: chunk.text,
          lang: "en",
          variety: "us-variety",
          auto_apply: false,
          include_error_categories: true,
        }),
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      if (callerSignal?.aborted) {
        return errorOutcome("cancelled", "Sapling request cancelled");
      }
      if (timeoutSignal?.aborted || isAbortLike(error)) {
        logger.warn(undefined, "sapling grammar request timed out", {
          chunkChars: chunk.text.length,
        });
        return errorOutcome("timeout", "Sapling request timed out");
      }
      logger.warn(undefined, "sapling grammar request failed", {
        code: "network",
        errorName: error instanceof Error ? error.name : "unknown",
        chunkChars: chunk.text.length,
      });
      return errorOutcome("network", "Sapling request failed");
    }

    if (!response.ok) {
      const code: SaplingGrammarErrorCode =
        response.status === 401 || response.status === 403
          ? "unauthorized"
          : response.status === 429 || response.status === 456
            ? "rate-limited"
            : "failed";
      logger.warn(undefined, "sapling grammar returned an error status", {
        code,
        status: response.status,
        chunkChars: chunk.text.length,
      });
      return errorOutcome(code, `Sapling returned HTTP ${response.status}`);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      logger.warn(undefined, "sapling grammar returned non-JSON body", {
        code: "invalid-response",
        chunkChars: chunk.text.length,
      });
      return errorOutcome("invalid-response", "Sapling response is not JSON");
    }
    const parsed = saplingResponseSchema.safeParse(payload);
    if (!parsed.success) {
      logger.warn(undefined, "sapling grammar response has an unexpected shape", {
        code: "invalid-response",
        chunkChars: chunk.text.length,
      });
      return errorOutcome("invalid-response", "Sapling response has an unexpected shape");
    }
    if (parsed.data.degraded) {
      logger.debug(undefined, "sapling grammar returned partial results", {
        reason: parsed.data.degraded.reason ?? "unknown",
        degraded: parsed.data.degraded.sentences_degraded ?? null,
        total: parsed.data.degraded.sentences_total ?? null,
      });
    }

    const chunkStart = chunk.start;
    const chunkEnd = chunk.start + chunk.text.length;
    const edits: SaplingGrammarEdit[] = [];
    for (const edit of parsed.data.edits) {
      // Sapling returns sentence-relative start/end; sentence_start is absolute
      // within the submitted text (verified against the live API 2026-12-16).
      const start = chunkStart + edit.sentence_start + edit.start;
      const end = chunkStart + edit.sentence_start + edit.end;
      if (start < chunkStart || end > chunkEnd || end <= start) {
        continue;
      }
      edits.push({
        start,
        end,
        replacement: edit.replacement,
        errorType: edit.error_type,
        generalErrorType: edit.general_error_type,
        sentence: edit.sentence,
      });
    }
    return {
      ok: true,
      value: {
        edits,
        ignoredSentenceCount: parsed.data["ignored-sentences"]?.length ?? 0,
      },
    };
  }

  return {
    async checkGrammar(params) {
      const startedAt = Date.now();
      const controller = new AbortController();
      if (params.requestId) {
        activeChecks.set(params.requestId, controller);
      }
      try {
        let apiKey: string | null;
        try {
          apiKey = (await options.getApiKey())?.trim() ?? null;
        } catch (error) {
          logger.warn(undefined, "could not read the Sapling credential", {
            code: "failed",
            errorName: error instanceof Error ? error.name : "unknown",
          });
          return errorOutcome("failed", "Credential store unavailable");
        }
        if (!apiKey) {
          return errorOutcome("not-configured", "No Sapling API key is configured");
        }
        if (!params.text.trim()) {
          return { ok: true, value: { edits: [], ignoredSentenceCount: 0 } };
        }
        const boundedText =
          params.text.length > SAPLING_MAX_TEXT_CHARS
            ? params.text.slice(0, SAPLING_MAX_TEXT_CHARS)
            : params.text;
        const chunks = splitTextIntoChunks(boundedText);
        const edits: SaplingGrammarEdit[] = [];
        let ignoredSentenceCount = 0;
        for (const chunk of chunks) {
          if (controller.signal.aborted) {
            return errorOutcome("cancelled", "Sapling request cancelled");
          }
          const outcome = await requestChunk(apiKey, chunk, controller.signal);
          if (!outcome.ok) {
            return outcome;
          }
          edits.push(...outcome.value.edits);
          ignoredSentenceCount += outcome.value.ignoredSentenceCount;
        }
        logger.debug(undefined, "sapling grammar check completed", {
          chars: boundedText.length,
          chunks: chunks.length,
          edits: edits.length,
          ignoredSentenceCount,
          durationMs: Date.now() - startedAt,
        });
        return { ok: true, value: { edits, ignoredSentenceCount } };
      } finally {
        if (params.requestId && activeChecks.get(params.requestId) === controller) {
          activeChecks.delete(params.requestId);
        }
      }
    },
    async cancelGrammarCheck(params) {
      activeChecks.get(params.requestId)?.abort();
    },
  };
}
