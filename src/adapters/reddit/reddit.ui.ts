/**
 * ThreadToLLM - Modern Reddit UI Mount and Action Trigger
 * Mounts native-styled pill button into <shreddit-post> and coordinates thread extraction and micro-feedback (ADR-0003, ADR-0006, ADR-0008).
 */

import { PlatformAdapter } from '../adapter.interface';
import { PlatformUI } from '../ui.interface';
import { RedditAdapter, findThreadRoot } from './reddit.adapter';
import { FEED_CONTAINER_SELECTOR, THREAD_MODAL_SELECTOR } from './reddit.selectors';
import { countComments, FilterPipeline, MarkdownSerializer, ThreadDocument } from '../../core';

export interface ClipboardService {
  writeText(text: string): Promise<void>;
}

export interface RedditUIOptions {
  adapter?: PlatformAdapter;
  filterPipeline?: FilterPipeline;
  serializer?: MarkdownSerializer;
  clipboard?: ClipboardService;
}

const FEEDBACK_DURATION_MS = 2500;
const BUTTON_CLASS = 'thread-to-llm-action';
const COMMENT_BUTTON_CLASS = 'thread-to-llm-comment-action';
const LABEL_CLASS = 'thread-to-llm-label';
const INJECTED_DATA_KEY = 'threadToLlmInjected';

const BG_DEFAULT =
  'var(--color-secondary-background, var(--color-neutral-background-weak, rgba(0, 0, 0, 0.05)))';
const BG_HOVER =
  'var(--color-secondary-background-hover, var(--color-neutral-background-hover, rgba(0, 0, 0, 0.1)))';

const AI_ICON_SVG = `
<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/>
</svg>`.trim();

export class RedditUI implements PlatformUI {
  private readonly adapter: PlatformAdapter;
  private readonly filterPipeline: FilterPipeline;
  private readonly serializer: MarkdownSerializer;
  private readonly clipboard?: ClipboardService;

  constructor(options?: RedditUIOptions) {
    this.adapter = options?.adapter ?? new RedditAdapter();
    this.filterPipeline = options?.filterPipeline ?? new FilterPipeline();
    this.serializer = options?.serializer ?? new MarkdownSerializer();
    this.clipboard = options?.clipboard;
  }

  public mountAction(
    postElement: HTMLElement,
    domRoot?: HTMLElement | Document | Element
  ): HTMLElement | null {
    if (!postElement) {
      return null;
    }

    // Defense in depth: a feed summary card never anchors a hydrated thread.
    // Posts rendered inside a focused thread modal remain eligible even when a feed is an ancestor.
    if (
      !postElement.closest(THREAD_MODAL_SELECTOR) &&
      postElement.closest(FEED_CONTAINER_SELECTOR)
    ) {
      return null;
    }

    const existingButton = postElement.querySelector<HTMLElement>(`.${BUTTON_CLASS}`);
    const shareButton = this.findShareButton(postElement);
    const container = this.findActionBarContainer(postElement, shareButton);

    if (existingButton) {
      // If a share button or dedicated action bar hydrated later, relocate the button
      if (shareButton) {
        if (shareButton.nextElementSibling !== existingButton) {
          shareButton.insertAdjacentElement('afterend', existingButton);
        }
      } else if (container !== postElement && !container.contains(existingButton)) {
        container.appendChild(existingButton);
      }
      return null;
    }

    if (postElement.dataset[INJECTED_DATA_KEY] === 'true') {
      // A stale marker means a previously injected action was removed (e.g. after feed navigation).
      delete postElement.dataset[INJECTED_DATA_KEY];
    }

    const button = this.createActionButton(postElement, shareButton, domRoot);

    if (shareButton) {
      shareButton.insertAdjacentElement('afterend', button);
    } else {
      container.appendChild(button);
    }
    postElement.dataset[INJECTED_DATA_KEY] = 'true';

    return button;
  }

  public mountCommentAction(
    commentElement: HTMLElement,
    domRoot?: HTMLElement | Document | Element
  ): HTMLElement | null {
    if (!commentElement) {
      return null;
    }

    if (
      !commentElement.closest(THREAD_MODAL_SELECTOR) &&
      commentElement.closest(FEED_CONTAINER_SELECTOR)
    ) {
      return null;
    }

    const actionRow = this.findOwnCommentElement(commentElement, 'shreddit-comment-action-row');
    const fallbackContainer =
      actionRow ??
      this.findOwnCommentElement(
        commentElement,
        '[slot="actionRow"], [slot="action-row"], [slot="actions"]'
      );

    if (
      this.adapter.hasSurvivingReplies &&
      !this.adapter.hasSurvivingReplies(commentElement, this.filterPipeline)
    ) {
      this.unmountCommentAction(commentElement);
      return null;
    }

    const target = this.resolveCommentMountTarget(actionRow, fallbackContainer);
    if (!target) {
      return null;
    }

    const existingButton = this.findExistingCommentButton(commentElement, actionRow);
    if (existingButton) {
      this.insertAtAnchor(target.container, target.anchor, existingButton);
      return null;
    }

    const button = this.createCommentActionButton(commentElement, target.anchor, domRoot);
    this.insertAtAnchor(target.container, target.anchor, button);
    return button;
  }

