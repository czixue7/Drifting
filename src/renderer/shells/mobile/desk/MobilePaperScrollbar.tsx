import {
  useEffect, useRef, useState,
  type KeyboardEvent, type PointerEvent, type RefObject,
} from 'react';
import { useTranslation } from 'react-i18next';

const clamp = (fraction: number) => Math.min(1, Math.max(0, fraction));

export function paperScrollbarDragFraction(
  startFraction: number, deltaY: number, trackHeight: number, thumbHeight: number,
): number {
  const travel = trackHeight - thumbHeight;
  return travel > 0 ? clamp(startFraction + deltaY / travel) : clamp(startFraction);
}

function scrollRoom(scroller: HTMLElement): number {
  return Math.max(0, scroller.scrollHeight - scroller.clientHeight);
}

export function MobilePaperScrollbar({ paperRef }: {
  paperRef: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const scrollerRef = useRef<HTMLElement | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; y: number; fraction: number } | null>(null);
  const [reading, setReading] = useState<{ position: number; visibleShare: number } | null>(null);

  useEffect(() => {
    const paper = paperRef.current;
    if (!paper) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const scroller = scrollerRef.current;
      const room = scroller ? scrollRoom(scroller) : 0;
      setReading(scroller && room ? {
        position: clamp(scroller.scrollTop / room),
        visibleShare: scroller.clientHeight / scroller.scrollHeight,
      } : null);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(read); };
    const resize = new ResizeObserver(schedule);
    const attach = () => {
      const next = paper.querySelector<HTMLElement>('.editor-scroll, .all-chapters-scroll');
      if (next !== scrollerRef.current) {
        scrollerRef.current?.removeEventListener('scroll', schedule);
        resize.disconnect();
        scrollerRef.current = next;
        next?.addEventListener('scroll', schedule, { passive: true });
        if (next) {
          resize.observe(next);
          if (next.firstElementChild) resize.observe(next.firstElementChild);
        }
      }
      schedule();
    };
    attach();
    const observer = new MutationObserver(attach);
    observer.observe(paper, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      resize.disconnect();
      scrollerRef.current?.removeEventListener('scroll', schedule);
      scrollerRef.current = null;
      if (frame) cancelAnimationFrame(frame);
    };
  }, [paperRef]);

  if (reading === null) return null;

  const start = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || drag.current) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      y: event.clientY,
      fraction: clamp(scroller.scrollTop / (scrollRoom(scroller) || 1)),
    };
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const active = drag.current;
    const track = trackRef.current;
    const scroller = scrollerRef.current;
    if (!active || active.pointerId !== event.pointerId || !track || !scroller) return;
    const fraction = paperScrollbarDragFraction(
      active.fraction, event.clientY - active.y, track.clientHeight,
      event.currentTarget.parentElement?.offsetHeight ?? 0,
    );
    scroller.scrollTop = fraction * scrollRoom(scroller);
  };
  const end = (event: PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const positions: Record<string, number> = {
      Home: 0, End: scrollRoom(scroller),
      ArrowUp: scroller.scrollTop - 40, ArrowDown: scroller.scrollTop + 40,
      PageUp: scroller.scrollTop - scroller.clientHeight,
      PageDown: scroller.scrollTop + scroller.clientHeight,
    };
    if (!Object.prototype.hasOwnProperty.call(positions, event.key)) return;
    event.preventDefault();
    scroller.scrollTop = positions[event.key];
  };

  const percent = reading.position * 100;
  return (
    <div ref={trackRef} className="m-paper-scrollbar">
      <div className="m-paper-scrollbar__position" style={{
        top: `${percent}%`,
        transform: `translateY(-${percent}%)`,
        height: `${reading.visibleShare * 100}%`,
      }}>
        <button
          type="button"
          role="slider"
          className="m-paper-scrollbar__thumb"
          aria-label={t('mobileDesk.foreEdge.label')}
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(percent)}
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={(event) => { move(event); end(event); }}
          onPointerCancel={end}
          onLostPointerCapture={end}
          onKeyDown={onKeyDown}
        />
      </div>
    </div>
  );
}
