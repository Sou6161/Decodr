import { Router } from 'express';
import { healthController } from '../controllers/healthController.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { repositoryRouter } from './repository.routes.js';
import { conversationController } from '../controllers/conversationController.js';

/** Root API router mounted at /api. */
export const apiRouter: Router = Router();

apiRouter.get('/ping', (_req, res) => {
  res.json({ status: 'ok' });
});

apiRouter.get('/health', asyncHandler(healthController));
apiRouter.use('/repositories', repositoryRouter);

apiRouter.get('/shared/:token', asyncHandler(conversationController.shared));
