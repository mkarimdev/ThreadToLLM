/**
 * ThreadToLLM - Reddit Adapter
 * Client-side DOM extraction adapter for Modern Reddit custom elements (<shreddit-post>, <shreddit-comment>) (ADR-0001, ADR-0004, ADR-0006).
 */

import {
  ThreadDocument,
  ThreadMetadata,
  OriginalPost,
  CommentNode,
  FilterPipeline,
  countComments,
  extractCommentSubtree,
} from '../../core';
import { PlatformAdapter } from '../adapter.interface';
import { THREAD_MODAL_SELECTOR } from './reddit.selectors';
import { domToMarkdown } from './rich-text';

const COMMENT_TREE_SCOPE = '#comment-tree, [id*="comment-tree"]';
const COMMENT_LOADER_TAGS = 'faceplate-partial, shreddit-async-loader, shreddit-loading';
const MORE_COMMENTS_LABEL = /more (?:comment|repl)/i;

/**
 * Resolves the root discussion container for a given Reddit post element.
 */
export function findThreadRoot(
  postElement: Element,
  domRoot?: HTMLElement | Document | Element
): HTMLElement | Document | Element {
  return (
    domRoot ??
    postElement.closest('shreddit-app, main') ??
    postElement.parentElement ??
    postElement.ownerDocument ??
    postElement
  );
}

export class RedditAdapter implements PlatformAdapter {
  /**
   * Detects unexpanded subtrees from elements actually rendered in the extraction root.
   * Never infers partial state from the host comment count: that count includes removed,
   * spam-filtered and shadowbanned comments that never produce DOM elements.
   */
  private detectPartialLoad(domRoot: HTMLElement | Document | Element): boolean {
    try {
      const candidates = Array.from(
        domRoot.querySelectorAll(
          `shreddit-comment-tree-action, shreddit-more-comments, more-comments, ${COMMENT_LOADER_TAGS}`
        )
      );
      for (const el of candidates) {
        if (!el.closest(COMMENT_TREE_SCOPE) || this.isGlobalPageWidget(el)) {
          continue;
        }
        if (this.isCommentTreeLoader(el)) {
          return true;
        }
      }

      if (this.hasUnclickedPaginationTrigger(domRoot)) {
        return true;
      }
    } catch {
      // Ignore unsupported custom-element selectors in restricted environments.
    }

    return false;
  }

  private isCommentTreeLoader(el: Element): boolean {
    const tagName = el.tagName.toLowerCase();

    if (tagName === 'shreddit-comment-tree-action') {
      // An empty action wrapper is inert; only a rendered trigger means comments are unexpanded.
      return Boolean(el.querySelector(`button, [role="button"], ${COMMENT_LOADER_TAGS}`));
    }
    if (tagName === 'shreddit-more-comments' || tagName === 'more-comments') {
      return true;
    }

    const src = el.getAttribute('src') || el.getAttribute('data-src') || '';
    if (/\/comments\//i.test(src)) {
      return true;
    }

    if (!el.closest('shreddit-comment')) {
      return true;
    }

    if (
      tagName === 'shreddit-loading' ||
      tagName === 'shreddit-more-comments' ||
      tagName === 'more-comments'
    ) {
      return true;
    }
    // Author hovercards and similar widgets are unrelated to comment expansion.
    const bundleName = el.getAttribute('bundlename')?.toLowerCase() || '';
    return bundleName.includes('comment') || bundleName.includes('repl');
  }

  private hasUnclickedPaginationTrigger(domRoot: HTMLElement | Document | Element): boolean {
    for (const trigger of Array.from(
      domRoot.querySelectorAll('button, [role="button"], a[slot="more-comments-permalink"]')
    )) {
      if (this.isGlobalPageWidget(trigger)) {
        continue;
      }
      if (!trigger.closest(`${COMMENT_TREE_SCOPE}, shreddit-comment-tree-action, shreddit-comment`)) {
        continue;
      }

      if (trigger.matches('a[slot="more-comments-permalink"]')) {
        return true;
      }

      const label = `${trigger.textContent || ''} ${trigger.getAttribute('aria-label') || ''}`;
      if (MORE_COMMENTS_LABEL.test(label)) {
        return true;
      }
    }

    return false;
  }

