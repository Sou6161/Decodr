import { getAIProvider } from './providerFactory.js';
import { logger } from '../utils/logger.js';
import { finalLineInstruction, finalLines } from './finalAnswer.js';

/** A title is a label, not a sentence; this is a hard ceiling. */
const TITLE_MAX_CHARS = 48;
/** Room for the model to think before it answers. */
const TITLE_MAX_TOKENS = 400;

const TITLE_SYSTEM = `You name a chat thread. Given the user's opening message, reply with a title of 2 to 5 words and nothing else.

Rules:
- Name the SUBJECT, the way a person labels a browser tab: "Auth flow", "Dashboard data fetching", "useMemo vs useCallback".
- Never describe the message. "The user said hi", "User asks about routing", "A greeting" are all wrong — you are naming the topic, not reporting what happened.
- No quotes, no trailing period, no "How to", no "Explaining", no "Question about", no restating the whole message.
- Use the real component, file or concept name when the message names one.
- Sentence case, not Title Case.

Reply with the title only.` + finalLineInstruction('the title');

/** Titles that describe the message instead of naming its subject. */
const NARRATES = /^(the\s+)?(user|they|he|she|person|developer)\b|^(this|a|an)\s+(chat|thread|conversation|greeting|question|message|request)\b|^(asking|asks|greeting|question)\b/i;

/** Whether a generated title is worth using instead of the fallback. */
export function isUsableTitle(title: string): boolean {
  if (title.trim().split(/\s+/).filter(Boolean).length < 2) return false;
  return !NARRATES.test(title.trim());
}

/** Strips the wrapping a model adds even when told not to. */
function clean(raw: string): string {
  const line = raw.trim().split('\n')[0] ?? '';
  return line
    .replace(/^["'`*#\s]+|["'`*.\s]+$/g, '')
    .replace(/^(title|chat|thread)\s*:\s*/i, '')
    .slice(0, TITLE_MAX_CHARS)
    .trim();
}

/** The title to use when the model cannot be reached: the old behaviour, kept as the fallback so a thread always has a usable name. */
export function fallbackTitle(question: string): string {
  const firstLine = question.trim().split('\n')[0]!.trim();
  return firstLine.length > 70 ? `${firstLine.slice(0, 70)}…` : firstLine;
}

/** Generates a short title for a thread, or `null` if it could not. */
export async function generateTitle(question: string): Promise<string | null> {
  const provider = getAIProvider();
  if (!provider.isConfigured()) return null;

  try {
    const result = await provider.complete({
      messages: [
        { role: 'system', content: TITLE_SYSTEM },
        { role: 'user', content: question.trim().slice(0, 1000) },
      ],
      temperature: 0.3,
      maxTokens: TITLE_MAX_TOKENS,
    });

    const marked = finalLines(result.text).at(-1);
    const title = clean(marked ?? result.text);
    return isUsableTitle(title) ? title : null;
  } catch (err) {
    logger.warn(`Chat title skipped: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}
