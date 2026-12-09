import { Router } from 'express';
import { repositoryController } from '../controllers/repositoryController.js';
import { conversationController } from '../controllers/conversationController.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { uploadFolder } from '../middleware/upload.js';
import { requireOwnedRepository } from '../middleware/owner.js';
import { askLimiter, uploadLimiter } from '../middleware/rateLimit.js';

/** /api/repositories — every `/:id` route is gated to the caller's session. */
export const repositoryRouter: Router = Router();

repositoryRouter.get('/', asyncHandler(repositoryController.list));
repositoryRouter.post('/folder', uploadLimiter, uploadFolder, asyncHandler(repositoryController.uploadFolder));

const owned = asyncHandler(requireOwnedRepository);

repositoryRouter.get('/:id', owned, asyncHandler(repositoryController.detail));
repositoryRouter.delete('/:id', owned, asyncHandler(repositoryController.remove));
repositoryRouter.get('/:id/progress', owned, asyncHandler(repositoryController.progress));
repositoryRouter.get('/:id/components', owned, asyncHandler(repositoryController.entities));
repositoryRouter.get('/:id/files', owned, asyncHandler(repositoryController.files));
repositoryRouter.get('/:id/file', owned, asyncHandler(repositoryController.fileContent));
repositoryRouter.get('/:id/graph', owned, asyncHandler(repositoryController.graph));
repositoryRouter.get('/:id/dashboard', owned, asyncHandler(repositoryController.dashboard));

repositoryRouter.get('/:id/conversations', owned, asyncHandler(conversationController.list));
repositoryRouter.post('/:id/conversations/ask', owned, askLimiter, asyncHandler(conversationController.ask));
repositoryRouter.post(
  '/:id/conversations/ask/stream',
  owned,
  askLimiter,
  asyncHandler(conversationController.askStream),
);
repositoryRouter.get('/:id/conversations/:cid', owned, asyncHandler(conversationController.detail));
repositoryRouter.patch('/:id/conversations/:cid', owned, asyncHandler(conversationController.rename));
repositoryRouter.delete('/:id/conversations/:cid', owned, asyncHandler(conversationController.remove));
repositoryRouter.patch(
  '/:id/conversations/:cid/messages/:mid/feedback',
  owned,
  asyncHandler(conversationController.rate),
);
repositoryRouter.delete(
  '/:id/conversations/:cid/messages/:mid',
  owned,
  asyncHandler(conversationController.rewind),
);
repositoryRouter.post('/:id/conversations/:cid/share', owned, asyncHandler(conversationController.share));
repositoryRouter.delete(
  '/:id/conversations/:cid/share',
  owned,
  asyncHandler(conversationController.unshare),
);
