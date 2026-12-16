import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { useServices } from "@/hooks/useServices.js";
import { useSettings } from "@/hooks/useSettingService.js";
import { lintWritingText } from "./harperClient.js";
import { mapSaplingEditsToIssues, toWritingAssistErrorCode } from "./saplingMapping.js";
import {
  rewriteSentenceWithModel,
  type RewriteWorkspaceTarget,
} from "./rewriteClient.js";
import type { SentenceRewrite, WritingAssistResult, WritingIssue } from "./types.js";
import type { WritingLintFunction } from "./useGrammarLint.js";

export type RewriteSentenceFunction = (
  sentence: string,
  target?: RewriteWorkspaceTarget,
  signal?: AbortSignal,
) => Promise<WritingAssistResult<SentenceRewrite[]>>;

export interface WritingAssistValue {
  readonly enabled: boolean;
  /** True when the host has the model-selection + workspace text services. */
  readonly rewriteAvailable: boolean;
  /** Instant local engine (Harper worker): spelling, typos, local rules. */
  readonly lint: WritingLintFunction;
  /** Sentence-level grammar engine (Sapling via host); null without the desktop service. */
  readonly sentenceLint: WritingLintFunction | null;
  readonly rewriteSentence: RewriteSentenceFunction;
}

const UNAVAILABLE_REWRITE: RewriteSentenceFunction = async () => ({
  ok: false,
  error: { code: "unavailable", message: "Writing assist is unavailable" },
});

/**
 * Default value keeps every consumer inert (tests, storybook-like mounts, any
 * tree outside the app root): no linting, no rewrite action, no worker started.
 */
const DEFAULT_VALUE: WritingAssistValue = {
  enabled: false,
  rewriteAvailable: false,
  lint: lintWritingText,
  sentenceLint: null,
  rewriteSentence: UNAVAILABLE_REWRITE,
};

export const WritingAssistContext = createContext<WritingAssistValue>(DEFAULT_VALUE);

let nextWritingAssistRequestId = 0;

function createWritingAssistRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  nextWritingAssistRequestId += 1;
  return `writing-assist-${nextWritingAssistRequestId}`;
}

export function useWritingAssist(): WritingAssistValue {
  return useContext(WritingAssistContext);
}

/**
 * App-root provider: the single owner of the writing-assist switch, the lint
 * engines and the rewrite function. Harper runs locally in a worker; sentence
 * grammar goes through the optional desktop host service (Sapling) when a key
 * is configured; rewrites reuse `generateWorkspaceText` with the preferred model.
 */
export function WritingAssistProvider({ children }: { children: ReactNode }) {
  const services = useServices();
  const { settings } = useSettings();
  const enabled = settings != null && settings.writingAssistEnabled !== false;
  const writingAssistService = services.writingAssistService;

  const rewriteSentence = useCallback<RewriteSentenceFunction>(
    async (sentence, target, signal) =>
      rewriteSentenceWithModel({
        services,
        settings,
        sentence,
        ...(target ? { target } : {}),
        ...(signal ? { signal } : {}),
      }),
    [services, settings],
  );

  const sentenceLint = useMemo<WritingLintFunction | null>(() => {
    if (!writingAssistService) {
      return null;
    }
    return async (text, signal) => {
      if (signal?.aborted) {
        return {
          ok: false,
          error: { code: "cancelled", message: "Sapling request cancelled" },
        };
      }
      const requestId = createWritingAssistRequestId();
      const cancel = () => {
        void writingAssistService
          .cancelGrammarCheck({ requestId })
          .catch(() => undefined);
      };
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        const outcome = await writingAssistService.checkGrammar({ text, requestId });
        if (!outcome.ok) {
          return {
            ok: false,
            error: {
              code: toWritingAssistErrorCode(outcome.error.code),
              message: outcome.error.message,
            },
          };
        }
        return {
          ok: true,
          value: mapSaplingEditsToIssues(outcome.value.edits, text),
        };
      } catch (error) {
        return {
          ok: false,
          error: {
            code: "failed",
            message:
              error instanceof Error ? error.message : "Writing assist request failed",
          },
        };
      } finally {
        signal?.removeEventListener("abort", cancel);
      }
    };
  }, [writingAssistService]);

  const rewriteAvailable = Boolean(
    services.zcodeAgentService && services.modelSelectionService,
  );
  const value = useMemo<WritingAssistValue>(
    () => ({
      enabled,
      rewriteAvailable,
      lint: lintWritingText,
      sentenceLint,
      rewriteSentence,
    }),
    [enabled, rewriteAvailable, sentenceLint, rewriteSentence],
  );
  return (
    <WritingAssistContext.Provider value={value}>{children}</WritingAssistContext.Provider>
  );
}
