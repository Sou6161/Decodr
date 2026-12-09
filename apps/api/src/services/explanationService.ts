import type { ExplainResponse } from '@decodr/types';
import { getAIProvider } from '../ai/providerFactory.js';
import {
  buildExplanationContext,
  CONTEXT_LIMITS,
  MAP_ONLY_LIMITS,
} from '../ai/contextBuilder.js';
import {
  buildChatMessages,
  buildGeneralMessages,
  buildMessages,
  type HistoryTurn,
  type RepositoryFacts,
} from '../ai/promptBuilder.js';
import { classifyQuestion, type QuestionIntent } from '../ai/intent.js';
import { extractMentions, mightReferenceFiles, type Mentions } from '../ai/mentions.js';
import { READ_FILES_TOOL, runReadFiles } from '../ai/fileReader.js';
import {
  FIND_USAGES_TOOL,
  GET_COMPONENT_TOOL,
  SEARCH_CODE_TOOL,
  runFindUsages,
  runGetComponent,
  runSearchCode,
} from '../ai/codeTools.js';
import type { ChatMessage } from '../ai/types.js';
import { logger } from '../utils/logger.js';
import { repositoryRepository } from '../repositories/repositoryRepository.js';
import { componentRepository } from '../repositories/componentRepository.js';
import { fileRepository } from '../repositories/fileRepository.js';
import { AppError } from '../utils/AppError.js';

