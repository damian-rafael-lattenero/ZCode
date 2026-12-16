import type { WritingAssistResult, WritingIssue } from "./types.js";

interface HarperWorkerResponse {
  readonly id: number;
  readonly ok: boolean;
  readonly issues?: WritingIssue[];
  readonly message?: string;
}

type PendingLint = (result: WritingAssistResult<WritingIssue[]>) => void;

const pending = new Map<number, PendingLint>();
let worker: Worker | null = null;
let workerUnavailable = false;
let nextRequestId = 0;

function failAllPending(message: string): void {
  for (const resolve of pending.values()) {
    resolve({ ok: false, error: { code: "failed", message } });
  }
  pending.clear();
}

function attachWorker(current: Worker): void {
  current.addEventListener("message", (event: MessageEvent<HarperWorkerResponse>) => {
    const data = event.data;
    if (!data || typeof data.id !== "number") {
      return;
    }
    const resolve = pending.get(data.id);
    if (!resolve) {
      return;
    }
    pending.delete(data.id);
    if (data.ok && Array.isArray(data.issues)) {
      resolve({ ok: true, value: data.issues });
    } else {
      resolve({
        ok: false,
        error: { code: "failed", message: data.message ?? "Harper lint failed" },
      });
    }
  });
  current.addEventListener("error", () => {
    worker = null;
    failAllPending("Harper worker crashed");
  });
  current.addEventListener("messageerror", () => {
    failAllPending("Harper worker message could not be deserialized");
  });
}

function getWorker(): Worker | null {
  if (worker || workerUnavailable || typeof Worker === "undefined") {
    return worker;
  }
  try {
    worker = new Worker(new URL("./harper.worker.ts", import.meta.url), { type: "module" });
    attachWorker(worker);
  } catch {
    workerUnavailable = true;
    worker = null;
  }
  return worker;
}

/** Lint plain text with the shared Harper worker; resolves with typed results. */
export function lintWritingText(
  text: string,
): Promise<WritingAssistResult<WritingIssue[]>> {
  const current = getWorker();
  if (!current) {
    return Promise.resolve({
      ok: false,
      error: { code: "unavailable", message: "Local grammar engine is unavailable" },
    });
  }
  const id = ++nextRequestId;
  return new Promise<WritingAssistResult<WritingIssue[]>>((resolve) => {
    pending.set(id, resolve);
    current.postMessage({ id, text });
  });
}

/** Test hook: forget the worker so unit tests can inject their own lint function. */
export function resetWritingAssistWorkerForTests(): void {
  worker?.terminate();
  worker = null;
  workerUnavailable = false;
  pending.clear();
}
