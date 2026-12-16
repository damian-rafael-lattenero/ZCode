import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { useServices } from "@/hooks/useServices.js";
import { useSettings } from "@/hooks/useSettingService.js";
import { lintWritingText } from "./harperClient.js";
import {
  rewriteSentenceWithModel,
  type RewriteWorkspaceTarget,
} from "./rewriteClient.js";
import type { SentenceRewrite, WritingAssistResult, WritingIssue } from "./types.js";

export type RewriteSentenceFunction = (
  sentence: string,
  target?: RewriteWorkspaceTarget,
  signal?: AbortSignal,
) => Promise<WritingAssistResult<SentenceRewrite[]>>;

export interface WritingAssistValue {
  readonly enabled: boolean;
  /** True when the host has the model-selection + workspace text services. */
  readonly rewriteAvailable: boolean;
  readonly lint: (text: string) => Promise<WritingAssistResult<WritingIssue[]>>;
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
  rewriteSentence: UNAVAILABLE_REWRITE,
};

export const WritingAssistContext = createContext<WritingAssistValue>(DEFAULT_VALUE);

export function useWritingAssist(): WritingAssistValue {
  return useContext(WritingAssistContext);
}

/**
 * App-root provider: the single owner of the writing-assist switch and the
 * rewrite function. Lint is local (Harper worker); rewrites reuse the host's
 * existing `generateWorkspaceText` path with the configured preferred model.
 */
export function WritingAssistProvider({ children }: { children: ReactNode }) {
  const services = useServices();
  const { settings } = useSettings();
  const enabled = settings != null && settings.writingAssistEnabled !== false;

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

  const rewriteAvailable = Boolean(
    services.zcodeAgentService && services.modelSelectionService,
  );
  const value = useMemo<WritingAssistValue>(
    () => ({ enabled, rewriteAvailable, lint: lintWritingText, rewriteSentence }),
    [enabled, rewriteAvailable, rewriteSentence],
  );
  return (
    <WritingAssistContext.Provider value={value}>{children}</WritingAssistContext.Provider>
  );
}
