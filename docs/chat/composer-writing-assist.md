# Composer writing assist (American English grammar + sentence rewrites)

Status: accepted 2026-12-16 (fork feature). Scope: desktop app and Web UI; the CLI
TUI and sandboxed plugin pages stay untouched.

A first-party writing coach for the zones where a person types prose. It pairs two
engines:

- **Local lint (Harper, offline WASM)** — instant American English spelling,
  grammar, punctuation, capitalization and style suggestions while typing. No
  network, no API key, no text leaving the renderer.
- **Sentence rewrites on demand (hardcoded fast OpenCode Go model)** — when the
  user asks, the focused sentence (or the selection) is sent to
  `opencode-go-chat/deepseek-v4.1-flash-fast` with reasoning off (`none`), using
  the OpenCode Go credentials and base URL already stored for the `opencode-go-chat`
  provider, and comes back as 2–3 labeled rewrites. Nothing is sent while typing.
  Benchmark (2026-12-16, real key, `The report was written by me.`): median 1.0 s
  for `deepseek-v4.1-flash-fast` at `reasoning_effort: none` vs 6.2 s for
  `deepseek-v4.1-flash` at `low`.

## Engines (combined mode, 2026-12-16)

- **Local (always):** Harper in a dedicated Web Worker (`Dialect.American`);
  instant spelling/typos/local rules. Text limit raised to 100,000 chars.
- **Sentence grammar (optional, desktop only):** Sapling Edits API behind the
  desktop-local `IWritingAssistService` (`packages/services/src/writing-assist/`).
  It reads the key from `ICredentialService` under
  `writing-assist:sapling-api-key`, posts chunked text with
  `variety: "us-variety"`, `lang: "en"`, `auto_apply: false`,
  `include_error_categories: true` over the host's proxy/CA-aware fetch, and
  returns absolute-offset edits plus typed value errors. Chunks are <= 3,500
  chars (sentence-preserving); one check covers at most 50,000 chars. Sapling's
  `start`/`end` are sentence-relative, so absolute = `chunk.start +
sentence_start + start` (verified against the live API 2026-12-16 — e.g.
  `I say the corrector are great.` → edit on `corrector` → `correctors`
  (`R:NOUN:NUM`), `She go to the store yesterday.` → `went`).
- **Merging:** `useGrammarLint` runs local at 250 ms and remote at 900 ms and
  `mergeWritingIssues` produces one non-overlapping underline per span: same
  span + same replacement keeps local; same span + different replacement prefers
  remote (sentence context: `went` over `goes`); partial overlap keeps the wider
  span (remote wins ties). Remote failures are silent; local issues stay.
- **Settings:** Agent Behavior adds a `Sapling API key` row (password input,
  Save/Remove, stored in the credential store; status line shows configured or
  local-only). Without a key, on Web/remote hosts, or when the desktop service
  is absent the feature falls back to Harper only.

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
               services.modelSelectionService.getView().preferredSelection (configured-model gate)
               services.zcodeAgentService.generateWorkspaceText({
                 workspacePath, workspaceIdentity,
                 selection: { providerId: "opencode-go-chat",
                              modelId: "deepseek-v4.1-flash-fast",
                              options: { reasoningLevel: "none" } },
                 messages, querySource: "writing_assist_rewrite", maxOutputTokens, requestTimeoutMs })
