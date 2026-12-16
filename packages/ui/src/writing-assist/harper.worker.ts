/**
 * Dedicated Web Worker for Harper (offline American English linting). The WASM
 * binary is inlined so Electron's file:// renderer never needs a network or
 * extra asset path. Runs in a separate thread; the main bundle stays lean and
 * linting large drafts cannot block typing.
 */
import { Dialect, LocalLinter } from "harper.js";
import { binaryInlined } from "harper.js/binaryInlined";
import { mapHarperLints } from "./harperMapping.js";
import type { RawHarperLint, WritingIssue } from "./types.js";

interface HarperLintWorkerRequest {
  readonly id: number;
  readonly text: string;
}

type HarperLintWorkerResponse =
  | { readonly id: number; readonly ok: true; readonly issues: WritingIssue[] }
  | { readonly id: number; readonly ok: false; readonly message: string };

interface WorkerScope {
  onmessage: ((event: MessageEvent<HarperLintWorkerRequest>) => void) | null;
  postMessage(message: HarperLintWorkerResponse): void;
}

const scope = globalThis as unknown as WorkerScope;
const linter = new LocalLinter({ binary: binaryInlined, dialect: Dialect.American });
let tail: Promise<void> = Promise.resolve();

async function handleRequest(request: HarperLintWorkerRequest): Promise<void> {
  try {
    await linter.setup();
    const lints = await linter.lint(request.text, { language: "plaintext" });
    const raw: RawHarperLint[] = [];
    for (const lint of lints) {
      const span = lint.span();
      const start = span.start;
      const end = span.end;
      span.free();
      const kind = lint.lint_kind();
      const message = lint.message();
      const suggestions: string[] = [];
      for (const suggestion of lint.suggestions()) {
        suggestions.push(suggestion.get_replacement_text());
        suggestion.free();
      }
      lint.free();
      raw.push({ start, end, kind, message, suggestions });
    }
    const issues = mapHarperLints(raw, request.text);
    scope.postMessage({ id: request.id, ok: true, issues });
  } catch (error) {
    scope.postMessage({
      id: request.id,
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

scope.onmessage = (event: MessageEvent<HarperLintWorkerRequest>) => {
  const request = event.data;
  if (!request || typeof request.id !== "number" || typeof request.text !== "string") {
    return;
  }
  tail = tail.then(() => handleRequest(request));
};
