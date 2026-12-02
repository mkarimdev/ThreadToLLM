/**
 * ThreadToLLM - Subtree Traversal
 * Pure domain helpers for slicing a CommentNode subtree with its linear ancestor context (ADR-0002, ADR-0009).
 */

import { CommentNode, ThreadDocument, countComments } from './types';

function findCommentPath(comments: CommentNode[], targetId: string): CommentNode[] | null {
  for (const comment of comments) {
    if (comment.id === targetId) {
      return [comment];
    }
    if (comment.replies && comment.replies.length > 0) {
      const childPath = findCommentPath(comment.replies, targetId);
      if (childPath) {
        return [comment, ...childPath];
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
 * Extracts a target comment, its recursive replies, and its linear ancestor chain
 * from the root comment down to the target while pruning all sibling branches.
 * Retains full Original Post context. Returns null if commentId is not found.
 */
export function extractCommentSubtree(
  doc: ThreadDocument,
  commentId: string
): ThreadDocument | null {
  if (!commentId) {
    return null;
  }

  const path = findCommentPath(doc.comments, commentId);
  if (!path) {
    return null;
  }

  const targetIndex = path.length - 1;
  let scopedRoot = normalizeCommentDepths(path[targetIndex], targetIndex);

  for (let i = targetIndex - 1; i >= 0; i--) {
    scopedRoot = {
      ...path[i],
      depth: i,
      replies: [scopedRoot],
    };
  }

  return {
    metadata: {
      ...doc.metadata,
      extractedCount: countComments([scopedRoot]),
      scope: 'comment-subtree',
    },
    originalPost: {
      ...doc.originalPost,
    },
    comments: [scopedRoot],
  };
}
