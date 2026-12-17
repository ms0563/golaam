// Golaam replacement for the reference's src/lib/token-estimate.ts. Deviations: ../UPSTREAM.md.
//
// The reference counts with tiktoken's o200k_base encoder. That package is a multi-megabyte
// WebAssembly dependency, so Golaam estimates instead — and estimates HIGH on purpose. The limits
// these counts are checked against are measured ChatGPT browser ceilings: over-counting fails a
// turn early with an explicit message, while under-counting lets ChatGPT reject it after send,
// which is the failure the checks exist to prevent.
//
// ASCII at 3 characters per token over-counts English prose (~4) and roughly matches dense JSON.
// Everything else — Bangla, CJK, emoji — is counted at 1.5 characters per token, because those
// scripts tokenize far more densely than Latin text and must not slip under a ceiling.

export function estimateTokens(text: string, modelId?: string): number {
  void modelId;
  if (!text) return 0;
  let ascii = 0;
  let other = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) < 0x80) ascii += 1;
    else other += 1;
  }
  return Math.ceil(ascii / 3 + other / 1.5);
}
