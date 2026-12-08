import { describe, expect, it } from 'vitest';
import { settleDrawer } from './useDeskPan';
import { paperScrollbarDragFraction } from './MobilePaperScrollbar';

describe('pushing the paper aside', () => {
  const width = 320;

  it('opens the side it is pushed toward once it passes a third, or on a flick', () => {
    expect(settleDrawer(0, 120, 0, width)).toBe('left');
    expect(settleDrawer(0, 60, 0, width)).toBe('none');
    expect(settleDrawer(0, 40, 0.5, width)).toBe('left');
    expect(settleDrawer(0, -120, 0, width)).toBe('right');
    expect(settleDrawer(0, -30, -0.6, width)).toBe('right');
  });

  it('a flick against a small push does not open the other side', () => {
    expect(settleDrawer(0, 20, -0.6, width)).toBe('none');
    expect(settleDrawer(0, -20, 0.6, width)).toBe('none');
  });

  it('an open desk closes when pulled back past a third, or on a flick back', () => {
    expect(settleDrawer(width, width - 140, 0, width)).toBe('none');
    expect(settleDrawer(width, width - 40, 0, width)).toBe('left');
    expect(settleDrawer(width, width - 20, -0.5, width)).toBe('none');
    expect(settleDrawer(-width, -width + 140, 0, width)).toBe('none');
    expect(settleDrawer(-width, -width + 40, 0, width)).toBe('right');
  });
});

describe('the paper scrollbar', () => {
  it('uses the actual thumb travel and clamps both endpoints', () => {
    expect(paperScrollbarDragFraction(0.25, 80, 400, 80)).toBe(0.5);
    expect(paperScrollbarDragFraction(0.25, -200, 400, 80)).toBe(0);
    expect(paperScrollbarDragFraction(0.25, 400, 400, 80)).toBe(1);
    expect(paperScrollbarDragFraction(0.25, 20, 20, 20)).toBe(0.25);
  });
});
