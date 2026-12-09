import path from 'node:path';
import ts from 'typescript';

/** Extensions tried when resolving an extensionless import specifier. */
const RESOLVE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs'];

/** What a written `.js`-family extension can stand for in a TypeScript project. */
const COMPILED_TO_SOURCE: Record<string, string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};

/** One `paths` entry from a tsconfig/jsconfig, e.g. `"@/*": ["src/*"]`. */
export interface AliasPattern {
  pattern: string;
  targets: string[];
}

/** The resolution settings of one tsconfig/jsconfig in the project. */
export interface AliasConfig {
  /** Repo-relative directory holding the config ('' for the root). */
  configDir: string;
  /** Repo-relative baseUrl directory, or null when the config sets none. */
  baseUrl: string | null;
  /** Directory `paths` targets are resolved from: baseUrl, else the declaring config's dir. */
  pathsRoot: string;
  paths: AliasPattern[];
}

/** True for a repo-local relative specifier (`./x`, `../x`). */
export function isRelativeSpecifier(specifier: string): boolean {
  return specifier.startsWith('.');
}

/** Finds the real file for a target: exact path, inferred extension, `.js` for `.ts`, or a folder's `index.*`. */
function tryFile(target: string, knownFiles: ReadonlySet<string>): string | null {
  const normalized = path.posix.normalize(target).replace(/^\.\//, '');
  if (knownFiles.has(normalized)) return normalized;

  const ext = path.posix.extname(normalized);
  for (const sourceExt of COMPILED_TO_SOURCE[ext] ?? []) {
    const candidate = `${normalized.slice(0, -ext.length)}${sourceExt}`;
    if (knownFiles.has(candidate)) return candidate;
  }

  for (const e of RESOLVE_EXTENSIONS) {
    const candidate = `${normalized}${e}`;
    if (knownFiles.has(candidate)) return candidate;
  }
  for (const e of RESOLVE_EXTENSIONS) {
    const candidate = path.posix.join(normalized, `index${e}`);
    if (knownFiles.has(candidate)) return candidate;
  }
  return null;
}

/** True when `dir` is `fromPath`'s directory or one of its ancestors. */
function contains(dir: string, fromPath: string): boolean {
  return dir === '' || fromPath === dir || fromPath.startsWith(`${dir}/`);
}

/** Matches a `paths` pattern (at most one `*`), returning what the `*` captured. */
function matchPattern(pattern: string, specifier: string): string | null {
  const star = pattern.indexOf('*');
  if (star === -1) return pattern === specifier ? '' : null;
  const prefix = pattern.slice(0, star);
  const suffix = pattern.slice(star + 1);
  if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix)) return null;
  if (specifier.length < prefix.length + suffix.length) return null;
  return specifier.slice(prefix.length, specifier.length - suffix.length);
}

/** Resolves a non-relative specifier through the nearest config's `paths` and `baseUrl`. */
function resolveAlias(
  fromPath: string,
  specifier: string,
  knownFiles: ReadonlySet<string>,
  aliases: readonly AliasConfig[],
): string | null {
  const applicable = aliases
    .filter((a) => contains(a.configDir, fromPath))
    .sort((a, b) => b.configDir.length - a.configDir.length);

  for (const config of applicable) {
    const root = config.pathsRoot;
    const prefixLength = (p: string) => (p.includes('*') ? p.indexOf('*') : Infinity);
    const patterns = [...config.paths].sort(
      (a, b) => prefixLength(b.pattern) - prefixLength(a.pattern),
    );
    for (const { pattern, targets } of patterns) {
      const captured = matchPattern(pattern, specifier);
      if (captured === null) continue;
      for (const target of targets) {
        const found = tryFile(path.posix.join(root, target.replace('*', captured)), knownFiles);
        if (found) return found;
      }
    }
    if (config.baseUrl !== null) {
      const found = tryFile(path.posix.join(config.baseUrl, specifier), knownFiles);
      if (found) return found;
    }
  }

  const conventional = /^[@~]\/(.+)$/.exec(specifier);
  if (conventional) {
    const segments = fromPath.split('/').slice(0, -1);
    for (let i = segments.length; i >= 0; i -= 1) {
      const base = segments.slice(0, i).join('/');
      const found = tryFile(path.posix.join(base, 'src', conventional[1]!), knownFiles);
      if (found) return found;
    }
  }
  return null;
}

