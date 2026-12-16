import { useCallback, useEffect, useRef, useState } from "react";
import type { RewriteWorkspaceTarget } from "./rewriteClient.js";
import type { SentenceRewrite, TextSpan, WritingAssistError } from "./types.js";
import type { RewriteSentenceFunction } from "./useWritingAssist.js";

export interface RewriteTarget {
  readonly text: string;
  readonly span: TextSpan;
  readonly anchorRect: DOMRect;
}

export interface RewriteAdapter {
  /** Current selection or sentence at the caret; optionally overridden by an issue span. */
  getTarget(overrideSpan?: TextSpan, overrideAnchorRect?: DOMRect): RewriteTarget | null;
  /** Replace text span in the underlying editor/control (one undo step). */
  replaceSpan(span: TextSpan, replacement: string): void;
}

export interface RewriteControllerState {
  readonly open: boolean;
  readonly status: "loading" | "success" | "error";
  readonly original: string;
  readonly rewrites: readonly SentenceRewrite[];
  readonly error: WritingAssistError | null;
  readonly anchorRect: DOMRect | null;
  readonly span: TextSpan | null;
}

const CLOSED_STATE: RewriteControllerState = {
  open: false,
  status: "loading",
  original: "",
  rewrites: [],
  error: null,
  anchorRect: null,
  span: null,
};

export interface RewriteControllerOptions {
  readonly enabled: boolean;
  readonly rewriteAvailable: boolean;
  readonly rewriteSentence: RewriteSentenceFunction;
  readonly adapter: RewriteAdapter;
  readonly workspaceTarget?: RewriteWorkspaceTarget;
}

export interface RewriteController {
  readonly state: RewriteControllerState;
  start(overrideSpan?: TextSpan, overrideAnchorRect?: DOMRect): void;
  apply(rewrite: SentenceRewrite): void;
  cancel(): void;
}

/**
 * On-demand sentence rewrite state machine shared by the composer and native
 * fields. A request token discards stale completions; cancellation aborts the
 * model call through its AbortSignal. State is local to the focused control.
 */
export function useRewriteController(options: RewriteControllerOptions): RewriteController {
  const { enabled, rewriteAvailable, rewriteSentence, adapter, workspaceTarget } = options;
  const [state, setState] = useState<RewriteControllerState>(CLOSED_STATE);
  const stateRef = useRef(state);
  stateRef.current = state;
  const adapterRef = useRef(adapter);
  adapterRef.current = adapter;
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    requestIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setState(CLOSED_STATE);
  }, []);

  useEffect(() => () => {
    requestIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const start = useCallback(
    (overrideSpan?: TextSpan, overrideAnchorRect?: DOMRect) => {
      if (!enabled) {
        return;
      }
      const target = adapterRef.current.getTarget(overrideSpan, overrideAnchorRect);
      if (!target || !target.text.trim()) {
        return;
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      setState({
        open: true,
        status: "loading",
        original: target.text,
        rewrites: [],
        error: null,
        anchorRect: target.anchorRect,
        span: target.span,
      });
      if (!rewriteAvailable) {
        setState((previous) =>
          requestId === requestIdRef.current
            ? {
                ...previous,
                status: "error",
                error: { code: "no-model", message: "No model is configured" },
              }
            : previous,
        );
        return;
      }
      void rewriteSentence(
        target.text,
        workspaceTarget,
        controller.signal,
      ).then((result) => {
        if (requestId !== requestIdRef.current) {
          return;
        }
        if (result.ok) {
          setState((previous) => ({
            ...previous,
            status: "success",
            rewrites: result.value,
          }));
          return;
        }
        if (result.error.code === "cancelled") {
          setState(CLOSED_STATE);
          return;
        }
        setState((previous) => ({
          ...previous,
          status: "error",
          error: result.error,
        }));
      });
    },
    [enabled, rewriteAvailable, rewriteSentence, workspaceTarget],
  );

  const apply = useCallback((rewrite: SentenceRewrite) => {
    const span = stateRef.current.span;
    if (span) {
      adapterRef.current.replaceSpan(span, rewrite.text);
    }
    requestIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setState(CLOSED_STATE);
  }, []);

  return { state, start, apply, cancel };
}
