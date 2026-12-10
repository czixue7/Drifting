import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { CommentTargetKind } from '../../domain/comment';
import {
  getActiveCommentHighlight,
  getPointedCommentHighlights,
  getSelectedCommentHighlight,
  selectCommentHighlight,
  subscribeActiveCommentHighlight,
  subscribePointedCommentHighlights,
  subscribeSelectedCommentHighlight,
} from '../../lib/comment-highlight';
import { CommentSandPainter } from '../../lib/comment-sand';
import { useDataStore } from '../../store/data-store';
import { useSettingsStore } from '../../store/settings-store';
import { createCommentHighlightSelector } from './comment-highlight-model';
import { useEditorSurfaceLifecycle } from './editor-surface-lifecycle-context';
import { CommentTapPreview, type CommentTapAnchor } from '../../features/comments/CommentTapPreview';
import { getPlatformRuntime } from '../../platform/runtime';
import { scrollMarkerBlockSelector } from './scroll-marker-model';
import { listenForTouchTap } from '../../lib/touch-tap';

interface CommentAnchorHighlightsProps {
  scrollEl: HTMLElement | null;
  projectId: string;
  targetKind: CommentTargetKind;
  /** `null` paints every target of the kind (the whole-book reader). */
  targetId: string | null;
}

const getNoActiveComment = () => null;
const NO_POINTED: readonly string[] = [];
const getNoPointedComments = () => NO_POINTED;

/** Draws prose anchored by unresolved notes and TODOs and strengthens the
 * anchor of a hovered or selected card, or one pointed at in the prose (whose
 * card lights up in turn): in sand under the prose. With the paper's
 * comment toggle off only that hovered or selected anchor is drawn; the rest
 * fade out. Painting never mutates the prose DOM; hidden surfaces stop
 * observing prose mutations. */
export function CommentAnchorHighlights({ scrollEl, projectId, targetKind, targetId }: CommentAnchorHighlightsProps) {
  const { isVisible, isPreparing } = useEditorSurfaceLifecycle();
  const selectComments = useMemo(() => createCommentHighlightSelector(projectId, targetKind, targetId),
    [projectId, targetKind, targetId]);
  const anchored = useDataStore(selectComments);
  const marksVisible = useSettingsStore((state) => state.commentMarksVisible);
  const activeId = useSyncExternalStore(subscribeActiveCommentHighlight, getActiveCommentHighlight,
    getNoActiveComment);
  const selected = useSyncExternalStore(subscribeSelectedCommentHighlight, getSelectedCommentHighlight,
    getNoActiveComment);
  const pointed = useSyncExternalStore(subscribePointedCommentHighlights, getPointedCommentHighlights,
    getNoPointedComments);
  const comments = useMemo(
    () => marksVisible ? anchored
      : anchored.filter((comment) => comment.id === activeId || comment.id === selected?.id),
    [activeId, anchored, marksVisible, selected],
  );
  const painter = useMemo(() => (scrollEl ? new CommentSandPainter(scrollEl) : null), [scrollEl]);
  const presented = isVisible || isPreparing;
  const [tapPreview, setTapPreview] = useState<CommentTapAnchor | null>(null);
  useLayoutEffect(() => (presented ? painter?.attach() : undefined), [painter, presented]);
  useLayoutEffect(() => {
    painter?.update(comments, activeId, selected, pointed);
  }, [painter, comments, activeId, selected, pointed]);
  useLayoutEffect(() => () => {
    painter?.dispose();
  }, [painter]);
  useEffect(() => {
    if (!scrollEl || !painter || !isVisible || !getPlatformRuntime().isMobileShell) return undefined;
    return listenForTouchTap(scrollEl, (event, touch) => {
      const target = event.target instanceof Element ? event.target : null;
      if (scrollEl.closest('.m-root[data-writing]') || target?.closest('.entity-link, button, a')) return;
      const anchor = target?.closest<HTMLElement>('[data-block-id]');
      if (!anchor || !marksVisible) return;
      const ids = painter.commentIdsAt(touch.clientX, touch.clientY);
      if (!ids.length) return;
      event.preventDefault();
      event.stopPropagation();
      setTapPreview({ ids, anchor });
    });
  }, [isVisible, marksVisible, painter, scrollEl]);
  if (!isVisible || !marksVisible || !tapPreview?.anchor.isConnected) return null;
  return <CommentTapPreview selection={tapPreview}
    onDismiss={() => setTapPreview(null)}
    onLocate={(id) => {
      const blockId = comments.find((comment) => comment.id === id)?.targetBlockId;
      const block = blockId ? scrollEl?.querySelector(scrollMarkerBlockSelector(blockId)) : null;
      (block ?? tapPreview.anchor).scrollIntoView({ behavior: 'smooth', block: 'center' });
      selectCommentHighlight(id);
    }}
  />;
}
