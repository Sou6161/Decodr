import type { FileContentResponse } from '@decodr/types';
import { fileRepository } from '../repositories/fileRepository.js';
import { AppError } from '../utils/AppError.js';
import { STORED_CONTENT_LIMIT } from './repositoryProcessor.js';

/** Serves stored source to the reader. */

export const fileService = {
  /** Every path in the repository, for mention autocomplete and the file list. */
  async listPaths(repositoryId: string): Promise<{ path: string; lineCount: number }[]> {
    return fileRepository.listPaths(repositoryId);
  },

  async getContent(repositoryId: string, path: string): Promise<FileContentResponse> {
    const trimmed = path.trim();
    if (!trimmed) throw AppError.badRequest('A file path is required.');

    const file = await fileRepository.findByPath(repositoryId, trimmed);
    if (!file) throw AppError.notFound('File not found in this project', 'FILE_NOT_FOUND');
    if (file.content === null) {
      throw AppError.notFound(
        'This file was scanned before source was stored. Re-upload the project to read it.',
        'FILE_CONTENT_UNAVAILABLE',
      );
    }

    return {
      path: file.path,
      content: file.content,
      lineCount: file.lineCount,
      truncated: file.content.length >= STORED_CONTENT_LIMIT,
    };
  },
};