  private isGlobalPageWidget(el: Element): boolean {
    return Boolean(
      el.closest(
        'aside, nav, header, [slot="sidebar"], [data-testid*="sidebar"], #sidebar, .sidebar, shreddit-drawer, [slot="drawer"], faceplate-drawer, [data-testid*="drawer"]'
      )
    );
  }

  public extract(domRoot: HTMLElement | Document | Element): ThreadDocument {
    const postEl = this.findPostElement(domRoot);
    if (!postEl) {
      throw new Error('Failed to locate <shreddit-post> in DOM root');
    }

    // When a discussion is open in an overlay above a feed, the modal anchors the focal thread.
    // Scope the extraction to that modal so the background feed card is never mistaken for the
    // Original Post and its summary comments never leak into the Comment Tree.
    const commentRoot = postEl.closest(THREAD_MODAL_SELECTOR) ?? domRoot;

    const originalPost = this.extractOriginalPost(postEl);
    const comments = this.extractCommentTree(commentRoot, originalPost.author);
    const extractedCount = countComments(comments);
    const isPartiallyLoaded = this.detectPartialLoad(commentRoot);

    const metadata: ThreadMetadata = {
      source: 'reddit',
      title: originalPost.title,
      url: this.resolveRedditUrl(postEl.getAttribute('permalink') || ''),
      author: originalPost.author,
      extractedCount,
      isPartiallyLoaded,
    };

    return {
      metadata,
      originalPost,
      comments,
    };
  }

  public extractSubtree(
    commentElement: Element,
    domRoot: HTMLElement | Document | Element
  ): ThreadDocument {
    const commentId = commentElement.getAttribute('thingid') || commentElement.getAttribute('id');
    if (!commentId) {
      throw new Error('Failed to locate comment identifier on <shreddit-comment>');
    }

    const fullDoc = this.extract(domRoot);
    const subtree = extractCommentSubtree(fullDoc, commentId);
    if (!subtree) {
      throw new Error(`Failed to locate comment subtree for ${commentId}`);
    }

    return {
      ...subtree,
      metadata: {
        ...subtree.metadata,
        isPartiallyLoaded: this.detectPartialLoad(commentElement),
      },
    };
  }

  public hasSurvivingReplies(
    commentElement: Element,
    filterPipeline: FilterPipeline
  ): boolean {
    const isSurviving = (el: Element): boolean => {
      const node = this.extractCommentNode(el, '');
      return !filterPipeline.isPruned(node);
    };

    const nested = Array.from(commentElement.querySelectorAll('shreddit-comment'));
    if (nested.length > 0) {
      return nested.some(isSurviving);
    }

    const getDepth = (el: Element): number => parseInt(el.getAttribute('depth') || '0', 10) || 0;
    const rootDepth = getDepth(commentElement);
    let sibling = commentElement.nextElementSibling;
    while (sibling && sibling.tagName.toLowerCase() === 'shreddit-comment') {
      if (getDepth(sibling) <= rootDepth) {
        break;
      }
      if (isSurviving(sibling)) {
        return true;
      }
      sibling = sibling.nextElementSibling;
    }

    return false;
  }

  private extractCommentTree(
    domRoot: HTMLElement | Document | Element,
    opAuthor: string
  ): CommentNode[] {
    const commentEls = Array.from(domRoot.querySelectorAll('shreddit-comment'));
    if (commentEls.length === 0) {
      return [];
    }

    interface StackEntry {
      depth: number;
      node: CommentNode;
    }

    const stack: StackEntry[] = [];
    const rootComments: CommentNode[] = [];

    for (const el of commentEls) {
      const node = this.extractCommentNode(el, opAuthor);

      while (stack.length > 0 && stack[stack.length - 1].depth >= (node.depth ?? 0)) {
        stack.pop();
      }

      if (stack.length === 0) {
        rootComments.push(node);
      } else {
        stack[stack.length - 1].node.replies.push(node);
      }

      stack.push({ depth: node.depth ?? 0, node });
    }

    return rootComments;
  }

  private extractContentAsMarkdown(container: Element | null, skipNestedComments = false): string {
    if (!container) {
      return '';
    }

    return domToMarkdown(container, skipNestedComments).trim();
  }