/** Answers a message about a repository. */
export async function explainRepository(
  repositoryId: string,
  question: string,
  opts: {
    history?: HistoryTurn[];
    summary?: string | null;
    /** When present the answer is streamed through these callbacks as it is produced. */
    stream?: ExplainStreamHandlers;
    /** Cancels the in-flight model call when the reader stops the answer. */
    signal?: AbortSignal;
    /** Titles of the reader's other threads on this project, for continuity. */
    relatedThreads?: string[];
  } = {},
): Promise<ExplainResponse> {
  const trimmed = question.trim();
  if (trimmed.length < 3) {
    throw AppError.badRequest('Ask a question with at least a few characters.');
  }

  const provider = getAIProvider();
  if (!provider.isConfigured()) {
    throw new AppError(
      503,
      'AI_NOT_CONFIGURED',
      'AI explanations are not configured. Set the provider API key to enable them.',
    );
  }

  const limits = CONTEXT_LIMITS;

  const history = opts.history ?? [];

  const mentions: Mentions = mightReferenceFiles(trimmed)
    ? extractMentions(trimmed, (await fileRepository.listPaths(repositoryId)).map((f) => f.path))
    : { paths: [], isError: false };

  const intent =
    mentions.paths.length > 0 || mentions.isError ? 'code' : classifyQuestion(trimmed);
  opts.stream?.onStart(intent);

  if (intent === 'smalltalk') {
    const facts = await loadRepositoryFacts(repositoryId);
    const req = {
      messages: buildChatMessages(facts, trimmed, history),
      temperature: 0.6,
      maxTokens: 400,
      ...(opts.signal ? { signal: opts.signal } : {}),
    };
    const result = opts.stream
      ? await provider.stream(req, {
          onDelta: opts.stream.onDelta,
          onRestart: opts.stream.onReset,
        })
      : await provider.complete(req);
    const reply = result.text.trim();
    if (reply.length === 0) {
      throw new AppError(
        502,
        'AI_EMPTY_RESPONSE',
        'The model did not produce a reply. Try again.',
      );
    }
    return {
      answer: reply,
      provider: provider.name,
      model: result.model,
      contextPaths: [],
      openedPaths: [],
      truncated: false,
    };
  }

  if (intent === 'general') {
    return answerFromKnowledge(repositoryId, provider, trimmed, history, opts);
  }

  const retrievalQuery = [
    ...history
      .filter((t) => t.role === 'user')
      .slice(-2)
      .map((t) => t.content),
    trimmed,
  ].join(' ');

  const context = await buildExplanationContext(
    repositoryId,
    retrievalQuery,
    limits,
    mentions.paths,
  );
  if (context.files.length === 0) {
    logger.info('Explain: retrieval matched nothing; answering from knowledge');
    return answerFromKnowledge(repositoryId, provider, trimmed, history, opts, context.repoMap);
  }

  opts.stream?.onContext(context.files.map((f) => f.path));

  const messages: ChatMessage[] = buildMessages(context, trimmed, {
    history,
    summary: opts.summary ?? null,
    mentionedPaths: mentions.paths,
    isError: mentions.isError,
    relatedThreads: opts.relatedThreads ?? [],
  });

  const seen = new Set(context.files.map((f) => f.path));
  const opened: string[] = [];
  let readBudget = READ_BUDGET_CHARS;

  return runAnswerLoop({
    repositoryId,
    provider,
    messages,
    seen,
    opened,
    readBudget,
    ...(opts.stream ? { stream: opts.stream } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
}

/** Removes tool calls a model wrote as prose. */
export function stripTextToolCalls(text: string): string {
  return text
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, '')
    .replace(/<function=[\s\S]*?<\/function>/gi, '')
    .replace(/<\|?(?:tool_call|function_call)\|?>[\s\S]*?<\|?\/(?:tool_call|function_call)\|?>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Callbacks a caller supplies to receive the answer incrementally. */
export interface ExplainStreamHandlers {
  /** The thread this answer is being written into, as soon as it exists. */
  onConversation?: (conversationId: string) => void;
  /** Fired once the kind of message is known, before any work that takes time. */
  onStart: (intent: QuestionIntent) => void;
  /** Fired once retrieval has chosen files — within milliseconds of the ask. */
  onContext: (paths: string[]) => void;
  onDelta: (text: string) => void;
  /** Fired when the model opens files mid-answer, so the UI can say so. */
  onFiles: (paths: string[]) => void;
  /** Discard everything streamed so far. */
  onReset: () => void;
}

/** Everything the model may call while answering. */
const TOOLS = [READ_FILES_TOOL, SEARCH_CODE_TOOL, FIND_USAGES_TOOL, GET_COMPONENT_TOOL];

/** Dispatches one tool call. */
async function runTool(
  repositoryId: string,
  name: string,
  args: string,
  seen: Set<string>,
  budget: number,
): Promise<{ text: string; paths: string[] }> {
  switch (name) {
    case READ_FILES_TOOL.name:
      return runReadFiles(repositoryId, args, seen, budget);
    case SEARCH_CODE_TOOL.name:
      return { text: await runSearchCode(repositoryId, args), paths: [] };
    case FIND_USAGES_TOOL.name:
      return { text: await runFindUsages(repositoryId, args), paths: [] };
    case GET_COMPONENT_TOOL.name:
      return { text: await runGetComponent(repositoryId, args), paths: [] };
    default:
      return { text: `Unknown tool: ${name}`, paths: [] };
  }
}

/** Room for the longest answer a question can reasonably need. */
const ANSWER_TOKENS = 4000;

/** Headroom for files the model opens itself, on top of what retrieval sent. */
const READ_BUDGET_CHARS = 90_000;

/** How many times an answer may be resumed after hitting the token limit. */
const MAX_CONTINUATIONS = 2;

/** How many times the model may stop to read more files before it has to answer. */
const MAX_TOOL_ROUNDS = 3;


/** The small set of project facts a conversational reply is grounded in. */
async function loadRepositoryFacts(repositoryId: string): Promise<RepositoryFacts> {
  const [repo, components] = await Promise.all([
    repositoryRepository.findById(repositoryId),
    componentRepository.listByRepository(repositoryId),
  ]);
  if (!repo) throw AppError.notFound('Repository not found', 'REPOSITORY_NOT_FOUND');

  const topComponents = [...components]
    .sort((a, b) => b.importedByCount - a.importedByCount)
    .slice(0, 5)
    .map((c) => c.name);

  const areas = [
    ...new Set(
      components
        .map((c) => c.file.path.split('/').slice(0, 2).join('/'))
        .filter((a) => a.includes('/')),
    ),
  ].slice(0, 6);

  return {
    name: repo.name,
    fileCount: repo.fileCount,
    componentCount: repo.componentCount,
    hookCount: repo.hookCount,
    routeCount: repo.routeCount,
    topComponents,
    areas,
  };
}

/** Answers from the model's own knowledge, with the project map and code tools on hand in case it needs the code. */
async function answerFromKnowledge(
  repositoryId: string,
  provider: Provider,
  question: string,
  history: HistoryTurn[],
  opts: { summary?: string | null; stream?: ExplainStreamHandlers; signal?: AbortSignal },
  repoMap?: string,
): Promise<ExplainResponse> {
  const [facts, map] = await Promise.all([
    loadRepositoryFacts(repositoryId),
    repoMap !== undefined
      ? Promise.resolve(repoMap)
      : buildExplanationContext(repositoryId, question, MAP_ONLY_LIMITS).then((c) => c.repoMap),
  ]);

  opts.stream?.onContext([]);

  const messages = buildGeneralMessages(facts, map, question, {
    history,
    summary: opts.summary ?? null,
  });

  return runAnswerLoop({
    repositoryId,
    provider,
    messages,
    seen: new Set<string>(),
    opened: [],
    readBudget: READ_BUDGET_CHARS,
    ...(opts.stream ? { stream: opts.stream } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
}

/** The configured provider, whichever one the factory hands back. */
type Provider = ReturnType<typeof getAIProvider>;

/** Runs a prepared conversation to a finished answer. */
async function runAnswerLoop(args: {
  repositoryId: string;
  provider: Provider;
  messages: ChatMessage[];
  /** Files already in the prompt, so the model is never handed the same source twice. */
  seen: Set<string>;
  /** Files the model opened itself, reported to the reader. */
  opened: string[];
  readBudget: number;
  stream?: ExplainStreamHandlers;
  signal?: AbortSignal;
}): Promise<ExplainResponse> {
  const { repositoryId, provider, messages, seen, opened } = args;
  let readBudget = args.readBudget;
  const opts = { stream: args.stream, signal: args.signal };

  const run = (req: Parameters<Provider['complete']>[0]) => {
    const withSignal = opts.signal ? { ...req, signal: opts.signal } : req;
    return opts.stream
      ? provider.stream(withSignal, {
          onDelta: opts.stream.onDelta,
          onRestart: opts.stream.onReset,
        })
      : provider.complete(withSignal);
  };

  let result = await run({
    messages,
    temperature: 0.4,
    maxTokens: ANSWER_TOKENS,
    tools: TOOLS,
  });

  for (let round = 0; round < MAX_TOOL_ROUNDS && result.toolCalls?.length; round += 1) {
    messages.push({
      role: 'assistant',
      content: result.text ?? '',
      toolCalls: result.toolCalls,
    });

    const share = Math.floor(readBudget / result.toolCalls.length);
    const reads = await Promise.all(
      result.toolCalls.map((call) => runTool(repositoryId, call.name, call.args, seen, share)),
    );

    const roundPaths: string[] = [];
    result.toolCalls.forEach((call, i) => {
      const read = reads[i]!;
      opened.push(...read.paths);
      roundPaths.push(...read.paths);
      readBudget -= read.text.length;
      messages.push({ role: 'tool', content: read.text, toolCallId: call.id });
    });

    logger.info(
      `Explain: tool round ${round + 1}, ${seen.size} file(s) in context, ` +
        `${Math.max(readBudget, 0)} chars of read budget left`,
    );

    if (roundPaths.length > 0) opts.stream?.onFiles(roundPaths);
    opts.stream?.onReset();

    const canReadMore = round < MAX_TOOL_ROUNDS - 1 && readBudget > 0;
    if (!canReadMore) {
      messages.push({
        role: 'system',
        content:
          'No further file reads are available. Answer the question now using the files you ' +
          'already have. If something is missing, say which file you would need and why — ' +
          'do not write out a tool call.',
      });
    }

    result = await run({
      messages,
      temperature: 0.4,
      maxTokens: ANSWER_TOKENS,
      ...(canReadMore ? { tools: TOOLS } : {}),
    });
  }

  let full = result.text;
  for (let i = 0; i < MAX_CONTINUATIONS && result.finishReason === 'length'; i += 1) {
    messages.push({ role: 'assistant', content: result.text });
    messages.push({
      role: 'user',
      content:
        'That was cut off mid-sentence. Continue from exactly where you stopped. ' +
        'Do not repeat anything, do not re-introduce the topic, do not start a new ' +
        'heading unless the previous one genuinely ended — just carry straight on.',
    });
    logger.info(`Answer hit the token limit; continuing (${i + 1}/${MAX_CONTINUATIONS})`);
    result = await run({
      messages,
      temperature: 0.4,
      maxTokens: ANSWER_TOKENS,
    });
    full += result.text;
  }

  const truncated = result.finishReason === 'length';

  const answer = stripTextToolCalls(full).trim();
  if (answer.length === 0) {
    throw new AppError(
      502,
      'AI_EMPTY_RESPONSE',
      'The model did not produce an answer. Try rephrasing the question.',
    );
  }

  return {
    answer,
    provider: provider.name,
    model: result.model,
    contextPaths: [...seen],
    openedPaths: opened,
    truncated,
  };
}
