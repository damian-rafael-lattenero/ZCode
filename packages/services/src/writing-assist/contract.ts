import { ServiceChannels } from "@zcode/shared";
import { createServiceDescriptor } from "../descriptors.js";

/**
 * Credential-store key for the user's Sapling API key. Shared by the desktop
 * host service (reader) and the Settings row (writer).
 */
export const SAPLING_API_KEY_CREDENTIAL = "writing-assist:sapling-api-key";

export type SaplingGrammarErrorCode =
  | "not-configured"
  | "cancelled"
  | "timeout"
  | "rate-limited"
  | "unauthorized"
  | "invalid-response"
  | "network"
  | "failed";

/** One Sapling edit mapped to absolute offsets in the submitted text. */
export interface SaplingGrammarEdit {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
  readonly errorType: string;
  readonly generalErrorType: string;
  readonly sentence: string;
}

export interface SaplingGrammarCheckResult {
  readonly edits: readonly SaplingGrammarEdit[];
  /** Sentences Sapling refused to check (e.g. SENTENCE_EXCEEDS_MAX_LENGTH). */
  readonly ignoredSentenceCount: number;
}

export type SaplingGrammarCheckOutcome =
  | { readonly ok: true; readonly value: SaplingGrammarCheckResult }
  | {
      readonly ok: false;
      readonly error: { readonly code: SaplingGrammarErrorCode; readonly message: string };
    };

/**
 * Desktop-local host service for sentence-level grammar via the Sapling Edits
 * API (spec: docs/chat/composer-writing-assist.md). Reads the API key from the
 * host credential store and uses the host's proxy/CA-aware network stack.
 */
export interface IWritingAssistService {
  checkGrammar(params: {
    text: string;
    /** Optional client-generated id so cancellation can cross the RPC boundary. */
    requestId?: string;
  }): Promise<SaplingGrammarCheckOutcome>;
  /** Abort an in-flight check started with the same requestId (best effort). */
  cancelGrammarCheck(params: { requestId: string }): Promise<void>;
}

export const IWritingAssistService = createServiceDescriptor<IWritingAssistService>(
  ServiceChannels.WritingAssist,
);
