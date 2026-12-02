/**
 * ThreadToLLM - Platform Adapter Interface
 * Contract for extracting discussion threads from host platform DOM into a ThreadDocument (ADR-0006).
 */

import { FilterPipeline, ThreadDocument } from '../core';

export interface PlatformAdapter {
  /**
   * Parses the host platform DOM rooted at domRoot and produces a canonical ThreadDocument.
   *
   * @param domRoot The root element or document containing the thread elements.
   * @returns Canonical ThreadDocument representation.
   */
  extract(domRoot: HTMLElement | Document | Element): ThreadDocument;

  /**
   * Parses a single comment subtree rooted at commentElement within the thread context domRoot.
   */
  extractSubtree?(
    commentElement: Element,
    domRoot: HTMLElement | Document | Element
  ): ThreadDocument;

  /**
   * Returns true if commentElement is a pruned (deleted/bot) leaf with no surviving replies.
   */
  isOrphanedPrunedComment?(
    commentElement: Element,
    filterPipeline: FilterPipeline
  ): boolean;
}
