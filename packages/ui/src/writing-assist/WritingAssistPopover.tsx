import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Loader2, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useOptionalTabStore } from "@/store/TabStoreProvider.js";
import type { SentenceRewrite, WritingIssue, WritingSuggestion } from "./types.js";
import type { RewriteControllerState } from "./useRewriteController.js";

const CARD_WIDTH = 320;
const VIEWPORT_MARGIN = 8;

interface PopupPosition {
  readonly left: number;
  readonly top: number;
}

function clampPopupPosition(anchorRect: DOMRect, width: number, height: number): PopupPosition {
  const viewportWidth = typeof window === "undefined" ? 1024 : window.innerWidth;
  const viewportHeight = typeof window === "undefined" ? 768 : window.innerHeight;
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - width - VIEWPORT_MARGIN);
  const left = Math.max(VIEWPORT_MARGIN, Math.min(maxLeft, anchorRect.left));
  const below = anchorRect.bottom + 6;
  const above = anchorRect.top - height - 6;
  const fitsBelow = below + height <= viewportHeight - VIEWPORT_MARGIN;
  const preferredTop = fitsBelow || above < VIEWPORT_MARGIN ? below : above;
  const maxTop = Math.max(VIEWPORT_MARGIN, viewportHeight - height - VIEWPORT_MARGIN);
  const top = Math.max(VIEWPORT_MARGIN, Math.min(maxTop, preferredTop));
  return { left, top };
}

function PopupCard({
  anchorRect,
  ariaLabel,
  testId,
  onClose,
  children,
}: {
  anchorRect: DOMRect;
  ariaLabel: string;
  testId: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<PopupPosition>(() =>
    clampPopupPosition(anchorRect, CARD_WIDTH, 160),
  );

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) {
      return;
    }
    const update = () => {
      const rect = card.getBoundingClientRect();
      setPosition(
        clampPopupPosition(
          anchorRect,
          rect.width > 0 ? rect.width : CARD_WIDTH,
          rect.height > 0 ? rect.height : 160,
        ),
      );
    };
    update();
    const handle = () => update();
    window.addEventListener("resize", handle);
    window.addEventListener("scroll", handle, true);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(handle);
    observer?.observe(card);
    return () => {
      window.removeEventListener("resize", handle);
      window.removeEventListener("scroll", handle, true);
      observer?.disconnect();
    };
  }, [anchorRect]);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }
      if (cardRef.current?.contains(target)) {
        return;
      }
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [onClose]);

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      ref={cardRef}
      role="dialog"
      aria-label={ariaLabel}
      data-testid={testId}
      className="fixed z-[70] w-[320px] max-w-[calc(100vw-16px)] rounded-xl border border-popover-border bg-popover p-3 text-ui-base text-popover-foreground shadow-md"
      style={{ left: position.left, top: position.top }}
      // Keep the caret/selection in the underlying editor while clicking card controls.
      onMouseDown={(event) => event.preventDefault()}
    >
      {children}
    </div>,
    document.body,
  );
}

function CardCloseButton({ onClose }: { onClose: () => void }) {
  const { intl } = useZCodeIntl();
  return (
    <button
      type="button"
      aria-label={intl.formatMessage({ id: "writingAssist.close" })}
      data-testid="writing-assist-close"
      className="flex size-5 shrink-0 items-center justify-center rounded text-foreground-subtle hover:bg-hover hover:text-foreground"
      onClick={onClose}
    >
      <X className="size-3.5" />
    </button>
  );
}

