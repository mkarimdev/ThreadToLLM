/**
 * ThreadToLLM - Modern Reddit DOM Selectors
 * Shared host-element selectors used by both the Reddit Adapter and Platform UI (ADR-0006).
 */

/** Containers that render feed summary cards instead of a hydrated discussion thread. */
export const FEED_CONTAINER_SELECTOR = 'shreddit-feed, [role="feed"]';

/** Focused thread overlays rendered above a feed surface. */
export const THREAD_MODAL_SELECTOR =
  'faceplate-modal, shreddit-post-dialog, dialog[open], [role="dialog"]';

/** Slot names used by `<shreddit-comment>` for its action row. */
export const COMMENT_ACTION_ROW_SLOTS = ['actionRow', 'action-row', 'actions'] as const;

/** Selector matching `<shreddit-comment>` action-row slot containers. */
export const COMMENT_ACTION_ROW_SLOT_SELECTOR = COMMENT_ACTION_ROW_SLOTS.map(
  (slot) => `[slot="${slot}"]`
).join(', ');

/** Non-body `<shreddit-comment>` slots whose media must never be extracted as comment content. */
export const IGNORED_COMMENT_SLOTS: ReadonlySet<string> = new Set([
  'avatar',
  'authorAvatar',
  'commentAvatar',
  'authorName',
  'author',
  'commentMeta',
  'flair',
  'user-icon',
  'credit-bar',
  ...COMMENT_ACTION_ROW_SLOTS,
]);
