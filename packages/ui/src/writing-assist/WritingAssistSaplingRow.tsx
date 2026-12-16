import { useEffect, useState } from "react";
import { SAPLING_API_KEY_CREDENTIAL } from "@zcode/services";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import { useOptionalServices } from "@/hooks/useServices.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { logger } from "@/logger.js";
import { SettingsRow } from "@/settings/SettingsPageParts.js";

type KeyStatus = "loading" | "idle" | "saving" | "error";

/**
 * Settings row for the optional Sapling Edits key. The desktop host service
 * reads the same credential key; an empty store means local-only Harper lint.
 */
export function WritingAssistSaplingRow() {
  const { intl } = useZCodeIntl();
  const services = useOptionalServices();
  const credentialService = services?.credentialService;
  const available = Boolean(services?.writingAssistService && credentialService);
  const [draft, setDraft] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [status, setStatus] = useState<KeyStatus>("loading");

  useEffect(() => {
    if (!available || !credentialService) {
      setHasKey(false);
      setStatus("idle");
      return;
    }
    let cancelled = false;
    setStatus("loading");
    void credentialService.load(SAPLING_API_KEY_CREDENTIAL).then(
      (value) => {
        if (cancelled) {
          return;
        }
        setHasKey(Boolean(value?.trim()));
        setStatus("idle");
      },
      () => {
        if (cancelled) {
          return;
        }
        setHasKey(false);
        setStatus("error");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [available, credentialService]);

  if (!available || !credentialService) {
    return null;
  }

  const saveKey = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      return;
    }
    setStatus("saving");
    void credentialService.save(SAPLING_API_KEY_CREDENTIAL, trimmed).then(
      () => {
        setDraft("");
        setHasKey(true);
        setStatus("idle");
      },
      (error: unknown) => {
        logger.warn("[writing-assist] failed to save the Sapling key", {
          errorName: error instanceof Error ? error.name : "unknown",
        });
        setStatus("error");
      },
    );
  };

  const removeKey = () => {
    setStatus("saving");
    void credentialService.delete(SAPLING_API_KEY_CREDENTIAL).then(
      () => {
        setDraft("");
        setHasKey(false);
        setStatus("idle");
      },
      (error: unknown) => {
        logger.warn("[writing-assist] failed to remove the Sapling key", {
          errorName: error instanceof Error ? error.name : "unknown",
        });
        setStatus("error");
      },
    );
  };

  const statusText =
    status === "error"
      ? intl.formatMessage({ id: "settings.writingAssistSaplingError" })
      : hasKey
        ? intl.formatMessage({ id: "settings.writingAssistSaplingConfigured" })
        : intl.formatMessage({ id: "settings.writingAssistSaplingNotConfigured" });

  return (
    <SettingsRow
      searchId="settings.writingAssistSaplingKey"
      label={intl.formatMessage({ id: "settings.writingAssistSaplingKey" })}
      description={intl.formatMessage({ id: "settings.writingAssistSaplingKeyDescription" })}
      control={
        <div className="flex w-[360px] max-w-full flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <Input
              type="password"
              size="lg"
              autoComplete="off"
              spellCheck={false}
              value={draft}
              aria-label={intl.formatMessage({ id: "settings.writingAssistSaplingKey" })}
              placeholder={intl.formatMessage({
                id: "settings.writingAssistSaplingKeyPlaceholder",
              })}
              data-testid="settings-writing-assist-sapling-key-input"
              onChange={(event) => setDraft(event.currentTarget.value)}
            />
            <Button
              type="button"
              variant="secondary"
              size="lg"
              disabled={status === "saving" || !draft.trim()}
              data-testid="settings-writing-assist-sapling-key-save"
              onClick={saveKey}
            >
              {intl.formatMessage({ id: "settings.writingAssistSaplingSave" })}
            </Button>
            {hasKey ? (
              <Button
                type="button"
                variant="ghost"
                size="lg"
                disabled={status === "saving"}
                data-testid="settings-writing-assist-sapling-key-remove"
                onClick={removeKey}
              >
                {intl.formatMessage({ id: "settings.writingAssistSaplingRemove" })}
              </Button>
            ) : null}
          </div>
          <span
            className="text-ui-sm text-foreground-subtle"
            data-testid="settings-writing-assist-sapling-status"
          >
            {statusText}
          </span>
        </div>
      }
    />
  );
}
