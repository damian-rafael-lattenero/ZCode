export interface SaplingChunk {
  readonly start: number;
  readonly text: string;
}

const SENTENCE_TERMINATORS = new Set([".", "!", "?", "…"]);
const DEFAULT_MAX_CHUNK_CHARS = 3_500;

interface Atom {
  readonly start: number;
  readonly end: number;
}

function splitOversizedAtom(
  text: string,
  start: number,
  end: number,
  maxChars: number,
): Atom[] {
  if (end - start <= maxChars) {
    return [{ start, end }];
  }
  const atoms: Atom[] = [];
  const maxPieces = Math.ceil((end - start) / maxChars) + 2;
  let cursor = start;
  for (let guard = 0; guard < maxPieces && cursor < end; guard += 1) {
    const hardEnd = Math.min(end, cursor + maxChars);
    if (hardEnd >= end) {
      atoms.push({ start: cursor, end });
      break;
    }
    let cut = hardEnd;
    const half = cursor + Math.floor(maxChars / 2);
    for (let probe = hardEnd; probe > half; probe -= 1) {
      if (/\s/u.test(text[probe] ?? "")) {
        cut = probe;
        break;
      }
    }
    if (cut <= cursor) {
      cut = hardEnd;
    }
    atoms.push({ start: cursor, end: cut });
    cursor = cut;
  }
  return atoms;
}

/**
 * Split text into Sapling-friendly chunks (default 3,500 chars; Sapling asks
 * for chunking above 4,000). Chunks never break inside a sentence unless the
 * sentence itself is longer than the limit, in which case whitespace is
 * preferred. Every chunk carries its absolute start offset so returned
 * sentence-relative edits map back to the original text.
 */
export function splitTextIntoChunks(
  text: string,
  maxChars: number = DEFAULT_MAX_CHUNK_CHARS,
): SaplingChunk[] {
  if (text.length === 0) {
    return [];
  }
  if (text.length <= maxChars) {
    return [{ start: 0, text }];
  }
  const atoms: Atom[] = [];
  let atomStart = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const isBoundary =
      char === "\n" ||
      (SENTENCE_TERMINATORS.has(char ?? "") &&
        (index + 1 >= text.length || /\s/u.test(text[index + 1] ?? "")));
    if (isBoundary) {
      atoms.push(...splitOversizedAtom(text, atomStart, index + 1, maxChars));
      atomStart = index + 1;
    }
  }
  if (atomStart < text.length) {
    atoms.push(...splitOversizedAtom(text, atomStart, text.length, maxChars));
  }

  const chunks: SaplingChunk[] = [];
  let chunkStart: number | null = null;
  let chunkEnd = 0;
  for (const atom of atoms) {
    if (chunkStart === null) {
      chunkStart = atom.start;
      chunkEnd = atom.end;
      continue;
    }
    if (atom.end - chunkStart <= maxChars) {
      chunkEnd = atom.end;
      continue;
    }
    const piece = text.slice(chunkStart, chunkEnd);
    if (piece.trim()) {
      chunks.push({ start: chunkStart, text: piece });
    }
    chunkStart = atom.start;
    chunkEnd = atom.end;
  }
  if (chunkStart !== null) {
    const piece = text.slice(chunkStart, chunkEnd);
    if (piece.trim()) {
      chunks.push({ start: chunkStart, text: piece });
    }
  }
  return chunks;
}
