# Composer writing assist (American English grammar + sentence rewrites)

Status: accepted 2026-12-16 (fork feature). Scope: desktop app and Web UI; the CLI
TUI and sandboxed plugin pages stay untouched.

A first-party writing coach for the zones where a person types prose. It pairs two
engines:

- **Local lint (Harper, offline WASM)** — instant American English spelling,
  grammar, punctuation, capitalization and style suggestions while typing. No
  network, no API key, no text leaving the renderer.
- **Sentence rewrites on demand (configured ZCode model)** — when the user asks,
  the focused sentence (or the selection) is sent to the model selection already
  configured in ZCode and comes back as 2–3 labeled rewrites. Nothing is sent
  while typing.

## Scope and exclusions

Included (all desktop prose surfaces):

1. Main chat composer (`LexicalChatInput` / `ConversationComposer`).
2. Shared `Input` and `Textarea` primitives everywhere they are used for prose
   (feedback text, comments, task/project/bot names, settings prose fields, automation
   instructions).
3. Bespoke prose controls wrapped individually: `SelectionCommentEditor`,
   `AutomationInstructionsComposer`, group title rename (`group-item.tsx`), bot name
   (`BotSummaryCard.tsx`).

Excluded by rule (`shouldAssistControl` returns false):

- Non-prose `input` types (`password`, `email`, `url`, `number`, `search`, `tel`,
  `date`, `time`, `file`, `checkbox`, `radio`, …); only text-like inputs
  (`text`, `search` excluded, no type means text) and `textarea` are assisted.
- `disabled` and `readOnly` controls, and empty/whitespace-only text.
- Fields that opt out of spellcheck: `spellCheck={false}`,
  `TECHNICAL_INPUT_ATTRIBUTES`, or explicit `data-grammar-check="off"`.
- API keys, provider/model IDs, URLs, JSON and code editors; the xterm terminal;
  embedded browser guests and sandboxed plugin pages; the CLI TUI (`apps/zcode-cli`).
- Dead/unmounted dialogs (`TaskSearchDialog`, `QuickPickCommandDialog`, AI Elements
  prompt-input primitives).

Mention chips and slash-command tokens in the composer are skipped: lint only reads
plain Lexical text nodes.

## Engine interface and state ownership

```
settings.writingAssistEnabled (AppSettings, default true)
        │  (single owner; Settings toggle writes via useSettings)
        ▼
useWritingAssist() ── enabled, lint, rewriteSentence│
        │                                                │
        ├─ lint: harper.worker.ts (one Web Worker, lazily created, Dialect.American)
        │      harperClient.ts sends {id, text}, accepts only the latest id
        │
        └─ rewriteSentence: existing host path, no new service
               services.modelSelectionService.getView().preferredSelection
               services.zcodeAgentService.generateWorkspaceText({
                 workspacePath, workspaceIdentity, selection, messages,
                 querySource: "writing_assist_rewrite", signal, maxOutputTokens, requestTimeoutMs })
```

- No new host service or protocol method is introduced. Rewrites reuse the same
  utility text-generation path as commit messages (`generateWorkspaceText`), including
  caller cancellation (`AbortSignal` → `workspace/cancelGenerateText`) and the
  provider proxy/CA network stack.
- `useWritingAssist` reads services through `useOptionalServices()`; without a
  service accessor (tests, partial hosts) lint remains available and the rewrite
  action reports `unavailable`. `writingAssistEnabled` defaults to enabled so
  sessions without a loaded settings snapshot still behave predictably once loaded.
- Text is never logged. Log lines use `packages/ui/src/logger.ts` and contain only
  counts, durations and error codes.

## Lint interaction

1. After the field is edited, a debounced (250 ms) lint request runs against the
   current plain text. Only the newest request result is rendered; stale responses are
   dropped, and in-flight work is cancelled on unmount, disable, or a newer edit.
2. Issues are underlined with a dotted/squiggle style in a `pointer-events-none`
   overlay:
   - Composer: an absolutely positioned overlay inside the editor wrapper; each issue
     maps text offsets back to Lexical text-node DOM ranges and draws
     `Range.getClientRects()` rectangles. Overlay recomputes on editor updates,
     scroll and resize.
   - Native `Input`/`Textarea`: a mirrored offscreen copy of the control's text and
     computed typography measures the same range rectangles; overlay coordinates are
     offset by the control's padding and scroll.
3. Clicking inside an issue span (or selecting it) opens the **issue popover**
   anchored to that rectangle:
   - message, category label, and the replacement suggestions (one button each);
   - "Improve this sentence" (requests a rewrite for the sentence at the issue);
   - "Dismiss" closes the popover; Escape and outside click close it.
4. Apply replaces the exact issue range as one edit:
   - Composer: one Lexical update selecting the mapped range and `insertText`, so undo
     reverts it in a single step; mentions/slash tokens outside the range stay intact.
   - Native: `setSelectionRange(start, end)` then `document.execCommand("insertText",
     false, replacement)`, which fires a real `input` event (React `onChange` sees the
     new value) and participates in native undo.
