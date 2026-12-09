import path from 'node:path';
import { mkdir, rename, copyFile } from 'node:fs/promises';
import { RepositoryStatus } from '@decodr/types';
import { storageRoot } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { AppError } from '../utils/AppError.js';
import { removeDir, removeFile } from '../utils/files.js';
import { storableText } from '../utils/storableText.js';
import { scanRepository } from '../scanner/fileScanner.js';
import { repositoryRepository } from '../repositories/repositoryRepository.js';
import { fileRepository } from '../repositories/fileRepository.js';
import { analyzeAndPersist } from './analysisService.js';

/** How much of each file to persist. */
export const STORED_CONTENT_LIMIT = 64_000;

/** A file staged on disk (temp path) with the repo-relative path it should live at. */
export interface StagedFile {
  tempPath: string;
  relativePath: string;
}

/** Scans a prepared project directory, parses it, and saves the results. */
async function runAnalysis(repositoryId: string, projectDir: string): Promise<void> {
  await repositoryRepository.update(repositoryId, { status: RepositoryStatus.Scanning });
  const scan = await scanRepository(projectDir);

  if (scan.files.length === 0) {
    throw AppError.unprocessable(
      'No React/TypeScript source files were found. Upload a React or TypeScript project.',
    );
  }

  await fileRepository.deleteByRepository(repositoryId);
  await fileRepository.createMany(
    scan.files.map((f) => ({
      repositoryId,
      path: f.relativePath,
      sizeBytes: f.sizeBytes,
      lineCount: f.lineCount,
      content: storableText(f.content.slice(0, STORED_CONTENT_LIMIT)),
    })),
  );

  await repositoryRepository.update(repositoryId, {
    status: RepositoryStatus.Analyzing,
    storagePath: scan.projectRoot,
    fileCount: scan.files.length,
    totalLines: scan.totalLines,
  });

  const persistedFiles = await fileRepository.listByRepository(repositoryId);
  const counts = await analyzeAndPersist(
    repositoryId,
    scan.projectRoot,
    persistedFiles.map((f) => ({ id: f.id, path: f.path })),
    new Map(scan.files.map((f) => [f.relativePath, f.content])),
  );

  await repositoryRepository.update(repositoryId, {
    status: RepositoryStatus.Ready,
    error: null,
    componentCount: counts.componentCount,
    hookCount: counts.hookCount,
    routeCount: counts.routeCount,
  });

  logger.info(
    `Repository ${repositoryId} analyzed: ${scan.files.length} files, ` +
      `${counts.componentCount} components, ${counts.hookCount} hooks, ` +
      `${counts.routeCount} routes, ${counts.edgeCount} edges`,
  );
}

/** What the project page shows when analysis fails. */
function failureMessage(err: unknown): string {
  if (err instanceof AppError) return err.message;
  const code = (err as NodeJS.ErrnoException | undefined)?.code ?? '';
  if (code === 'ENOSPC') {
    return 'The server ran out of room while saving this project. Try a smaller upload.';
  }
  return 'Something went wrong while analyzing this project. Try uploading it again.';
}

async function markFailed(repositoryId: string, err: unknown): Promise<void> {
  const raw = err instanceof Error ? err.message : 'Unknown processing error';
  logger.error(`Repository ${repositoryId} failed: ${raw}`);
  await repositoryRepository
    .update(repositoryId, { status: RepositoryStatus.Failed, error: failureMessage(err) })
    .catch((updateErr) => logger.error('Failed to record FAILED status', updateErr));
}

/** Places each uploaded source file at its project path (traversal-guarded), then runs analysis. */
export async function processFolder(
  repositoryId: string,
  files: StagedFile[],
): Promise<void> {
  const projectDir = path.join(storageRoot, repositoryId);
  try {
    await repositoryRepository.update(repositoryId, { status: RepositoryStatus.Extracting });

    for (const file of files) {
      const target = path.resolve(projectDir, file.relativePath);
      if (target !== projectDir && !target.startsWith(projectDir + path.sep)) {
        throw AppError.unprocessable(`Unsafe file path: ${file.relativePath}`);
      }
      await mkdir(path.dirname(target), { recursive: true });
      await rename(file.tempPath, target).catch(async () => {
        await copyFile(file.tempPath, target);
        await removeFile(file.tempPath).catch(() => undefined);
      });
    }

    await runAnalysis(repositoryId, projectDir);
  } catch (err) {
    await markFailed(repositoryId, err);
    await Promise.all(files.map((f) => removeFile(f.tempPath).catch(() => undefined)));
    await removeDir(projectDir).catch(() => undefined);
  }
}
