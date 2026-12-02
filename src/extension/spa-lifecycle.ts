/**
 * ThreadToLLM - Modern Reddit SPA Lifecycle Manager
 * Observes dynamic DOM navigations and mounts action triggers idempotently (ADR-0003, ADR-0008).
 */

import { PlatformUI, RedditUI } from '../adapters';
import { isThreadComment, isThreadPost } from './layout-detector';

export interface SPALifecycleOptions {
  ui?: PlatformUI;
  root?: Node;
}

const ACTION_BAR_SELECTORS = 'shreddit-post-action-bar, [slot="action-bar"], shreddit-post-share-button';
const COMMENT_ACTION_ROW_SELECTORS = 'shreddit-comment-action-row, [slot="actionRow"]';
const ACTION_BUTTON_SELECTOR = '.thread-to-llm-action';
const COMMENT_BUTTON_SELECTOR = '.thread-to-llm-comment-action';
const SHADOW_RETRY_INTERVAL_MS = 50;
const MAX_SHADOW_RETRY_ATTEMPTS = 20;

export class SPALifecycleManager {
  private readonly ui: PlatformUI;
  private readonly root: Node;
  private observer: MutationObserver | null = null;
  private intersectionObserver: IntersectionObserver | null = null;
  private lastUrl: string = '';
  private onPopStateBound: (() => void) | null = null;
  private onScrollBound: (() => void) | null = null;
  private scrollThrottleTimer: ReturnType<typeof setTimeout> | null = null;
  private shadowRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private shadowRetryAttempts: number = 0;

  constructor(options?: SPALifecycleOptions) {
    this.ui = options?.ui ?? new RedditUI();
    this.root = options?.root ?? (typeof document !== 'undefined' ? document.body ?? document : (null as unknown as Node));
  }

