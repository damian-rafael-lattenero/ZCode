import { TID_V4_COMPOSER_INPUT } from "@zcode/shared/test-ids";
import {
  clearAppData,
  setInputValueByTestIdDom,
  waitForDefaultWorkspaceReady,
} from "#e2e/helpers/desktop-app";

// Spec: docs/chat/composer-writing-assist.md (American English grammar + rewrite layer).
// Engine/field behavior is covered deterministically by packages/ui/test/writingAssist.test.ts;
// this smoke spec checks the real Electron renderer path (worker squiggles + popover apply).

type LexicalInputE2EElement = HTMLElement & {
  __zcodeLexicalInputE2E?: {
    getText: () => string;
    focus: () => void;
  };
};

const ISSUE_POPOVER = '[data-testid="writing-assist-issue-popover"]';
const SUGGESTION = '[data-testid="writing-assist-suggestion"]';
const SQUIGGLE = "[data-writing-assist-squiggle]";

async function composerText(): Promise<string> {
  return browser.execute((id) => {
    const root = document.querySelector<LexicalInputE2EElement>(`[data-testid="${id}"]`);
    return root?.__zcodeLexicalInputE2E?.getText() ?? "";
  }, TID_V4_COMPOSER_INPUT);
}

describe("composer writing assist", () => {
  after(async () => {
    await clearAppData();
  });

  it("underlines an American English typo in the composer", async () => {
    await waitForDefaultWorkspaceReady(30_000);
    await setInputValueByTestIdDom(TID_V4_COMPOSER_INPUT, "This is teh test.", {
      stabilizeLexicalCaretAtEnd: true,
      timeout: 15_000,
    });
    await browser.waitUntil(
      async () =>
        await browser.execute(
          (selector) => document.querySelectorAll(selector).length > 0,
          SQUIGGLE,
        ),
      {
        timeout: 15_000,
        timeoutMsg: "grammar squiggle did not appear under the typo",
      },
    );
  });

  it("opens the issue popover from the typo and applies the suggestion", async () => {
    await waitForDefaultWorkspaceReady(30_000);
    await setInputValueByTestIdDom(TID_V4_COMPOSER_INPUT, "This is teh test.", {
      stabilizeLexicalCaretAtEnd: true,
      timeout: 15_000,
    });
    await browser.waitUntil(
      async () =>
        await browser.execute((selector) => {
          const element = document.querySelector<HTMLElement>(selector);
          if (!element) {
            return false;
          }
          const bounds = element.getBoundingClientRect();
          return bounds.width > 0 && bounds.height > 0;
        }, SQUIGGLE),
      {
        timeout: 15_000,
        timeoutMsg: "grammar squiggle did not become visible",
      },
    );
    const point = await browser.execute((selector) => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) {
        return null;
      }
      const bounds = element.getBoundingClientRect();
      return {
        x: bounds.left + bounds.width / 2,
        y: bounds.top + bounds.height / 2,
      };
    }, SQUIGGLE);
    if (!point) {
      throw new Error("grammar squiggle disappeared before the click");
    }
    await browser
      .action("pointer")
      .move({ x: point.x, y: point.y })
      .down()
      .up()
      .perform();
    const popover = await $(ISSUE_POPOVER);
    await popover.waitForExist({ timeout: 10_000 });
    await $(SUGGESTION).click();
    await browser.waitUntil(async () => (await composerText()) === "This is the test.", {
      timeout: 10_000,
      timeoutMsg: "grammar suggestion was not applied to the composer",
    });
  });
});