export function IssueCard({
  issue,
  anchorRect,
  canImprove,
  onApplySuggestion,
  onImproveSentence,
  onClose,
}: {
  issue: WritingIssue;
  anchorRect: DOMRect;
  canImprove: boolean;
  onApplySuggestion: (suggestion: WritingSuggestion) => void;
  onImproveSentence: () => void;
  onClose: () => void;
}) {
  const { intl } = useZCodeIntl();
  return (
    <PopupCard
      anchorRect={anchorRect}
      onClose={onClose}
      ariaLabel={intl.formatMessage({ id: "writingAssist.issuePopover.label" })}
      testId="writing-assist-issue-popover"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="rounded-full bg-hover px-2 py-0.5 text-ui-sm text-[var(--color-warning)]">
          {intl.formatMessage({ id: `writingAssist.category.${issue.category}` })}
        </span>
        <CardCloseButton onClose={onClose} />
      </div>
      <p className="mt-2 text-ui-base leading-5 text-foreground">{issue.message}</p>
      {issue.suggestions.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {issue.suggestions.map((suggestion) => (
            <Button
              key={suggestion.text}
              type="button"
              variant="secondary"
              size="sm"
              data-testid="writing-assist-suggestion"
              onClick={() => onApplySuggestion(suggestion)}
            >
              {suggestion.text}
            </Button>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-ui-sm text-foreground-subtle">
          {intl.formatMessage({ id: "writingAssist.issuePopover.noSuggestions" })}
        </p>
      )}
      {canImprove ? (
        <div className="mt-3 flex items-center justify-end border-t border-border pt-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="writing-assist-improve-sentence"
            onClick={onImproveSentence}
          >
            <Sparkles className="size-3.5" />
            {intl.formatMessage({ id: "writingAssist.issuePopover.improveSentence" })}
          </Button>
        </div>
      ) : null}
    </PopupCard>
  );
}

export function RewriteCard({
  state,
  onApply,
  onClose,
}: {
  state: RewriteControllerState;
  onApply: (rewrite: SentenceRewrite) => void;
  onClose: () => void;
}) {
  const { intl } = useZCodeIntl();
  const openSettingsTab = useOptionalTabStore((store) => store.openSettingsTab);
  if (!state.open || !state.anchorRect) {
    return null;
  }
  return (
    <PopupCard
      anchorRect={state.anchorRect}
      onClose={onClose}
      ariaLabel={intl.formatMessage({ id: "writingAssist.rewrite.title" })}
      testId="writing-assist-rewrite-popover"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 text-ui-base font-medium">
          <Sparkles className="size-3.5 text-foreground-subtle" />
          {intl.formatMessage({ id: "writingAssist.rewrite.title" })}
        </div>
        <CardCloseButton onClose={onClose} />
      </div>
      <p className="mt-1 line-clamp-2 text-ui-sm text-foreground-subtle">{state.original}</p>

      {state.status === "loading" ? (
        <div
          className="mt-3 flex items-center gap-2 text-ui-base text-foreground-subtle"
          data-testid="writing-assist-rewrite-loading"
        >
          <Loader2 className="size-4 animate-spin" />
          {intl.formatMessage({ id: "writingAssist.rewrite.loading" })}
        </div>
      ) : null}

      {state.status === "error" && state.error ? (
        <div className="mt-3 space-y-2" data-testid="writing-assist-rewrite-error">
          <p className="text-ui-base text-foreground">
            {intl.formatMessage({ id: `writingAssist.rewrite.error.${state.error.code}` })}
          </p>
          {state.error.code === "no-model" && openSettingsTab ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onClose();
                openSettingsTab();
              }}
            >
              {intl.formatMessage({ id: "writingAssist.rewrite.openSettings" })}
            </Button>
          ) : null}
        </div>
      ) : null}

      {state.status === "success" ? (
        <div className="mt-3 space-y-2">
          {state.rewrites.map((rewrite) => (
            <div
              key={`${rewrite.label}:${rewrite.text}`}
              className="rounded-lg border border-border p-2"
              data-testid="writing-assist-rewrite-option"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-ui-sm font-medium text-foreground">{rewrite.label}</span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid="writing-assist-rewrite-apply"
                  onClick={() => onApply(rewrite)}
                >
                  {intl.formatMessage({ id: "writingAssist.rewrite.apply" })}
                </Button>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-ui-base text-foreground">
                {rewrite.text}
              </p>
              {rewrite.explanation ? (
                <p className="mt-1 text-ui-sm text-foreground-subtle">{rewrite.explanation}</p>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </PopupCard>
  );
}
