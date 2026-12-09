import type { Repository as RepositoryModel } from '@prisma/client';
import type { Repository } from '@decodr/types';
import { RepositoryStatus } from '@decodr/types';
import { repositoryRepository } from '../repositories/repositoryRepository.js';
import { toRepositoryDto } from '../repositories/repositoryMapper.js';
import { AppError } from '../utils/AppError.js';
import { removeFile } from '../utils/files.js';
import { processFolder, type StagedFile } from './repositoryProcessor.js';

/** Most projects a single visitor may keep at once. */
const MAX_PROJECTS_PER_VISITOR = 10;

/** Creates the PENDING project row, or rejects when the visitor is at their limit. */
async function createProject(name: string, ownerToken: string): Promise<RepositoryModel> {
  const repo = await repositoryRepository.createUnderLimit(
    {
      name: cleanName(name),
      ownerToken,
      status: RepositoryStatus.Pending,
      storagePath: 'pending',
    },
    MAX_PROJECTS_PER_VISITOR,
  );
  if (!repo) {
    throw AppError.badRequest(
      `You can keep up to ${MAX_PROJECTS_PER_VISITOR} projects at once. ` +
        'Delete one to upload another.',
    );
  }
  return repo;
}

/** Deletes temp files of an upload that will never be processed. */
async function discard(paths: string[]): Promise<void> {
  await Promise.all(paths.map((p) => removeFile(p).catch(() => undefined)));
}

/** Cleans a raw folder name into a display name. */
function cleanName(raw: string): string {
  const cleaned = raw.trim().replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 120) : 'Untitled repository';
}

export const uploadService = {
  /** Persists a repository from a set of already-filtered source files (direct folder upload) and kicks off processing in the background. */
  async uploadFolderAndProcess(params: {
    name: string;
    files: StagedFile[];
    ownerToken: string;
  }): Promise<Repository> {
    if (params.files.length === 0) {
      throw AppError.badRequest('No source files were found in that folder.');
    }

    let repo: RepositoryModel;
    try {
      repo = await createProject(params.name, params.ownerToken);
    } catch (err) {
      await discard(params.files.map((f) => f.tempPath));
      throw err;
    }

    void processFolder(repo.id, params.files);

    return toRepositoryDto(repo);
  },
};