  private extractCommentNode(el: Element, opAuthor: string): CommentNode {
    const id = el.getAttribute('thingid') || el.getAttribute('id') || '';
    let author =
      el.getAttribute('author') ||
      el.querySelector('[slot="authorName"]')?.textContent?.trim() ||
      '';

    const rawScore = el.getAttribute('score');
    const score = rawScore !== null ? parseInt(rawScore, 10) || 0 : 0;

    let depth: number;
    const depthAttr = el.getAttribute('depth');
    if (depthAttr !== null && !isNaN(parseInt(depthAttr, 10))) {
      depth = parseInt(depthAttr, 10);
    } else {
      let parent = el.parentElement;
      let count = 0;
      while (parent) {
        if (parent.tagName.toLowerCase() === 'shreddit-comment') {
          count++;
        }
        parent = parent.parentElement;
      }
      depth = count;
    }

    const commentSlot =
      el.querySelector('[slot="comment"]') ||
      el.querySelector('[id*="-comment-rtjson-content"]') ||
      el.querySelector('.md');

    let content = this.extractContentAsMarkdown(commentSlot, true);
    const mediaUrl = this.extractCommentMedia(el);
    if (mediaUrl) {
      if (!content) {
        content = mediaUrl;
      } else if (!content.includes(mediaUrl)) {
        content = `${content}\n\n${mediaUrl}`;
      }
    }

    const isExplicitlyDeleted =
      el.hasAttribute('deleted') ||
      el.getAttribute('deleted') === 'true' ||
      content === '[deleted]' ||
      content === '[removed]';

    let isDeleted = false;
    if (isExplicitlyDeleted) {
      isDeleted = true;
      content = '[deleted]';
      if (!author) {
        author = '[deleted]';
      }
    } else if (!author) {
      author = '[deleted]';
    }

    const isAuthorAttr = el.getAttribute('is-author') || el.getAttribute('author-is-op');
    const isOp =
      !isDeleted &&
      (isAuthorAttr === 'true' ||
        isAuthorAttr === '' ||
        (Boolean(author) && Boolean(opAuthor) && author === opAuthor));

    return {
      id,
      author,
      content,
      score,
      depth,
      replies: [],
      ...(isOp ? { isOp: true } : {}),
      ...(isDeleted ? { isDeleted: true } : {}),
    };
  }

  private isAvatarOrIgnoredElement(mediaEl: Element, commentEl: Element): boolean {
    if (mediaEl.closest('shreddit-comment') !== commentEl) {
      return true;
    }

    const alt = mediaEl.getAttribute('alt');
    if (alt && /avatar/i.test(alt)) {
      return true;
    }

    const ariaLabel = mediaEl.getAttribute('aria-label');
    if (ariaLabel && /avatar/i.test(ariaLabel)) {
      return true;
    }

    let curr: Element | null = mediaEl;
    while (curr && curr !== commentEl) {
      const slot = curr.getAttribute('slot');
      if (
        slot === 'avatar' ||
        slot === 'authorAvatar' ||
        slot === 'commentAvatar' ||
        slot === 'authorName' ||
        slot === 'author' ||
        slot === 'commentMeta' ||
        slot === 'flair' ||
        slot === 'user-icon' ||
        slot === 'credit-bar' ||
        slot === 'action-row' ||
        slot === 'actionRow' ||
        slot === 'actions'
      ) {
        return true;
      }

      const tagName = curr.tagName.toLowerCase();
      if (
        tagName === 'shreddit-avatar' ||
        tagName === 'shreddit-comment-action-row' ||
        tagName === 'button'
      ) {
        return true;
      }

      const testId = curr.getAttribute('data-testid');
      if (testId && /avatar/i.test(testId)) {
        return true;
      }

      const className = curr.className;
      if (
        typeof className === 'string' &&
        /(?:^|\s|-|_)(avatar|user-icon|flair)(?:$|\s|-|_)/i.test(className)
      ) {
        return true;
      }

      curr = curr.parentElement;
    }

    return false;
  }

