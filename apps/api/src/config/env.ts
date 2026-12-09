import { config as loadDotenv } from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { AIProviderName } from '@decodr/types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, '../../../../.env');
loadDotenv({ path: rootEnvPath });

const EnvSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  PORT: z.coerce.number().int().positive().optional(),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  /** Optional cookie domain, e.g. ".imsrb.in", for when the API is served from the web app's own site (api.imsrb.in). */
  COOKIE_DOMAIN: z.string().optional(),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  STORAGE_DIR: z.string().default('./storage'),

  AI_PROVIDER: z
    .nativeEnum(AIProviderName)
    .default(AIProviderName.OpenAI),
  AI_MODEL: z.string().default('gpt-4o-mini'),
  /** Models to try, in order, when the primary one fails for a reason another model could survive — overload, rate limits, exhausted credits. */
  AI_FALLBACK_MODELS: z.string().optional().default(''),
  OPENAI_API_KEY: z.string().optional().default(''),
  /** Optional override for OpenAI-compatible gateways (e.g. OpenRouter). */
  OPENAI_BASE_URL: z.string().optional().default(''),
  /** Attribution title sent to gateways like OpenRouter (X-Title header). */
  AI_SITE_NAME: z.string().default('Decodr'),
  /** Enable reasoning on OpenRouter (`reasoning: { enabled: true }`). */
  AI_REASONING: z
    .string()
    .default('false')
    .transform((v) => v.toLowerCase() === 'true'),
});

type Env = z.infer<typeof EnvSchema>;

function loadEnv(): Env {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

/** Validated, strongly-typed environment. Import this — never read process.env directly. */
export const env = loadEnv();

/** The port to bind to — the platform's PORT wins over API_PORT. */
export const port = env.PORT ?? env.API_PORT;

/** Resolved absolute path to the storage directory. */
export const storageRoot = path.isAbsolute(env.STORAGE_DIR)
  ? env.STORAGE_DIR
  : path.resolve(__dirname, '../../', env.STORAGE_DIR);

export const isProd = env.NODE_ENV === 'production';

/** The model of last resort on OpenRouter: its own router over whichever free models are live at that moment. */
export const LAST_RESORT_MODEL = 'openrouter/free';

/** The primary model, its configured fallbacks, then the last resort. */
export function buildModelChain(primary: string, fallbacksCsv: string, baseURL: string): string[] {
  return [
    primary,
    ...fallbacksCsv.split(',').map((m) => m.trim()).filter(Boolean),
    ...(/openrouter\.ai/i.test(baseURL) ? [LAST_RESORT_MODEL] : []),
  ].filter((m, i, all) => m && all.indexOf(m) === i);
}

export const modelChain: string[] = buildModelChain(
  env.AI_MODEL,
  env.AI_FALLBACK_MODELS,
  env.OPENAI_BASE_URL,
);

/** Every origin allowed by CORS. */
export const allowedOrigins = env.WEB_ORIGIN.split(',')
  .map((o) => o.trim())
  .filter(Boolean);

/** The canonical public origin. */
export const primaryOrigin = allowedOrigins[0] ?? 'http://localhost:5173';
