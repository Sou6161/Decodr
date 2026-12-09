import { randomBytes } from 'node:crypto';
import type { RequestHandler } from 'express';
import { env, isProd } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { repositoryRepository } from '../repositories/repositoryRepository.js';

const COOKIE = 'decodr_sid';
const TOKEN_RE = /^[a-f0-9]{64}$/;
const MAX_AGE_MS = 1000 * 60 * 60 * 24 * 90; // 90 days

/** Lax whenever the cookie can be first-party: always in local dev, and in production once COOKIE_DOMAIN puts web and API on the same site. */
const cookieSameSite: 'lax' | 'none' = !isProd || env.COOKIE_DOMAIN ? 'lax' : 'none';

/** Per-visitor isolation. */
export const attachOwner: RequestHandler = (req, res, next) => {
  const existing = req.cookies?.[COOKIE] as string | undefined;
  let token = existing && TOKEN_RE.test(existing) ? existing : undefined;

  if (!token) {
    token = randomBytes(32).toString('hex');
    res.cookie(COOKIE, token, {
      httpOnly: true,
      sameSite: cookieSameSite,
      secure: isProd,
      maxAge: MAX_AGE_MS,
      path: '/',
      ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
    });
  }

  req.ownerToken = token;
  next();
};

/** Guards a `/:id` route: the project must belong to the caller's session, otherwise 404 so ids can't be probed. */
export const requireOwnedRepository: RequestHandler = async (req, _res, next) => {
  const id = req.params.id;
  if (!id) {
    next(AppError.badRequest('Missing repository id'));
    return;
  }
  const repo = await repositoryRepository.findById(id);
  if (!repo || repo.ownerToken !== req.ownerToken) {
    next(AppError.notFound('Repository not found', 'REPOSITORY_NOT_FOUND'));
    return;
  }
  next();
};
