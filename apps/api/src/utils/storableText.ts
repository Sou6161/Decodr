/** Replaces NUL characters with `�`, since Postgres text columns reject them and one would fail a project's analysis. */
export function storableText(text: string): string {
  return text.includes('\u0000') ? text.replace(/\u0000/g, '�') : text;
}