```

- No new host service or protocol method is introduced. Rewrites reuse the same
  utility text-generation path as commit messages (`generateWorkspaceText`), including
  caller cancellation (`AbortSignal` → `workspace/cancelGenerateText`) and the
  provider proxy/CA network stack.
- The fixed model selection constants live in
  `packages/shared/src/model-selection.ts`. The host `ApiProviderModelRuntime` recognizes
  the selection (`provider-registry-model-runtime.ts`), clones the enabled
  `deepseek-v4.1-flash` catalog entry (same credentials/base URL) and adds the `none`
  reasoning level the fast endpoint accepts. The model is not added to the user's chat
  model picker or provider registry.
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

| Scenario                 | Input                                                                                                  | Expected                                                                                                                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spelling suggestion      | `This is teh test.` in composer                                                                        | issue on `teh`; applying suggestion → `This is the test.` (one undo step)                                                                                                                                                               |
| Grammar issue            | `She go to the store yesterday.`                                                                       | Harper `Agreement` issue on `go` (span 22–24), replacement `goes`; Sapling replaces with `went` and wins the same-span merge                                                                                                            |
| Sapling sentence grammar | `I say the corrector are great.`                                                                       | Harper returns no lint (noun-verb agreement gap); Sapling Edits returns `corrector` → `correctors` (`R:NOUN:NUM`). Sapling's minimal edit is grammatical but changes number; it does not guarantee the intended `corrector is` wording. |
| Sentence rewrite         | `The report was written by me.` + rewrite shortcut                                                     | card lists 2–3 rewrites; applying one replaces the sentence as one edit; original remains on undo                                                                                                                                       |
| Native text field        | same spelling error in a shared `Textarea`                                                             | underline overlay appears; applying updates the value and fires `onChange`                                                                                                                                                              |
| Excluded fields          | `type="password"`, API-key input (`TECHNICAL_INPUT_ATTRIBUTES`), search input, disabled/readOnly field | no underline, no popover, no rewrite                                                                                                                                                                                                    |
| Disabled layer           | toggle off in Settings                                                                                 | no underlines, shortcut is inert, no worker lint                                                                                                                                                                                        |
| Stale/cancel             | type twice quickly; press Escape during rewrite                                                        | only latest lint is rendered; pending rewrite is aborted and card closes                                                                                                                                                                |
| No model                 | no configured provider/model                                                                           | rewrite card shows the model-missing notice, never calls `generateWorkspaceText`                                                                                                                                                        |

## Verification

- Fork Vitest suites (`vitest.fork.config.ts`): **45 tests passed** in
  `packages/ui/test/writingAssist.test.ts` (21: range helpers, Harper mapping,
  `useGrammarLint` sequencing, native eligibility/replacement, native
  field issue/rewrite UI, rewrite parsing/prompt/client, rewrite RPC signal
  regression, locale parity),
  `packages/ui/test/composerWritingAssist.test.ts` (1: Lexical plugin issue
  popover + one-step apply), `packages/ui/test/saplingWritingAssist.test.ts`
  (10: Sapling edit mapping, merge rules, combined local+remote lint/abort,
  locale keys), `packages/services/test/writingAssistSapling.test.ts`
  (11: chunking, host service request/offset mapping, typed errors, cancel) and
  `apps/zcode-cli/packages/bootstrap/tests/fork-writing-assist-rewrite-model.test.ts`
  (2: hardcoded fast model override, reasoning-level validation).
- Rewrite requests use the same RPC rule: never pass `AbortSignal` across the
  host boundary (it serializes to a plain object and `addEventListener` throws
  in `zcodeAgentService.generateWorkspaceText`); `rewriteSentenceWithModel`
  drops the signal from the RPC args, bounds the host call with
  `requestTimeoutMs`, and races the promise locally for cancel/timeout.
- Live Sapling probe (2026-12-16, real account token, not committed):
  `createSaplingGrammarService` returned absolute-offset edits
  `corrector → correctors` (10–19), `go → went` (35–37), `teh → the` (70–73)
  on `I say the corrector are great. She go to the store yesterday. This is teh test.`
- Engineering gates from `FORK.md`: `pnpm typecheck`, `pnpm lint`,
  `pnpm architecture:check --changed` (all green on 2026-12-16).
- Desktop E2E spec: `packages/desktop/test/e2e/ui-shell/composer/writing-assist.test.ts`
  (WebdriverIO with the real app build: **3 passing** on 2026-12-16 — Harper
  typo underline, issue popover apply, and live Sapling sentence grammar
  `I say the corrector are great.` → `I say the correctors are great.` when
  `ZCODE_E2E_SAPLING_API_KEY` is provided to the runner). The click handler
  reads the DOM selection before Lexical's editor selection (one-tick lag
  caused missed popover clicks), and host cancellation crosses RPC as
  `requestId` + `cancelGrammarCheck` because `AbortSignal` is not serializable.
- No deploy/bundle is performed from the session; the owner builds and installs via
  `scripts/build-install.nu`.