  public start(): void {
    if (!this.root) {
      return;
    }

    if (typeof window !== 'undefined') {
      this.lastUrl = window.location?.href ?? '';
      this.onPopStateBound = () => this.injectAll();
      window.addEventListener('popstate', this.onPopStateBound);

      this.onScrollBound = () => this.scheduleScrollHydrationCheck();
      window.addEventListener('scroll', this.onScrollBound, { passive: true });
    }

    if (typeof IntersectionObserver !== 'undefined') {
      this.intersectionObserver = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          this.injectAll();
        }
      });
    }

    // Initial pass over existing posts
    this.injectAll();

    // Start MutationObserver for dynamically loaded posts
    if (typeof MutationObserver !== 'undefined') {
      this.observer = new MutationObserver((mutations) => {
        this.handleMutations(mutations);
      });

      this.observer.observe(this.root, {
        childList: true,
        subtree: true,
      });
    }
  }

  public stop(): void {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }

    if (this.onPopStateBound && typeof window !== 'undefined') {
      window.removeEventListener('popstate', this.onPopStateBound);
      this.onPopStateBound = null;
    }

    if (this.onScrollBound && typeof window !== 'undefined') {
      window.removeEventListener('scroll', this.onScrollBound);
      this.onScrollBound = null;
    }

    if (this.scrollThrottleTimer !== null) {
      clearTimeout(this.scrollThrottleTimer);
      this.scrollThrottleTimer = null;
    }

    if (this.intersectionObserver) {
      this.intersectionObserver.disconnect();
      this.intersectionObserver = null;
    }

    if (this.shadowRetryTimer !== null) {
      clearTimeout(this.shadowRetryTimer);
      this.shadowRetryTimer = null;
    }
    this.shadowRetryAttempts = 0;
  }

  public injectAll(): number {
    if (!this.root || !('querySelectorAll' in this.root)) {
      return 0;
    }

    this.removeIneligibleActions();

    let injectedCount = 0;
    const elementRoot = this.root as Element | Document;

    // Check if the root itself is a shreddit-post
    if ('tagName' in elementRoot && (elementRoot as Element).tagName?.toLowerCase() === 'shreddit-post') {
      if (this.mountIfEligible(elementRoot as HTMLElement)) {
        injectedCount++;
      }
    }

    const posts = elementRoot.querySelectorAll<HTMLElement>('shreddit-post');
    posts.forEach((post) => {
      if (this.mountIfEligible(post)) {
        injectedCount++;
      }
    });

    if (this.ui.mountCommentAction) {
      if (
        'tagName' in elementRoot &&
        (elementRoot as Element).tagName?.toLowerCase() === 'shreddit-comment'
      ) {
        if (this.mountCommentIfEligible(elementRoot as HTMLElement)) {
          injectedCount++;
        }
      }

      const comments = elementRoot.querySelectorAll<HTMLElement>('shreddit-comment');
      comments.forEach((comment) => {
        if (this.mountCommentIfEligible(comment)) {
          injectedCount++;
        }
      });

      this.schedulePendingShadowUpgrade(elementRoot);
    }

    return injectedCount;
  }

  private schedulePendingShadowUpgrade(elementRoot: Element | Document): void {
    const rows = Array.from(elementRoot.querySelectorAll('shreddit-comment-action-row'));
    const pendingRows = rows.filter((row) => !row.shadowRoot);
    if (pendingRows.length === 0) {
      this.shadowRetryAttempts = 0;
      return;
    }

    if (this.intersectionObserver) {
      pendingRows.forEach((row) => this.intersectionObserver!.observe(row));
    }

    if (this.shadowRetryTimer !== null || this.shadowRetryAttempts >= MAX_SHADOW_RETRY_ATTEMPTS) {
      return;
    }

    this.shadowRetryAttempts++;
    this.shadowRetryTimer = setTimeout(() => {
      this.shadowRetryTimer = null;
      this.injectAll();
    }, SHADOW_RETRY_INTERVAL_MS);
  }

  private scheduleScrollHydrationCheck(): void {
    if (this.scrollThrottleTimer !== null || !this.ui.mountCommentAction) {
      return;
    }

    this.scrollThrottleTimer = setTimeout(() => {
      this.scrollThrottleTimer = null;
      this.injectAll();
    }, SHADOW_RETRY_INTERVAL_MS);
  }

  private handleMutations(mutations: MutationRecord[]): void {
    this.removeIneligibleActions();

    if (typeof window !== 'undefined' && window.location?.href !== this.lastUrl) {
      this.lastUrl = window.location.href;
      this.injectAll();
      return;
    }

    for (const mutation of mutations) {
      for (let i = 0; i < mutation.addedNodes.length; i++) {
        const node = mutation.addedNodes[i];
        if (node.nodeType !== Node.ELEMENT_NODE) {
          continue;
        }

        const el = node as HTMLElement;
        if (
          el.classList?.contains('thread-to-llm-action') ||
          el.classList?.contains('thread-to-llm-comment-action') ||
          el.closest?.(`${ACTION_BUTTON_SELECTOR}, ${COMMENT_BUTTON_SELECTOR}`)
        ) {
          continue;
        }

        const tagName = el.tagName?.toLowerCase();
        if (tagName === 'shreddit-post') {
          this.mountIfEligible(el);
        } else if (tagName === 'shreddit-comment') {
          this.mountCommentIfEligible(el);
          this.reevaluateAncestorComments(el);
          if (typeof el.querySelectorAll === 'function') {
            el.querySelectorAll<HTMLElement>('shreddit-comment').forEach((comment) =>
              this.mountCommentIfEligible(comment)
            );
          }
        } else {
          // If a dedicated action bar container is added into an existing post, re-evaluate the parent post
          const isActionBarCandidate =
            (typeof el.matches === 'function' && el.matches(ACTION_BAR_SELECTORS)) ||
            (typeof el.querySelector === 'function' && Boolean(el.querySelector(ACTION_BAR_SELECTORS)));

          if (isActionBarCandidate) {
            const parentPost = el.closest?.('shreddit-post') as HTMLElement | null;
            if (parentPost) {
              this.mountIfEligible(parentPost);
            }
          }

          if (this.ui.mountCommentAction) {
            const isCommentActionRowCandidate =
              (typeof el.matches === 'function' && el.matches(COMMENT_ACTION_ROW_SELECTORS)) ||
              (typeof el.querySelector === 'function' &&
                Boolean(el.querySelector(COMMENT_ACTION_ROW_SELECTORS)));

            if (isCommentActionRowCandidate) {
              const parentComment = el.closest?.('shreddit-comment') as HTMLElement | null;
              if (parentComment) {
                this.mountCommentIfEligible(parentComment);
              }
            }
          }

          if (typeof el.querySelectorAll === 'function') {
            const nestedPosts = el.querySelectorAll<HTMLElement>('shreddit-post');
            nestedPosts.forEach((post) => this.mountIfEligible(post));

            if (this.ui.mountCommentAction) {
              const nestedComments = el.querySelectorAll<HTMLElement>('shreddit-comment');
              nestedComments.forEach((comment) => this.mountCommentIfEligible(comment));
            }
          }
        }
      }
    }

    if (this.ui.mountCommentAction && 'querySelectorAll' in this.root) {
      this.schedulePendingShadowUpgrade(this.root as Element | Document);
    }
  }

  /**
   * Mounts the Thread Action only on posts that anchor a hydrated thread.
   */
  private mountIfEligible(post: HTMLElement | null | undefined): HTMLElement | null {
    if (!post || !isThreadPost(post, this.resolveDocument())) {
      return null;
    }

    return this.ui.mountAction(post);
  }

  private reevaluateAncestorComments(comment: HTMLElement): void {
    let ancestor = comment.parentElement?.closest('shreddit-comment') as HTMLElement | null;
    while (ancestor) {
      this.mountCommentIfEligible(ancestor);
      ancestor = ancestor.parentElement?.closest('shreddit-comment') as HTMLElement | null;
    }
  }

  private mountCommentIfEligible(comment: HTMLElement | null | undefined): HTMLElement | null {
    if (!comment || !this.ui.mountCommentAction || !isThreadComment(comment, this.resolveDocument())) {
      return null;
    }

    return this.ui.mountCommentAction(comment);
  }

  /**
   * Removes Thread Actions left behind when a post is no longer a hydrated thread
   * (e.g. SPA navigation back to a feed route, or a recommendation rail hydration).
   */
  private removeIneligibleActions(): void {
    if (!this.root || !('querySelectorAll' in this.root)) {
      return;
    }

    const doc = this.resolveDocument();
    const elementRoot = this.root as Element | Document;
    elementRoot.querySelectorAll<HTMLElement>(ACTION_BUTTON_SELECTOR).forEach((action) => {
      const post = action.closest<HTMLElement>('shreddit-post');
      if (!post || !isThreadPost(post, doc)) {
        action.remove();
      }
    });

    if (this.ui.unmountCommentAction) {
      elementRoot.querySelectorAll<HTMLElement>('shreddit-comment').forEach((comment) => {
        if (!isThreadComment(comment, doc)) {
          this.ui.unmountCommentAction!(comment);
        }
      });
    }
  }

  private resolveDocument(): Document | undefined {
    if (!this.root) {
      return undefined;
    }
    const node = this.root as Node;
    if (node.nodeType === 9) {
      return node as unknown as Document;
    }
    return node.ownerDocument ?? (typeof document !== 'undefined' ? document : undefined);
  }
}
