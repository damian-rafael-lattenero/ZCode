import { describe, expect, it, vi } from "vitest";
import { splitTextIntoChunks } from "../src/writing-assist/saplingChunks.js";
import {
  createSaplingGrammarService,
  SAPLING_EDITS_URL,
  SAPLING_MAX_TEXT_CHARS,
} from "../src/writing-assist/saplingGrammarService.js";
import type { SaplingGrammarServiceOptions } from "../src/writing-assist/saplingGrammarService.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function serviceWithFetch(
  fetchImpl: typeof fetch,
  apiKey: string | null = "test-key",
): ReturnType<typeof createSaplingGrammarService> {
  return createSaplingGrammarService({
    getApiKey: async () => apiKey,
    fetchImpl,
  });
}

function requestBody(init: RequestInit | undefined): Record<string, unknown> {
  return JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
}

const SAMPLE_EDITS = [
  {
    sentence: "I say the corrector are great.",
    sentence_start: 0,
    start: 10,
    end: 19,
    replacement: "correctors",
    error_type: "R:NOUN:NUM",
    general_error_type: "Grammar",
  },
  {
    sentence: "This is teh test.",
    sentence_start: 31,
    start: 8,
    end: 11,
    replacement: "the",
    error_type: "M:DET:ART",
    general_error_type: "Grammar",
  },
];

describe("writing-assist Sapling chunking", () => {
  it("keeps short text in one chunk and preserves offsets", () => {
    expect(splitTextIntoChunks("Hello world.")).toEqual([
      { start: 0, text: "Hello world." },
    ]);
    const text = "First sentence. Second sentence! Third?";
    const chunks = splitTextIntoChunks(text, 20);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(text.slice(chunk.start, chunk.start + chunk.text.length)).toBe(chunk.text);
      expect(chunk.text.length).toBeLessThanOrEqual(20);
    }
    expect(chunks.map((chunk) => chunk.text).join("")).toBe(text);
  });

  it("splits an overlong sentence without punctuation on whitespace", () => {
    const text = Array.from({ length: 60 }, (_, index) => `word${index}`).join(" ");
    const chunks = splitTextIntoChunks(text, 60);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.text.length).toBeLessThanOrEqual(60);
      expect(text.slice(chunk.start, chunk.start + chunk.text.length)).toBe(chunk.text);
    }
    expect(chunks.map((chunk) => chunk.text).join("")).toBe(text);
  });
});

