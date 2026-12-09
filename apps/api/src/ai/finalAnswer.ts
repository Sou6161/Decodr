/** Appended to a utility prompt to request marked output. */
export function finalLineInstruction(what: string, opts: { many?: boolean } = {}): string {
  return opts.many
    ? `\n\nYou may think first if you need to. Then END your reply with ${what}, each on its own line starting with "FINAL: ". Lines without that prefix are ignored.`
    : `\n\nYou may think first if you need to. Then END your reply with ${what} on one line of the form:\nFINAL: <${what}>`;
}

const FINAL_LINE = /^\s*\**FINAL\**\s*:\**\s*(.*)$/gim;

/** Every `FINAL:` line's content, in order. Empty when the model used none. */
export function finalLines(text: string): string[] {
  return [...text.matchAll(FINAL_LINE)].map((m) => m[1]!.trim()).filter(Boolean);
}

/** Everything after the LAST `FINAL:` marker, for answers longer than a line. */
export function afterFinalMarker(text: string): string | null {
  const matches = [...text.matchAll(FINAL_LINE)];
  const last = matches.at(-1);
  if (!last || last.index === undefined) return null;
  return text.slice(last.index).replace(/^\s*\**FINAL\**\s*:\**\s*/i, '').trim() || null;
}
