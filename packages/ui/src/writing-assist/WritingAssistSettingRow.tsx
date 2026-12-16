import { Switch } from "@/components/ui/switch.js";
import { useSettings } from "@/hooks/useSettingService.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { logger } from "@/logger.js";
import { SettingsRow } from "@/settings/SettingsPageParts.js";

/**
 * Agent Behavior settings row for the grammar + rewrite layer. Reads and writes
 * the single `writingAssistEnabled` setting through useSettings so every open
 * window's WritingAssistProvider flips together.
 */
export function WritingAssistSettingRow() {
  const { intl } = useZCodeIntl();
  const { settings, update } = useSettings();
  const enabled = settings?.writingAssistEnabled !== false;
  return (
    <SettingsRow
      searchId="settings.writingAssist"
      label={intl.formatMessage({ id: "settings.writingAssist" })}
      description={intl.formatMessage({ id: "settings.writingAssistDescription" })}
      control={
        <Switch
          aria-label={intl.formatMessage({ id: "settings.writingAssist" })}
          checked={enabled}
          data-testid="settings-writing-assist-switch"
          onCheckedChange={(checked) => {
            void update({ writingAssistEnabled: checked }).catch((error: unknown) => {
              logger.warn("[writing-assist] failed to update the setting", {
                errorName: error instanceof Error ? error.name : "unknown",
              });
            });
          }}
        />
      }
    />
  );
}
