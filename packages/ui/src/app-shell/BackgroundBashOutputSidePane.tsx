import { memo, useLayoutEffect, useRef } from "react";
import { ArrowDownIcon, Clock3, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { ScrollFadeViewport } from "@/components/ui/scroll-fade-viewport.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useBackgroundBashOutput } from "@/hooks/useBackgroundBashOutput.js";
import { logger } from "@/logger.js";
import type { BackgroundBashSidePaneTab } from "@/lib/workspaceSidePane.js";
import type { CodeViewerSource } from "@/lib/codeViewer.js";

/**
 * The pane's header identity. The wire only carries the output tail, so the command,
 * start time and status ride the side-tab request — captured from the snapshot when the
 * row was clicked. Without them the log has no producer and the pane is a blind tail.
 */
const STATUS_MESSAGE_KEYS = {
  running: "bashOutput.status.running",
  // The terminal states reuse the background-work labels that already exist in every
  // locale; `timed_out`/`spawn_error` read as Failed on purpose (the raw status stays
  // on the section's data-status for diagnosis).
  completed: "backgroundTool.status.success",
  failed: "backgroundTool.status.error",
  timed_out: "backgroundTool.status.error",
  cancelled: "backgroundTool.status.cancelled",
  spawn_error: "backgroundTool.status.error",
} as const;

function statusMessageKey(status: string): string {
  return (
    STATUS_MESSAGE_KEYS[status as keyof typeof STATUS_MESSAGE_KEYS] ?? "backgroundTool.status.error"
  );
}

function formatStartedAt(locale: string, startedAt: number): string {
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(startedAt));
}

export const BackgroundBashOutputSidePane = memo(function BackgroundBashOutputSidePane({
  tab,
  visible,
  onOpenCodeViewer,
}: {
  tab: BackgroundBashSidePaneTab;
  visible: boolean;
  onOpenCodeViewer?: (source: CodeViewerSource) => void;
}) {
  const { intl, locale } = useZCodeIntl();
  const preview = useBackgroundBashOutput(tab, visible);
  const { latest, display, following } = preview;
  const command = tab.command?.trim() || tab.title;
  const startedAt = tab.startedAt;
  const scroll = useRef<HTMLDivElement>(null);
  const previousTop = useRef(0);
  useLayoutEffect(() => {
    if (!visible || !following || !scroll.current) return;
    scroll.current.scrollTop = scroll.current.scrollHeight;
    previousTop.current = scroll.current.scrollTop;
  }, [visible, following, display?.output]);

  return (
    <section
      data-testid="background-bash-details"
      data-work-id={tab.workId}
      data-status={latest?.status ?? "loading"}
      data-following={following}
      className="flex h-full min-h-0 min-w-0 flex-col bg-panel text-ui-base text-foreground-subtle"
    >
      {/* Identity first: the command the terminal received, its state, when it started
          and where the whole log lives. The tail alone never said what produced it. */}
      <header
        data-testid="background-bash-statusbar"
        className="shrink-0 border-b border-border/60 px-4 pt-3 pb-2.5"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-ui-sm">
          <span
            role="status"
            data-testid="background-bash-running"
            className="flex shrink-0 items-center gap-2"
          >
            {latest?.status === "running" || (latest === null && preview.error === null) ? (
              <LoaderCircle className="size-3 animate-spin" />
            ) : null}
            {latest ? (
              <span data-testid="background-bash-status">
                {intl.formatMessage({ id: statusMessageKey(latest.status) })}
              </span>
            ) : null}
          </span>
          {startedAt !== undefined ? (
            <span className="flex shrink-0 items-center gap-1 tabular-nums text-foreground-subtle">
              <Clock3 aria-hidden="true" className="size-3" />
              {formatStartedAt(locale, startedAt)}
            </span>
          ) : null}
          <span
            className="min-w-0 truncate font-mono text-foreground-subtle"
            title={tab.workId}
            data-testid="background-bash-work-id"
          >
            {tab.workId}
          </span>
          {latest && onOpenCodeViewer ? (
            <Button
              variant="link"
              size="xs"
              className="ml-auto h-auto shrink-0 px-0 text-ui-sm text-foreground-subtle"
              title={latest.outputPath}
              data-testid="background-bash-file"
              onClick={() =>
                onOpenCodeViewer({
                  type: "file",
                  path: latest.outputPath,
                  title: latest.outputPath.split(/[\\/]/).pop() ?? latest.outputPath,
                  workspacePath: tab.workspacePath,
                  workspaceIdentity: tab.workspaceIdentity,
                  workspaceRemoteSessionId: tab.remoteSessionId,
                })
              }
            >
              {intl.formatMessage({ id: "bashOutput.fullFile" })}
            </Button>
          ) : null}
        </div>
        <pre
          data-testid="background-bash-command"
          className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-ui-base leading-5 text-foreground"
        >
          <span aria-hidden="true" className="select-none text-foreground-subtle">
            ${" "}
          </span>
          {command}
        </pre>
        {latest?.truncated ? (
          <p className="mt-1 text-ui-xs text-foreground-subtle">
            {intl.formatMessage({ id: "backgroundTool.truncated" })}
          </p>
        ) : null}
      </header>
      {preview.error ? (
        <div role="alert" className="flex shrink-0 items-center gap-2 px-4 py-2 text-danger">
          <span>{intl.formatMessage({ id: `bashOutput.error.${preview.error}` })}</span>
          {preview.errorCode ? (
            <span className="font-mono text-ui-sm">[{preview.errorCode}]</span>
          ) : null}
          <Button variant="ghost" size="sm" onClick={preview.refresh}>
            {intl.formatMessage({ id: "bashOutput.retry" })}
          </Button>
        </div>
      ) : null}
      <div className="relative min-h-0 flex-1">
        <ScrollFadeViewport
          ref={scroll}
          data-testid="background-bash-scroll"
          className="h-full overflow-auto px-4 py-3"
          tabIndex={0}
          onScroll={(event) => {
            if (!visible) return;
            const el = event.currentTarget;
            const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 8;
            if (following && el.scrollTop < previousTop.current && !atBottom) {
              preview.pause();
              logger.debug("Background Bash output following changed", {
                workId: tab.workId,
                following: false,
              });
            } else if (!following && atBottom) {
              // 手动滚到底部也要恢复查询跟随，否则已到底时悬浮箭头仍会常驻。
              preview.resume();
              logger.debug("Background Bash output following changed", {
                workId: tab.workId,
                following: true,
              });
            }
            previousTop.current = el.scrollTop;
          }}
        >
          <pre
            data-testid="background-bash-output"
            className="whitespace-pre-wrap break-words font-mono text-ui-base leading-5"
          >
            {display?.output || (display ? intl.formatMessage({ id: "bashOutput.empty" }) : "")}
          </pre>
        </ScrollFadeViewport>
        {!following ? (
          <Button
            variant="outline"
            size="icon"
            type="button"
            className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-card shadow-sm hover:bg-card-selected"
            data-testid="background-bash-resume"
            aria-label={intl.formatMessage({ id: "chat.scrollToBottom" })}
            title={intl.formatMessage({ id: "chat.scrollToBottom" })}
            onClick={preview.resume}
          >
            <ArrowDownIcon className="size-4" />
          </Button>
        ) : null}
      </div>
    </section>
  );
});