5. Empty fields are not linted. Fields over 20,000 characters skip lint. A field's
   issues clear immediately when the layer is disabled or the field is removed.

## Sentence rewrite interaction

- Triggered on demand only:
  - shortcut command `rewriteSentence` (`packages/shared/src/shortcutCommands.ts`,
    default `CmdOrCtrl+Shift+E`, editable in Shortcut Settings; handler registered in
    `useAppKeyboard` and dispatched through a module-level request bus to whichever
    assisted control contains `document.activeElement`);
  - the "Improve this sentence" button in an issue popover.
- Target: the current selection when non-empty, otherwise the sentence containing the
  caret (`findSentenceRangeAt`), trimmed to the sentence's non-whitespace bounds.
  Empty/whitespace target does nothing.
- Request prompt: system message: American English copy editor; preserve meaning,
  facts, names and the user's voice; return strict JSON
  `{"rewrites":[{"label":"Natural","text":"...","explanation":"..."}]}` with 2–3
  distinct rewrites (Natural, Concise, Formal) and an optional ≤ 1-line explanation.
  User message: the sentence only. `maxOutputTokens` capped (1200), timeout 30 s.
- Response parsing: strip markdown fences, `JSON.parse`, validate with zod
  (`safeParse`), drop rewrites identical to the original, dedupe by text, cap at 3.
  Any failure yields a typed error (`no-model`, `invalid-response`, `timeout`,
  `cancelled`, `unavailable`, `failed`) rendered in the card; there are no automatic
  retries.
- UI states: `idle → loading → success | error`; the card lists labeled rewrites with
  their explanation and an Apply button each. Apply replaces the sentence range (or
  selection) as one undoable edit through the same path as lint fixes. Escape, outside
  click, or a newer request cancels a pending request and closes the card. Overlay
  issues are suppressed while the rewrite card is open.
- When no model is configured (no `preferredSelection`) the card shows a short message
  with a button to open Model Settings instead of sending a request.

## Settings and i18n

- `AppSettings.writingAssistEnabled: boolean` (default `true`) is declared in all
  three places: `packages/shared/src/protocol.ts`, `appSettingsObjectSchema` and
  `appSettingsPatchSchema` in `packages/shared/src/validationAppSettings.ts`.
- Settings UI: a `Switch` row (test id `settings-writing-assist-switch`) in Agent
  Behavior settings next to the other behavior switches. Toggling off removes all
  underlines/popovers, makes the shortcut inert, and never starts the worker.
- All visible strings go through `useZCodeIntl` with keys in every locale file
  (`en-US`, `zh-CN`, `ja-JP`, `ko-KR`, `ru-RU`).

## Acceptance (literal strings pinned in tests/E2E)

| Scenario | Input | Expected |
| --- | --- | --- |
| Spelling suggestion | `This is teh test.` in composer | issue on `teh`; applying suggestion → `This is the test.` (one undo step) |
| Grammar issue | `She go to the store yesterday.` | Harper `Agreement` issue on `go` (span 22–24), replacement `goes` |
| Sentence rewrite | `The report was written by me.` + rewrite shortcut | card lists 2–3 rewrites; applying one replaces the sentence as one edit; original remains on undo |
| Native text field | same spelling error in a shared `Textarea` | underline overlay appears; applying updates the value and fires `onChange` |
| Excluded fields | `type="password"`, API-key input (`TECHNICAL_INPUT_ATTRIBUTES`), search input, disabled/readOnly field | no underline, no popover, no rewrite |
| Disabled layer | toggle off in Settings | no underlines, shortcut is inert, no worker lint |
| Stale/cancel | type twice quickly; press Escape during rewrite | only latest lint is rendered; pending rewrite is aborted and card closes |
| No model | no configured provider/model | rewrite card shows the model-missing notice, never calls `generateWorkspaceText` |

## Verification

- Fork Vitest suites (`vitest.fork.config.ts`, jsdom):
  `packages/ui/test/writingAssist.test.ts` (20 tests: range helpers, Harper lint
  mapping, `useGrammarLint` sequencing, native eligibility/replacement, native
  field issue/rewrite UI, rewrite parsing/prompt/client, locale key parity) and
  `packages/ui/test/composerWritingAssist.test.ts` (Lexical plugin issue popover
  + one-step suggestion apply with a fake engine).
- Engineering gates from `FORK.md`: `pnpm typecheck`, `pnpm lint`,
  `pnpm architecture:check --changed` (all green on 2026-12-16).
- Desktop E2E smoke spec: `packages/desktop/test/e2e/ui-shell/composer/writing-assist.test.ts`
  (WebdriverIO with the real app build; verify the worker squiggle + popover
  apply path when a built app is available).
- No deploy/bundle is performed from the session; the owner builds and installs via
  `scripts/build-install.nu`.