/** Resolves an import specifier to a repo file the way TypeScript does, including tsconfig `paths` and `baseUrl`. */
export function resolveModule(
  fromPath: string,
  specifier: string,
  knownFiles: ReadonlySet<string>,
  aliases: readonly AliasConfig[] = [],
): string | null {
  if (isRelativeSpecifier(specifier)) {
    const baseDir = path.posix.dirname(fromPath);
    return tryFile(path.posix.join(baseDir, specifier), knownFiles);
  }
  return resolveAlias(fromPath, specifier, knownFiles, aliases);
}

/** tsconfig.json, tsconfig.app.json, jsconfig.json … anywhere in the project. */
export const CONFIG_FILE_RE = /(^|\/)(tsconfig(\.[\w-]+)?|jsconfig)\.json$/i;

interface RawCompilerOptions {
  baseUrl?: unknown;
  paths?: unknown;
}

/** Reads the alias settings out of every tsconfig/jsconfig in the project. */
export function readAliasConfigs(configs: Map<string, string>): AliasConfig[] {
  const raw = new Map<string, { options: RawCompilerOptions; extends: string[] }>();
  for (const [filePath, text] of configs) {
    const { config } = ts.parseConfigFileTextToJson(filePath, text);
    if (!config || typeof config !== 'object') continue;
    const ext = (config as { extends?: unknown }).extends;
    raw.set(filePath, {
      options: ((config as { compilerOptions?: RawCompilerOptions }).compilerOptions ?? {}),
      extends: (Array.isArray(ext) ? ext : ext ? [ext] : []).filter(
        (e): e is string => typeof e === 'string',
      ),
    });
  }

  /** Effective options for a config, inheriting through `extends` (cycle-safe). */
  const effective = (
    filePath: string,
    seen: Set<string>,
  ): { baseUrl?: { value: string; from: string }; paths?: { value: unknown; from: string } } => {
    const entry = raw.get(filePath);
    if (!entry || seen.has(filePath)) return {};
    seen.add(filePath);
    let out: ReturnType<typeof effective> = {};
    for (const parent of entry.extends) {
      if (!parent.startsWith('.')) continue; // a package base config is not in the upload
      const parentPath = path.posix.normalize(
        path.posix.join(path.posix.dirname(filePath), parent.endsWith('.json') ? parent : `${parent}.json`),
      );
      out = { ...out, ...effective(parentPath, seen) };
    }
    if (typeof entry.options.baseUrl === 'string') {
      out.baseUrl = { value: entry.options.baseUrl, from: filePath };
    }
    if (entry.options.paths && typeof entry.options.paths === 'object') {
      out.paths = { value: entry.options.paths, from: filePath };
    }
    return out;
  };

  const result: AliasConfig[] = [];
  for (const filePath of raw.keys()) {
    const opts = effective(filePath, new Set());
    if (!opts.baseUrl && !opts.paths) continue;

    const baseUrl = opts.baseUrl
      ? path.posix.normalize(path.posix.join(path.posix.dirname(opts.baseUrl.from), opts.baseUrl.value)).replace(/^\.$/, '')
      : null;
    const pathsDir = path.posix.dirname(opts.paths?.from ?? filePath).replace(/^\.$/, '');

    const paths: AliasPattern[] = [];
    for (const [pattern, targets] of Object.entries((opts.paths?.value ?? {}) as Record<string, unknown>)) {
      if (!Array.isArray(targets)) continue;
      paths.push({ pattern, targets: targets.filter((t): t is string => typeof t === 'string') });
    }

    result.push({
      configDir: path.posix.dirname(filePath).replace(/^\.$/, ''),
      baseUrl,
      pathsRoot: baseUrl ?? pathsDir,
      paths,
    });
  }
  return result;
}
