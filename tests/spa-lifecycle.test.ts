// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SPALifecycleManager } from '../src/extension/spa-lifecycle';
import { PlatformUI } from '../src/adapters';

describe('SPA Lifecycle Manager Seam (SPALifecycleManager)', () => {
  let mockUi: PlatformUI;
  let mountedPosts: HTMLElement[];

  beforeEach(() => {
    document.body.innerHTML = '';
    mountedPosts = [];
    mockUi = {
      mountAction: vi.fn((post: HTMLElement) => {
        if (post.dataset.injected) {
          return null;
        }
        post.dataset.injected = 'true';
        const btn = document.createElement('button');
        btn.className = 'thread-to-llm-action';
        post.appendChild(btn);
        mountedPosts.push(post);
        return btn;
      }),
    };
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('injects action button onto existing <shreddit-post> elements upon start()', () => {
    const post = document.createElement('shreddit-post');
    document.body.appendChild(post);

    const manager = new SPALifecycleManager({ ui: mockUi, root: document.body });
    manager.start();

    expect(mockUi.mountAction).toHaveBeenCalledTimes(1);
    expect(mockUi.mountAction).toHaveBeenCalledWith(post);

    manager.stop();
  });

  it('observes DOM mutations and dynamically injects newly added <shreddit-post> elements', async () => {
    const manager = new SPALifecycleManager({ ui: mockUi, root: document.body });
    manager.start();

    expect(mockUi.mountAction).toHaveBeenCalledTimes(0);

    // Dynamically insert a post
    const dynamicPost = document.createElement('shreddit-post');
    document.body.appendChild(dynamicPost);

    // MutationObserver in happy-dom executes asynchronously or upon next microtask
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(mockUi.mountAction).toHaveBeenCalledWith(dynamicPost);
    expect(mockUi.mountAction).toHaveBeenCalledTimes(1);

    manager.stop();
  });

  it('injects post nested within a newly added container subtree', async () => {
    const manager = new SPALifecycleManager({ ui: mockUi, root: document.body });
    manager.start();

    const feedContainer = document.createElement('div');
    feedContainer.className = 'sub-feed';
    const nestedPost = document.createElement('shreddit-post');
    feedContainer.appendChild(nestedPost);

    document.body.appendChild(feedContainer);

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(mockUi.mountAction).toHaveBeenCalledWith(nestedPost);
    expect(mockUi.mountAction).toHaveBeenCalledTimes(1);

    manager.stop();
  });

  it('guarantees idempotency and never injects duplicates on the same post', async () => {
    const post = document.createElement('shreddit-post');
    document.body.appendChild(post);

    const manager = new SPALifecycleManager({ ui: mockUi, root: document.body });
    manager.start();

    expect(mockUi.mountAction).toHaveBeenCalledTimes(1);

    // Trigger injectAll again
    manager.injectAll();
    expect(mockUi.mountAction).toHaveBeenCalledTimes(2); // mountAction called, but our mock returned null for duplicate
    expect(post.querySelectorAll('.thread-to-llm-action').length).toBe(1);

    manager.stop();
  });

  it('stops observing after stop() is called', async () => {
    const manager = new SPALifecycleManager({ ui: mockUi, root: document.body });
    manager.start();
    manager.stop();

    const latePost = document.createElement('shreddit-post');
    document.body.appendChild(latePost);

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(mockUi.mountAction).not.toHaveBeenCalled();
  });

  it('re-injects on popstate event', () => {
    const manager = new SPALifecycleManager({ ui: mockUi, root: document.body });
    manager.start();

    const post = document.createElement('shreddit-post');
    document.body.appendChild(post);

    window.dispatchEvent(new Event('popstate'));
    expect(mockUi.mountAction).toHaveBeenCalledWith(post);

    manager.stop();
  });

  it('mutation echo guardrail: ignores DOM mutations from extension elements to prevent echo loops', async () => {
    const manager = new SPALifecycleManager({ ui: mockUi, root: document.body });
    manager.start();

    const post = document.createElement('shreddit-post');
    document.body.appendChild(post);

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mockUi.mountAction).toHaveBeenCalledTimes(1);

    // Directly append an extension UI element inside the post (simulating button or label insertion)
    const injectedElement = document.createElement('div');
    injectedElement.className = 'thread-to-llm-action';
    post.appendChild(injectedElement);

    await new Promise((resolve) => setTimeout(resolve, 50));
    // Must NOT trigger another mountAction call on the post
    expect(mockUi.mountAction).toHaveBeenCalledTimes(1);

    manager.stop();
  });

  it('does not mount on posts nested inside a feed container', async () => {
    const feed = document.createElement('shreddit-feed');
    const feedPost = document.createElement('shreddit-post');
    feed.appendChild(feedPost);
    document.body.appendChild(feed);

    const manager = new SPALifecycleManager({ ui: mockUi, root: document.body });
    manager.start();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(mockUi.mountAction).not.toHaveBeenCalledWith(feedPost);
    expect(feedPost.querySelector('.thread-to-llm-action')).toBeNull();

    manager.stop();
  });

  it('does not mount on posts when the host page type is a feed listing', () => {
    const app = document.createElement('shreddit-app');
    app.setAttribute('pagetype', 'community');
    const post = document.createElement('shreddit-post');
    app.appendChild(post);
    document.body.appendChild(app);

    const manager = new SPALifecycleManager({ ui: mockUi, root: document.body });
    manager.start();

    expect(mockUi.mountAction).not.toHaveBeenCalledWith(post);

    manager.stop();
  });

  it('removes injected Thread Actions when navigation returns to a feed route', () => {
    const app = document.createElement('shreddit-app');
    app.setAttribute('pagetype', 'post_detail');
    const post = document.createElement('shreddit-post');
    app.appendChild(post);
    document.body.appendChild(app);

    const manager = new SPALifecycleManager({ ui: mockUi, root: document.body });
    manager.start();
    expect(post.querySelector('.thread-to-llm-action')).not.toBeNull();

    // SPA navigation back to a feed listing re-renders the same host with a feed page type.
    app.setAttribute('pagetype', 'home');
    window.dispatchEvent(new Event('popstate'));

    expect(post.querySelector('.thread-to-llm-action')).toBeNull();

    manager.stop();
  });

  it('does not trigger action bar re-evaluation on mutations within [slot="credit-bar"]', async () => {
    const post = document.createElement('shreddit-post');
    const creditBar = document.createElement('div');
    creditBar.setAttribute('slot', 'credit-bar');
    post.appendChild(creditBar);
    document.body.appendChild(post);

    const manager = new SPALifecycleManager({ ui: mockUi, root: document.body });
    manager.start();
    expect(mockUi.mountAction).toHaveBeenCalledTimes(1);
    vi.mocked(mockUi.mountAction).mockClear();

    // Dynamically insert an element into slot="credit-bar"
    const newBadge = document.createElement('span');
    newBadge.textContent = 'Karma badge';
    creditBar.appendChild(newBadge);

    await new Promise((resolve) => setTimeout(resolve, 50));
    // Must NOT trigger another mountAction call because credit-bar is excluded from ACTION_BAR_SELECTORS
    expect(mockUi.mountAction).not.toHaveBeenCalled();

    manager.stop();
  });

  it('mounts comment actions on existing and dynamically hydrated <shreddit-comment> elements', async () => {
    const commentUi = {
      mountAction: vi.fn(() => null),
      mountCommentAction: vi.fn(() => null),
    };

    const post = document.createElement('shreddit-post');
    const existingComment = document.createElement('shreddit-comment');
    existingComment.setAttribute('thingid', 't1_existing');
    document.body.appendChild(post);
    document.body.appendChild(existingComment);

    const manager = new SPALifecycleManager({ ui: commentUi, root: document.body });
    manager.start();

    expect(commentUi.mountCommentAction).toHaveBeenCalledTimes(1);
    expect(commentUi.mountCommentAction).toHaveBeenCalledWith(existingComment);
    commentUi.mountCommentAction.mockClear();

    const lateComment = document.createElement('shreddit-comment');
    lateComment.setAttribute('thingid', 't1_late');
    document.body.appendChild(lateComment);

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(commentUi.mountCommentAction).toHaveBeenCalledTimes(1);
    expect(commentUi.mountCommentAction).toHaveBeenCalledWith(lateComment);

    manager.stop();
  });

  it('relocates comment action into shreddit-comment-action-row.shadowRoot when shadowRoot attaches after start()', async () => {
    const post = document.createElement('shreddit-post');
    const comment = document.createElement('shreddit-comment');
    comment.setAttribute('thingid', 't1_late_shadow');
    comment.setAttribute('author', 'alice');
    comment.innerHTML = `
      <div slot="comment"><p>Hello world</p></div>
      <div slot="actionRow">
        <shreddit-comment-action-row slot="actionRow"></shreddit-comment-action-row>
      </div>
      <shreddit-comment thingid="t1_late_child" author="bob" depth="1">
        <div slot="comment"><p>Child reply</p></div>
      </shreddit-comment>
    `;
    document.body.appendChild(post);
    document.body.appendChild(comment);

    const manager = new SPALifecycleManager({ root: document.body });
    manager.start();

    const actionRow = comment.querySelector('shreddit-comment-action-row')!;
    expect(actionRow.querySelector('.thread-to-llm-comment-action')).not.toBeNull();

    // Simulate Reddit Lit custom element upgrading and attaching shadowRoot after document_idle
    const shadow = actionRow.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <div class="comment-actions flex items-center max-h-2xl">
        <div class="flex items-center max-h-2xl shrink">
          <slot name="comment-reply"></slot>
          <slot name="overflow"></slot>
        </div>
      </div>
    `;

    await vi.waitFor(
      () => {
        expect(shadow.querySelector('.thread-to-llm-comment-action')).not.toBeNull();
      },
      { timeout: 1000 }
    );
    expect(actionRow.querySelector('.thread-to-llm-comment-action')).toBeNull();

    manager.stop();
  });

  it('relocates comment action even when shadowRoot attaches after 1s lazy-hydration delay', async () => {
    vi.useFakeTimers();
    try {
      const post = document.createElement('shreddit-post');
      const comment = document.createElement('shreddit-comment');
      comment.setAttribute('thingid', 't1_scroll_shadow');
      comment.setAttribute('author', 'alice');
      comment.innerHTML = `
        <div slot="comment"><p>Scrolled comment</p></div>
        <div slot="actionRow">
          <shreddit-comment-action-row slot="actionRow"></shreddit-comment-action-row>
        </div>
        <shreddit-comment thingid="t1_scroll_child" author="bob" depth="1">
          <div slot="comment"><p>Child reply</p></div>
        </shreddit-comment>
      `;
      document.body.appendChild(post);
      document.body.appendChild(comment);

      const manager = new SPALifecycleManager({ root: document.body });
      manager.start();

      // Advance past the initial 1000ms retry window before Reddit lazily attaches shadowRoot
      await vi.advanceTimersByTimeAsync(1200);

      const actionRow = comment.querySelector('shreddit-comment-action-row')!;
      const shadow = actionRow.attachShadow({ mode: 'open' });
      shadow.innerHTML = `
        <div class="comment-actions flex items-center max-h-2xl">
          <div class="flex items-center max-h-2xl shrink">
            <slot name="overflow"></slot>
          </div>
        </div>
      `;

      // Trigger scroll/viewport hydration pass
      window.dispatchEvent(new Event('scroll'));
      await vi.advanceTimersByTimeAsync(100);

      expect(shadow.querySelector('.thread-to-llm-comment-action')).not.toBeNull();
      manager.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
