/** The end of a text, never with a part of a word in front. */
export function takeLastWords(text: string, maxLength: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) return trimmed;
  const start = trimmed.length - maxLength;
  const tail = trimmed.slice(start);
  const isWordStart = /\s/.test(trimmed.charAt(start - 1));
  const wordEnd = tail.search(/\s/);
  // Some languages write without spaces, so there is no better place to cut.
  if (isWordStart || wordEnd === -1) return tail.trimStart();
  return tail.slice(wordEnd).trimStart();
}