  public unmountCommentAction(commentElement: HTMLElement): void {
    const actionRow = this.findOwnCommentElement(commentElement, 'shreddit-comment-action-row');
    actionRow?.shadowRoot
      ?.querySelectorAll<HTMLElement>(`.${COMMENT_BUTTON_CLASS}`)
      .forEach((btn) => btn.remove());

    commentElement
      .querySelectorAll<HTMLElement>(`.${COMMENT_BUTTON_CLASS}`)
      .forEach((btn) => {
        if (btn.closest('shreddit-comment') === commentElement) {
          btn.remove();
        }
      });
  }

  private resolveCommentMountTarget(
    actionRow: HTMLElement | null,
    fallbackContainer: HTMLElement | null
  ): { container: HTMLElement; anchor: HTMLElement | null } | null {
    if (actionRow?.shadowRoot) {
      const overflowSlot = actionRow.shadowRoot.querySelector<HTMLElement>('slot[name="overflow"]');
      const container =
        overflowSlot?.parentElement ??
        actionRow.shadowRoot.querySelector<HTMLElement>('.comment-actions > div') ??
        actionRow.shadowRoot.querySelector<HTMLElement>('.comment-actions');
      if (container) {
        return { container, anchor: overflowSlot };
      }
    }

    if (!fallbackContainer) {
      return null;
    }

    const overflowTrigger = fallbackContainer.querySelector<HTMLElement>(
      '#overflow-trigger, [aria-label="Open user actions"], shreddit-overflow-menu'
    );
    return { container: fallbackContainer, anchor: overflowTrigger };
  }

  private findExistingCommentButton(
    commentElement: HTMLElement,
    actionRow: HTMLElement | null
  ): HTMLElement | null {
    const shadowMatch = actionRow?.shadowRoot?.querySelector<HTMLElement>(`.${COMMENT_BUTTON_CLASS}`);
    if (shadowMatch) {
      return shadowMatch;
    }
    return this.findOwnCommentElement(commentElement, `.${COMMENT_BUTTON_CLASS}`);
  }

  private insertAtAnchor(
    container: HTMLElement,
    anchor: HTMLElement | null,
    element: HTMLElement
  ): void {
    if (anchor && anchor.parentElement === container) {
      if (anchor.nextElementSibling !== element) {
        anchor.insertAdjacentElement('afterend', element);
      }
    } else if (element.parentElement !== container) {
      container.appendChild(element);
    }
  }

  private findOwnCommentElement(commentElement: HTMLElement, selector: string): HTMLElement | null {
    const matches = commentElement.querySelectorAll<HTMLElement>(selector);
    for (const el of matches) {
      if (el.closest('shreddit-comment') === commentElement) {
        return el;
      }
    }
    return null;
  }

  private findShareButton(postElement: HTMLElement): HTMLElement | null {
    // 1. Check for modern Reddit shreddit-post-share-button custom element
    const shredditShare = postElement.querySelector<HTMLElement>('shreddit-post-share-button');
    if (shredditShare && !shredditShare.closest('[slot="credit-bar"]')) {
      return shredditShare;
    }

    // 2. Check for [aria-label="Share"] element outside slot="credit-bar"
    const shareElements = postElement.querySelectorAll<HTMLElement>('[aria-label="Share"]');
    for (const el of shareElements) {
      if (!el.closest('[slot="credit-bar"]')) {
        return el.closest<HTMLElement>('shreddit-post-share-button') ?? el;
      }
    }

    return null;
  }

  private findActionBarContainer(
    postElement: HTMLElement,
    shareButton?: HTMLElement | null
  ): HTMLElement {
    const resolvedShareButton =
      shareButton !== undefined ? shareButton : this.findShareButton(postElement);

    const actionBar =
      postElement.querySelector<HTMLElement>(
        'shreddit-post-action-bar, [slot="action-bar"]'
      ) ??
      resolvedShareButton?.parentElement ??
      postElement;

    return actionBar;
  }

  private createActionButton(
    postElement: HTMLElement,
    shareButton?: HTMLElement | null,
    domRoot?: HTMLElement | Document | Element
  ): HTMLButtonElement {
    return this.createPillButton({
      className: BUTTON_CLASS,
      ariaLabel: 'Copy thread for AI',
      defaultLabel: 'Copy for AI',
      anchorEl: shareButton,
      compact: false,
      onCopy: async () => {
        const copiedCount = await this.executeCopy((root) => this.adapter.extract(root), postElement, domRoot);
        return `Copied ${copiedCount} comments!`;
      },
      errorContext: 'Failed to copy thread for AI:',
    });
  }