describe("writing-assist Sapling host service", () => {
  it("returns not-configured without calling the network when no key is stored", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const result = await serviceWithFetch(fetchImpl, null).checkGrammar({ text: "Hello." });
    expect(result).toEqual({
      ok: false,
      error: { code: "not-configured", message: "No Sapling API key is configured" },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts American English edits and maps sentence-relative offsets to absolute spans", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({ edits: SAMPLE_EDITS }),
    );
    const text = "I say the corrector are great. This is teh test.";
    const result = await serviceWithFetch(fetchImpl).checkGrammar({ text });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(SAPLING_EDITS_URL);
    expect(init?.method).toBe("POST");
    const body = requestBody(init);
    expect(body).toMatchObject({
      key: "test-key",
      text,
      lang: "en",
      variety: "us-variety",
      auto_apply: false,
      include_error_categories: true,
    });
    expect(result).toEqual({
      ok: true,
      value: {
        ignoredSentenceCount: 0,
        edits: [
          {
            start: 10,
            end: 19,
            replacement: "correctors",
            errorType: "R:NOUN:NUM",
            generalErrorType: "Grammar",
            sentence: "I say the corrector are great.",
          },
          {
            start: 39,
            end: 42,
            replacement: "the",
            errorType: "M:DET:ART",
            generalErrorType: "Grammar",
            sentence: "This is teh test.",
          },
        ],
      },
    });
  });

  it("chunks long text and rebases each chunk's edits onto the original offsets", async () => {
    const sentence = "This is a perfectly ordinary sentence for chunk testing. ";
    const text = sentence.repeat(100); // ~5,700 chars -> at least two chunks
    const requestedTexts: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
      const body = requestBody(init);
      const chunkText = String(body.text ?? "");
      requestedTexts.push(chunkText);
      return jsonResponse({
        edits: [
          {
            sentence: chunkText.slice(0, 10),
            sentence_start: 0,
            start: 0,
            end: 4,
            replacement: "THIS",
            error_type: "R:PUNCT",
            general_error_type: "Grammar",
          },
        ],
      });
    });
    const result = await serviceWithFetch(fetchImpl).checkGrammar({ text });
    expect(result.ok).toBe(true);
    expect(requestedTexts.length).toBeGreaterThan(1);
    expect(requestedTexts.join("")).toBe(text);
    for (const chunkText of requestedTexts) {
      expect(chunkText.length).toBeLessThanOrEqual(3_500);
    }
    if (!result.ok) {
      return;
    }
    const chunkStarts = splitTextIntoChunks(text).map((chunk) => chunk.start);
    expect(result.value.edits.map((edit) => edit.start)).toEqual(chunkStarts);
    expect(result.value.edits.every((edit) => edit.end === edit.start + 4)).toBe(true);
  });

  it("counts ignored sentences and accepts responses without edits", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        edits: [],
        "ignored-sentences": [{ sentence: "long", reason: "SENTENCE_EXCEEDS_MAX_LENGTH" }],
      }),
    );
    const result = await serviceWithFetch(fetchImpl).checkGrammar({ text: "Long sentence." });
    expect(result).toEqual({ ok: true, value: { edits: [], ignoredSentenceCount: 1 } });
  });

  it("maps HTTP and parse failures to typed errors", async () => {
    const cases: Array<{ response: Response; code: string }> = [
      { response: new Response("", { status: 401 }), code: "unauthorized" },
      { response: new Response("", { status: 429 }), code: "rate-limited" },
      { response: new Response("", { status: 456 }), code: "rate-limited" },
      { response: new Response("", { status: 500 }), code: "failed" },
      { response: new Response("not json", { status: 200 }), code: "invalid-response" },
      { response: jsonResponse({ edits: "wrong" }), code: "invalid-response" },
    ];
    for (const item of cases) {
      const fetchImpl = vi.fn<typeof fetch>(async () => item.response.clone());
      const result = await serviceWithFetch(fetchImpl).checkGrammar({ text: "Hello." });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe(item.code);
      }
    }
  });

  it("maps network and timeout failures to typed errors without retrying", async () => {
    const networkFetch = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    const network = await serviceWithFetch(networkFetch).checkGrammar({ text: "Hello." });
    expect(networkFetch).toHaveBeenCalledTimes(1);
    expect(network.ok).toBe(false);
    if (!network.ok) {
      expect(network.error.code).toBe("network");
    }

    const timeoutFetch = vi.fn<typeof fetch>(async () => {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    });
    const timeout = await serviceWithFetch(timeoutFetch).checkGrammar({ text: "Hello." });
    expect(timeoutFetch).toHaveBeenCalledTimes(1);
    expect(timeout.ok).toBe(false);
    if (!timeout.ok) {
      expect(timeout.error.code).toBe("timeout");
    }
  });

  it("returns cancelled when the caller aborts an in-flight request", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => {
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
          },
          { once: true },
        );
      });
    });
    const controller = new AbortController();
    const pending = serviceWithFetch(fetchImpl).checkGrammar({
      text: "Hello world.",
      signal: controller.signal,
    });
    await vi.waitFor(() => {
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });
    controller.abort();
    const result = await pending;
    expect(result).toEqual({
      ok: false,
      error: { code: "cancelled", message: "Sapling request cancelled" },
    });
  });

  it("drops invalid edit spans and bounds oversized text", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        edits: [
          { sentence_start: 0, start: 5, end: 2, replacement: "x" },
          { sentence_start: 0, start: 0, end: 999, replacement: "x" },
        ],
      }),
    );
    const result = await serviceWithFetch(fetchImpl).checkGrammar({ text: "Hello." });
    expect(result).toEqual({ ok: true, value: { edits: [], ignoredSentenceCount: 0 } });

    const bigText = "a".repeat(SAPLING_MAX_TEXT_CHARS + 100);
    const bigFetch = vi.fn<typeof fetch>(async () => jsonResponse({ edits: [] }));
    await serviceWithFetch(bigFetch).checkGrammar({ text: bigText });
    const bodies = bigFetch.mock.calls.map((call) => requestBody(call[1]));
    const totalChars = bodies.reduce((sum, body) => sum + String(body.text ?? "").length, 0);
    expect(totalChars).toBe(SAPLING_MAX_TEXT_CHARS);
  });
});

describe("writing-assist Sapling service options", () => {
  it("reports failed when the credential store rejects", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const options: SaplingGrammarServiceOptions = {
      getApiKey: async () => {
        throw new Error("store unavailable");
      },
      fetchImpl,
    };
    const result = await createSaplingGrammarService(options).checkGrammar({ text: "Hello." });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("failed");
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
