/** Listen only for a single, stationary tap, before the browser sends a click. */
export function listenForTouchTap(element: HTMLElement, onTap: (event: TouchEvent, touch: Touch) => void): () => void {
  let start: { touch: Touch; time: number } | null = null;
  const withinSlop = (touch: Touch) => start && touch.identifier === start.touch.identifier &&
    Math.hypot(touch.clientX - start.touch.clientX, touch.clientY - start.touch.clientY) <= 8;
  const cancel = () => { start = null; };
  const down = (event: TouchEvent) => {
    start = event.touches.length === 1 ? { touch: event.touches[0], time: event.timeStamp } : null;
  };
  const move = (event: TouchEvent) => {
    if (event.touches.length !== 1 || !withinSlop(event.touches[0])) cancel();
  };
  const end = (event: TouchEvent) => {
    const touch = event.changedTouches[0];
    const tapped = !event.defaultPrevented && touch && withinSlop(touch) && start && event.timeStamp - start.time < 400;
    cancel();
    if (tapped) onTap(event, touch);
  };
  element.addEventListener('touchstart', down, { capture: true, passive: true });
  element.addEventListener('touchmove', move, { capture: true, passive: true });
  element.addEventListener('touchcancel', cancel, true);
  element.addEventListener('touchend', end, { capture: true, passive: false });
  return () => {
    element.removeEventListener('touchstart', down, true);
    element.removeEventListener('touchmove', move, true);
    element.removeEventListener('touchcancel', cancel, true);
    element.removeEventListener('touchend', end, true);
  };
}
