import type { Message as MessageModel } from '@prisma/client';
import type {
  Conversation,
  ConversationWithMessages,
  Message,
  MessageRole,
} from '@decodr/types';
import type {
  ConversationWithCount,
  ConversationWithMessages as ConversationWithMessagesModel,
} from './conversationRepository.js';

export function toMessageDto(model: MessageModel): Message {
  return {
    id: model.id,
    role: model.role as MessageRole,
    content: model.content,
    contextPaths: model.contextPaths,
    openedPaths: model.openedPaths,
    followUps: model.followUps,
    truncated: model.truncated,
    feedback: model.feedback === 1 || model.feedback === -1 ? model.feedback : null,
    createdAt: model.createdAt.toISOString(),
  };
}

export function toConversationDto(model: ConversationWithCount): Conversation {
  return {
    id: model.id,
    repositoryId: model.repositoryId,
    title: model.title,
    messageCount: model._count.messages,
    shareToken: model.shareToken,
    createdAt: model.createdAt.toISOString(),
    updatedAt: model.updatedAt.toISOString(),
  };
}

export function toConversationWithMessagesDto(
  model: ConversationWithMessagesModel,
): ConversationWithMessages {
  return {
    id: model.id,
    repositoryId: model.repositoryId,
    title: model.title,
    messageCount: model.messages.length,
    shareToken: model.shareToken,
    createdAt: model.createdAt.toISOString(),
    updatedAt: model.updatedAt.toISOString(),
    messages: model.messages.map(toMessageDto),
  };
}
