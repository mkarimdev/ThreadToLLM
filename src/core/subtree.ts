/**
 * ThreadToLLM - Subtree Traversal
 * Pure domain helpers for slicing and depth-normalizing a CommentNode subtree (ADR-0002, ADR-0009).
 */

import { CommentNode, ThreadDocument, countComments } from './types';

function findCommentById(comments: CommentNode[], targetId: string): CommentNode | null {
  for (const comment of comments) {
    if (comment.id === targetId) {
      return comment;
    }
    if (comment.replies && comment.replies.length > 0) {
      const match = findCommentById(comment.replies, targetId);
      if (match) {
        return match;
      }
    }
  }
  return null;
}

function normalizeCommentDepths(node: CommentNode, depth: number = 0): CommentNode {
  return {
    ...node,
    depth,
    replies: (node.replies || []).map((reply) => normalizeCommentDepths(reply, depth + 1)),
  };
}

/**
 * Extracts a single comment and its recursive replies as a depth-normalized ThreadDocument
 * while retaining full Original Post context. Returns null if commentId is not found.
 */
export function extractCommentSubtree(
  doc: ThreadDocument,
  commentId: string
): ThreadDocument | null {
  if (!commentId) {
    return null;
  }

  const target = findCommentById(doc.comments, commentId);
  if (!target) {
    return null;
  }

  const normalizedRoot = normalizeCommentDepths(target, 0);

  return {
    metadata: {
      ...doc.metadata,
      extractedCount: countComments([normalizedRoot]),
      scope: 'comment-subtree',
    },
    originalPost: {
      ...doc.originalPost,
    },
    comments: [normalizedRoot],
  };
}