  private createCommentActionButton(
    commentElement: HTMLElement,
    anchorEl?: HTMLElement | null,
    domRoot?: HTMLElement | Document | Element
  ): HTMLButtonElement {
    return this.createPillButton({
      className: COMMENT_BUTTON_CLASS,
      ariaLabel: 'Copy subthread for AI',
      defaultLabel: 'Copy subthread',
      anchorEl,
      compact: true,
      onCopy: async () => {
        if (!this.adapter.extractSubtree) {
          throw new Error('Adapter does not support subtree extraction');
        }
        const copiedCount = await this.executeCopy(
          (root) => this.adapter.extractSubtree!(commentElement, root),
          commentElement,
          domRoot
        );
        return copiedCount === 1 ? 'Copied 1 comment!' : `Copied ${copiedCount} comments!`;
      },
      errorContext: 'Failed to copy comment subthread for AI:',
    });
  }

  private createPillButton(config: {
    className: string;
    ariaLabel: string;
    defaultLabel: string;
    anchorEl?: HTMLElement | null;
    compact: boolean;
    onCopy: () => Promise<string>;
    errorContext: string;
  }): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = config.className;
    button.setAttribute('aria-label', config.ariaLabel);

    // Spacing: match native action bar item spacing directly after anchor element
    let spacing = '8px';
    if (typeof window !== 'undefined' && config.anchorEl) {
      const anchorStyle = window.getComputedStyle(config.anchorEl);
      const ml = anchorStyle.marginLeft;
      const mr = anchorStyle.marginRight;
      if (ml && ml !== '0px' && ml !== 'normal') {
        spacing = ml;
      } else if (mr && mr !== '0px' && mr !== 'normal') {
        spacing = mr;
      }
    }
    button.style.marginLeft = `var(--spacing-xs, ${spacing})`;

    // Reddit pill styling inheriting typography and proportions
    button.style.display = 'inline-flex';
    button.style.alignItems = 'center';
    button.style.justifyContent = 'center';
    button.style.gap = '6px';
    button.style.height = config.compact ? 'var(--size-button-sm-h, 32px)' : '32px';
    button.style.padding = config.compact ? '0 10px' : '0 12px';
    button.style.borderRadius = '9999px';
    button.style.fontSize = '12px';
    button.style.fontWeight = '600';
    button.style.fontFamily = 'inherit';
    button.style.cursor = 'pointer';
    button.style.border = 'none';
    button.style.backgroundColor = BG_DEFAULT;
    button.style.color =
      'var(--color-neutral-content, var(--color-neutral-content-strong, #ffffff))';
    button.style.userSelect = 'none';
    button.style.transition = 'background-color 0.15s ease';

    button.innerHTML = `${AI_ICON_SVG}<span class="${LABEL_CLASS}">${config.defaultLabel}</span>`;

    // Inherit Reddit hover styling
    button.addEventListener('mouseenter', () => {
      button.style.backgroundColor = BG_HOVER;
    });
    button.addEventListener('mouseleave', () => {
      button.style.backgroundColor = BG_DEFAULT;
    });

    let resetTimeoutId: ReturnType<typeof setTimeout> | null = null;

    const setFeedback = (text: string) => {
      const labelEl = button.querySelector<HTMLElement>(`.${LABEL_CLASS}`);
      if (!labelEl) {
        return;
      }
      if (resetTimeoutId !== null) {
        clearTimeout(resetTimeoutId);
        resetTimeoutId = null;
      }
      labelEl.textContent = text;
      resetTimeoutId = setTimeout(() => {
        labelEl.textContent = config.defaultLabel;
        resetTimeoutId = null;
      }, FEEDBACK_DURATION_MS);
    };

    button.addEventListener('click', async (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();

      try {
        const successMessage = await config.onCopy();
        setFeedback(successMessage);
      } catch (error) {
        console.error(`[ThreadToLLM] ${config.errorContext}`, error);
        setFeedback('Failed to copy');
      }
    });

    return button;
  }

  private async executeCopy(
    extractFn: (root: HTMLElement | Document | Element) => ThreadDocument,
    targetElement: HTMLElement,
    domRoot?: HTMLElement | Document | Element
  ): Promise<number> {
    const root = findThreadRoot(targetElement, domRoot);

    const rawDocument = extractFn(root);
    const filteredDocument = this.filterPipeline.filter(rawDocument);
    const serializedMarkdown = this.serializer.serialize(filteredDocument);

    const clipboard =
      this.clipboard ??
      (typeof navigator !== 'undefined' ? navigator.clipboard : undefined);

    if (!clipboard || typeof clipboard.writeText !== 'function') {
      throw new Error('Clipboard API is not available');
    }

    await clipboard.writeText(serializedMarkdown);

    return countComments(filteredDocument.comments);
  }
}
