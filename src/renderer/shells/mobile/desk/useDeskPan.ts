import { useLayoutEffect, useRef, useState, type Dispatch, type MouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { MobileDeskAction, MobileDrawer } from './mobile-desk-controller';

/** How much of the pushed-aside paper stays on screen, px: enough to tap or pull it back. */
export const DESK_SLIVER_PX = 52;
/** Only a pan that starts this close to an edge moves the paper while the author writes. */
const WRITING_EDGE_PX = 22;
/** A pan must declare itself this soon: a finger held first is selecting text. */
const DECIDE_WITHIN_MS = 450;
const DECIDE_PX = 10;
/** A release this fast (px/ms) carries the paper the way it was going. */
const FLICK = 0.32;

interface Pan {
  id: number;
  x: number;
  y: number;
  t: number;
  /** Where the paper rested when the finger came down, px (+ shows the left desk). */
  base: number;
  origin: number;
  width: number;
  decided: 'pan' | 'no' | null;
  lastX: number;
  lastT: number;
  velocity: number;
  offset: number;
}

export function settleDrawer(base: number, offset: number, velocity: number, width: number): MobileDrawer {
  if (base > 0) return offset < width * 0.7 || velocity < -FLICK ? 'none' : 'left';
  if (base < 0) return offset > -width * 0.7 || velocity > FLICK ? 'none' : 'right';
  if (offset > width * 0.3 || velocity > FLICK) return offset > 0 ? 'left' : 'none';
  if (offset < -width * 0.3 || velocity < -FLICK) return offset < 0 ? 'right' : 'none';
  return 'none';
}

/**
 * The paper is pushed aside by hand (docs/design-system/touch.md): a sideways
 * pan on the paper carries it with the finger, a little behind, and the desk
 * on that side shows beneath; on release it settles where it was going, by
 * distance or by the flick. The desk itself, or the sliver of paper left on
 * screen, pulls it back. While the author writes only a pan from the very
 * edge moves the paper, so dragging across the prose stays the system's.
 */
export function useDeskPan({ deskRef, paperRef, drawer, writing, dispatch }: {
  deskRef: RefObject<HTMLElement | null>;
  paperRef: RefObject<HTMLElement | null>;
  drawer: MobileDrawer;
  writing: boolean;
  dispatch: Dispatch<MobileDeskAction>;
}) {
  const panRef = useRef<Pan | null>(null);
  const frame = useRef(0);
  const suppressClick = useRef(false);
  const [settlement, setSettlement] = useState(0);

  const write = (offset: number, velocity: number) => {
    const desk = deskRef.current;
    const paper = paperRef.current;
    if (!desk || !paper) return;
    const side = offset < 0 ? 'right' : offset > 0 ? 'left' : desk.dataset.panning ?? 'left';
    if (desk.dataset.panning !== side) desk.dataset.panning = side;
    paper.style.setProperty('--m-paper-x', `${offset}px`);
    paper.style.setProperty('--flow', String(Math.abs(offset)));
    paper.style.setProperty('--flowa', String(Math.min(1, Math.abs(velocity) * 1.6)));
  };
  useLayoutEffect(() => {
    const desk = deskRef.current;
    const paper = paperRef.current;
    if (!settlement || !desk?.dataset.panning || !paper || panRef.current) return;
    // Commit the last dragged position before transitioning to the drawer's
    // new rest position. The browser must not animate via the old rest point.
    paper.getBoundingClientRect();
    delete desk.dataset.panning;
    paper.style.removeProperty('--m-paper-x');
    paper.style.setProperty('--flowa', '0');
  }, [deskRef, paperRef, settlement]);
  useLayoutEffect(() => () => cancelAnimationFrame(frame.current), []);

  const start = (event: ReactPointerEvent, fromDesk: boolean) => {
    if (event.pointerType === 'mouse' || !event.isPrimary) return;
    suppressClick.current = false;
    const target = event.target instanceof Element ? event.target : null;
    if (target && !event.currentTarget.contains(target)) return;
    if (target?.closest('.m-dock, .m-paper-scrollbar, .editor__scrollmap-tick, .m-kbar, .hover-card-surface, [data-desk-pan="off"]')) return;
    if (!fromDesk && writing && drawer === 'none') {
      const w = deskRef.current?.clientWidth ?? window.innerWidth;
      if (event.clientX > WRITING_EDGE_PX && event.clientX < w - WRITING_EDGE_PX) return;
    }
    if (fromDesk && drawer === 'none') return;
    const paper = paperRef.current;
    if (!paper) return;
    const width = Math.max(120, (deskRef.current?.clientWidth ?? window.innerWidth) - DESK_SLIVER_PX);
    const base = drawer === 'left' ? width : drawer === 'right' ? -width : 0;
    const transform = getComputedStyle(paper).transform;
    const origin = transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m41;
    const now = performance.now();
    panRef.current = {
      id: event.pointerId, x: event.clientX, y: event.clientY, t: now,
      base, origin, width, decided: null, lastX: event.clientX, lastT: now, velocity: 0, offset: origin,
    };
  };

  const move = (event: ReactPointerEvent) => {
    const pan = panRef.current;
    if (!pan || pan.id !== event.pointerId || pan.decided === 'no') return;
    const dx = event.clientX - pan.x;
    const dy = event.clientY - pan.y;
    if (!pan.decided) {
      if (Math.abs(dx) < DECIDE_PX && Math.abs(dy) < DECIDE_PX) return;
      const late = performance.now() - pan.t > DECIDE_WITHIN_MS;
      if (late || Math.abs(dx) < Math.abs(dy) * 1.2) {
        pan.decided = 'no';
        return;
      }
      // From rest the pan opens the side it moves toward; an open desk only closes.
      if (pan.base > 0 && dx > 0) { pan.decided = 'no'; return; }
      if (pan.base < 0 && dx < 0) { pan.decided = 'no'; return; }
      pan.decided = 'pan';
      (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
      const desk = deskRef.current;
      if (desk) desk.dataset.panning = (pan.base || dx) < 0 ? 'right' : 'left';
      // Freeze the live transform if this touch interrupted a transition.
      write(pan.origin, 0);
    }
    const w = pan.width;
    const raw = pan.origin + dx;
    // An open desk closes onto the centre, even when the finger overshoots.
    const min = pan.base > 0 ? 0 : -w;
    const max = pan.base < 0 ? 0 : w;
    const offset = Math.max(min, Math.min(max, raw));
    const now = performance.now();
    const dt = Math.max(1, now - pan.lastT);
    pan.velocity = pan.velocity * 0.6 + ((event.clientX - pan.lastX) / dt) * 0.4;
    pan.lastX = event.clientX;
    pan.lastT = now;
    pan.offset = offset;
    if (!frame.current) {
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        if (panRef.current === pan) write(pan.offset, pan.velocity);
      });
    }
  };

  const finish = (event: ReactPointerEvent, cancelled = false) => {
    const pan = panRef.current;
    if (!pan || pan.id !== event.pointerId) return;
    panRef.current = null;
    if (pan.decided !== 'pan') return;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    write(pan.offset, 0);
    suppressClick.current = true;
    setSettlement((previous) => previous + 1);
    if (cancelled) return;
    const velocity = performance.now() - pan.lastT > 85 ? 0 : pan.velocity;
    const next = settleDrawer(pan.base, pan.offset, velocity, pan.width);
    if (next === 'none') dispatch({ type: 'close-drawer' });
    else dispatch({ type: 'open-drawer', side: next });
  };

  const stopDragClick = (event: MouseEvent) => {
    if (!suppressClick.current || event.detail === 0) return;
    suppressClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  const handlers = {
    onPointerMove: move,
    onPointerUp: (event: ReactPointerEvent) => finish(event),
    onPointerCancel: (event: ReactPointerEvent) => finish(event, true),
    onLostPointerCapture: (event: ReactPointerEvent) => {
      if (event.target === event.currentTarget) finish(event, true);
    },
    onClickCapture: stopDragClick,
  };
  return {
    paperHandlers: {
      ...handlers,
      onPointerDown: (event: ReactPointerEvent) => start(event, false),
    },
    drawerHandlers: {
      ...handlers,
      onPointerDown: (event: ReactPointerEvent) => start(event, true),
    },
  };
}