  private extractCommentMedia(commentEl: Element): string | undefined {
    const mediaEls = Array.from(commentEl.querySelectorAll('img, faceplate-img'));
    if (mediaEls.length === 0) {
      return undefined;
    }

    const mediaUrls: string[] = [];
    for (const mediaEl of mediaEls) {
      if (this.isAvatarOrIgnoredElement(mediaEl, commentEl)) {
        continue;
      }

      let src = mediaEl.getAttribute('src');
      if (!src || src.startsWith('data:')) {
        src = mediaEl.getAttribute('data-src');
      }

      if (src && !mediaUrls.includes(src)) {
        mediaUrls.push(src);
      }
    }

    if (mediaUrls.length === 0) {
      return undefined;
    }
    if (mediaUrls.length === 1) {
      return mediaUrls[0];
    }
    return mediaUrls.join('\n');
  }

  private findPostElement(domRoot: HTMLElement | Document | Element): Element | null {
    if ('tagName' in domRoot && domRoot.tagName.toLowerCase() === 'shreddit-post') {
      return domRoot;
    }

    const posts = Array.from(domRoot.querySelectorAll('shreddit-post'));
    // An active modal overlay takes precedence over feed cards that appear earlier in the DOM.
    return posts.find((post) => post.closest(THREAD_MODAL_SELECTOR)) ?? posts[0] ?? null;
  }

  private resolveRedditUrl(pathOrUrl: string): string {
    if (!pathOrUrl) {
      return '';
    }
    if (pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')) {
      return pathOrUrl;
    }
    const cleanPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
    return `https://reddit.com${cleanPath}`;
  }

  private extractOriginalPost(postEl: Element): OriginalPost {
    const id = postEl.getAttribute('id') || '';
    const title =
      postEl.getAttribute('post-title') ||
      postEl.getAttribute('post_title') ||
      postEl.querySelector('[slot="title"]')?.textContent?.trim() ||
      postEl.querySelector('h1')?.textContent?.trim() ||
      '';

    const author =
      postEl.getAttribute('author') ||
      postEl.querySelector('[slot="authorName"]')?.textContent?.trim() ||
      '';

    const rawScore = postEl.getAttribute('score');
    const score = rawScore !== null ? parseInt(rawScore, 10) : undefined;
    const createdAt = postEl.getAttribute('created-timestamp') || undefined;

    const textBodyEl =
      postEl.querySelector('[slot="text-body"]') ||
      postEl.querySelector('[id*="-post-rtjson-content"]') ||
      postEl.querySelector('.text-neutral-content');

    let content = this.extractContentAsMarkdown(textBodyEl);
    const externalUrl = this.extractExternalOrMediaUrl(postEl);

    if (externalUrl) {
      if (!content) {
        content = externalUrl;
      } else if (!content.includes(externalUrl)) {
        content = `${content}\n\n${externalUrl}`;
      }
    }

    return {
      id,
      title,
      author,
      content,
      url: externalUrl,
      score,
      createdAt,
    };
  }

  private extractExternalOrMediaUrl(postEl: Element): string | undefined {
    const permalink = postEl.getAttribute('permalink') || '';
    const contentHref = postEl.getAttribute('content-href');
    if (contentHref && contentHref !== permalink && !contentHref.endsWith(permalink)) {
      return contentHref;
    }

    const outboundLink =
      postEl.querySelector('a[slot="content"]') ||
      postEl.querySelector('a[data-testid="outbound-link"]') ||
      postEl.querySelector('a.styled-outbound-link');
    if (outboundLink) {
      const href = outboundLink.getAttribute('href');
      if (href) return href;
    }

    const imgEls = Array.from(
      postEl.querySelectorAll('[slot="content"] img, shreddit-aspect-ratio img, img[src*="redd.it"]')
    );
    if (imgEls.length > 0) {
      const srcs = imgEls
        .map((img) => img.getAttribute('src'))
        .filter((src): src is string => Boolean(src));
      if (srcs.length === 1) {
        return srcs[0];
      }
      if (srcs.length > 1) {
        return srcs.join('\n');
      }
    }

    const videoEl =
      postEl.querySelector('shreddit-player') ||
      postEl.querySelector('[slot="content"] video') ||
      postEl.querySelector('video');
    if (videoEl) {
      const src = videoEl.getAttribute('src');
      if (src) return src;
    }

    return undefined;
  }
}
