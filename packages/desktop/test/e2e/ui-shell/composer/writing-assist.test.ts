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

  // Live Sapling path: only runs when the runner provides a key (seeded into
  // the isolated E2E credential store by e2e-startup-credentials).
  (process.env.ZCODE_E2E_SAPLING_API_KEY ? it : it.skip)(
    "corrects sentence-level grammar through Sapling when a key is stored",
    async () => {
      const original = "I say the corrector are great.";
      await waitForDefaultWorkspaceReady(30_000);
      // Clear leftover Harper squiggles so the wait observes the Sapling issue.
      // "This is the test." is lint-clean for Harper ("OK" would be flagged).
      await setInputValueByTestIdDom(TID_V4_COMPOSER_INPUT, "This is the test.", {
        stabilizeLexicalCaretAtEnd: true,
        timeout: 15_000,
      });
      await browser.waitUntil(
        async () =>
          await browser.execute(
            (selector) => document.querySelectorAll(selector).length === 0,
            SQUIGGLE,
          ),
        {
          timeout: 10_000,
          timeoutMsg: "stale grammar squiggles did not clear before the Sapling test",
        },
      );
      await setInputValueByTestIdDom(TID_V4_COMPOSER_INPUT, original, {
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
          timeout: 20_000,
          timeoutMsg: "Sapling sentence-grammar squiggle did not appear",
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
        throw new Error("Sapling grammar squiggle disappeared before the click");
      }
      await browser
        .action("pointer")
        .move({ x: point.x, y: point.y })
        .down()
        .up()
        .perform();
      const popover = await $(ISSUE_POPOVER);
      await popover.waitForExist({ timeout: 10_000 });
      const suggestion = await $(SUGGESTION);
      await suggestion.waitForDisplayed({ timeout: 5_000 });
      await suggestion.click();
      await browser.waitUntil(
        async () => {
          const text = await composerText();
          return text !== original && text.includes("great.");
        },
        {
          timeout: 10_000,
          timeoutMsg: "Sapling grammar suggestion was not applied to the composer",
        },
      );
    },
  );
});
