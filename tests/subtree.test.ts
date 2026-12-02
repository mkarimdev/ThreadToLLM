import { describe, it, expect } from 'vitest';
import {
  ThreadDocument,
  FilterPipeline,
  MarkdownSerializer,
  extractCommentSubtree,
} from '../src/core';

function createSampleThread(): ThreadDocument {
  return {
    metadata: {
      source: 'reddit',
      title: 'How to debug memory leaks',
      url: 'https://www.reddit.com/r/typescript/comments/abc123/how_to_debug/',
      author: 'op_user',
      extractedCount: 5,
      isPartiallyLoaded: false,
    },
    originalPost: {
      id: 't3_abc123',
      title: 'How to debug memory leaks',
      author: 'op_user',
      content: 'Looking for practical profiling tips.',
    },
    comments: [
      {
        id: 't1_root1',
        author: 'alice',
        content: 'Top-level comment 1',
        score: 10,
        depth: 0,
        replies: [
          {
            id: 't1_child1',
            author: 'bob',
            content: 'Nested target comment',
            score: 7,
            depth: 1,
            replies: [
              {
                id: 't1_grandchild1',
                author: 'op_user',
                content: 'Thanks, that helped!',
                score: 3,
                depth: 2,
                isOp: true,
                replies: [],
              },
            ],
          },
          {
            id: 't1_sibling1',
            author: 'carol',
            content: 'Unrelated sibling branch',
            score: 2,
            depth: 1,
            replies: [],
          },
        ],
      },
      {
        id: 't1_root2',
        author: 'dave',
        content: 'Top-level comment 2',
        score: 5,
        depth: 0,
        replies: [],
      },
    ],
  };
}

describe('extractCommentSubtree', () => {
  it('retains the linear ancestor chain from root to target, prunes siblings, and preserves OP context', () => {
    const doc = createSampleThread();
    const subtree = extractCommentSubtree(doc, 't1_child1');

    expect(subtree).not.toBeNull();
    expect(subtree!.originalPost).toEqual(doc.originalPost);
    expect(subtree!.metadata.scope).toBe('comment-subtree');
    expect(subtree!.metadata.extractedCount).toBe(3);
    expect(subtree!.comments).toHaveLength(1);

    const root = subtree!.comments[0];
    expect(root.id).toBe('t1_root1');
    expect(root.depth).toBe(0);
    expect(root.replies).toHaveLength(1);

    const target = root.replies[0];
    expect(target.id).toBe('t1_child1');
    expect(target.depth).toBe(1);
    expect(target.replies).toHaveLength(1);

    const grandchild = target.replies[0];
    expect(grandchild.id).toBe('t1_grandchild1');
    expect(grandchild.depth).toBe(2);
  });

  it('retains a multi-level linear ancestor chain when targeting a deeper comment', () => {
    const doc = createSampleThread();
    const subtree = extractCommentSubtree(doc, 't1_grandchild1');

    expect(subtree).not.toBeNull();
    expect(subtree!.metadata.extractedCount).toBe(3);
    expect(subtree!.comments).toHaveLength(1);
    expect(subtree!.comments[0].id).toBe('t1_root1');
    expect(subtree!.comments[0].replies).toHaveLength(1);
    expect(subtree!.comments[0].replies[0].id).toBe('t1_child1');
    expect(subtree!.comments[0].replies[0].replies).toHaveLength(1);
    expect(subtree!.comments[0].replies[0].replies[0].id).toBe('t1_grandchild1');
  });

  it('returns null when the target commentId does not exist', () => {
    const doc = createSampleThread();
    expect(extractCommentSubtree(doc, 't1_missing')).toBeNull();
  });

  it('serializes scope: comment-subtree in YAML frontmatter only for subtree documents', () => {
    const serializer = new MarkdownSerializer();
    const doc = createSampleThread();
    const subtree = extractCommentSubtree(doc, 't1_child1')!;

    const fullMd = serializer.serialize(doc);
    expect(fullMd).not.toContain('scope:');

    const subtreeMd = serializer.serialize(subtree);
    expect(subtreeMd).toContain('scope: comment-subtree');
    expect(subtreeMd).toContain('# How to debug memory leaks');
    expect(subtreeMd).toContain('Looking for practical profiling tips.');
    expect(subtreeMd).toContain('- **[+10] alice**: Top-level comment 1');
    expect(subtreeMd).toContain('  - **[+7] bob**: Nested target comment');
    expect(subtreeMd).toContain('    - **[+3] op_user (OP)**: Thanks, that helped!');
    expect(subtreeMd).not.toContain('Unrelated sibling branch');
    expect(subtreeMd).not.toContain('Top-level comment 2');
  });

  it('applies FilterPipeline maxDepth from the retained root ancestor', () => {
    const doc = createSampleThread();
    const subtree = extractCommentSubtree(doc, 't1_child1')!;
    const filtered = new FilterPipeline({ maxDepth: 2 }).filter(subtree);

    expect(filtered.comments).toHaveLength(1);
    expect(filtered.comments[0].id).toBe('t1_root1');
    expect(filtered.comments[0].replies[0].id).toBe('t1_child1');
    expect(filtered.comments[0].replies[0].replies).toHaveLength(0);
  });
});
