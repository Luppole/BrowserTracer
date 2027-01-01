export interface GestureHandlers {
  /** Movement in pixels. */
  orbit(dx: number, dy: number): void;
  pan(dx: number, dy: number): void;
  /** Above 1 moves away, below 1 moves closer. */
  zoom(factor: number): void;
  /** Position inside the element, from 0 to 1. */
  click(x: number, y: number): void;
}

const CLICK_SLOP = 5;

/** Turns mouse, touch and keyboard input on `element` into camera moves. */
export function listenForGestures(element: HTMLElement, on: GestureHandlers): void {
  const pointers = new Map<number, { x: number; y: number }>();
  let travelled = 0;
  let sliding = false;

  const spread = () => {
    const [a, b] = [...pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.hypot(a.x - b.x, a.y - b.y) };
  };

  element.addEventListener('pointerdown', (e) => {
    element.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      travelled = 0;
      sliding = e.button !== 0 || e.shiftKey;
    } else travelled = Infinity;
  });

  element.addEventListener('pointermove', (e) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    const before = pointers.size === 2 ? spread() : null;
    const dx = e.clientX - last.x;
    const dy = e.clientY - last.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (before) {
      const after = spread();
      on.pan(after.x - before.x, after.y - before.y);
      if (after.gap > 0 && before.gap > 0) on.zoom(before.gap / after.gap);
      return;
    }
    travelled += Math.hypot(dx, dy);
    if (travelled < CLICK_SLOP || pointers.size > 2) return;
    if (sliding) on.pan(dx, dy);
    else on.orbit(dx, dy);
  });

  const release = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return;
    if (e.type === 'pointerup' && pointers.size === 0 && travelled < CLICK_SLOP && !sliding) {
      const box = element.getBoundingClientRect();
      on.click((e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
    }
  };
  element.addEventListener('pointerup', release);
  element.addEventListener('pointercancel', release);
  element.addEventListener('contextmenu', (e) => e.preventDefault());

  element.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const pixels = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY;
      on.zoom(Math.exp(Math.max(-200, Math.min(200, pixels)) * 0.0012));
    },
    { passive: false },
  );

  const keys: Record<string, () => void> = {
    ArrowLeft: () => on.orbit(-24, 0),
    ArrowRight: () => on.orbit(24, 0),
    ArrowUp: () => on.orbit(0, -24),
    ArrowDown: () => on.orbit(0, 24),
    '+': () => on.zoom(0.92),
    '=': () => on.zoom(0.92),
    '-': () => on.zoom(1.08),
  };
  element.addEventListener('keydown', (e) => {
    const action = Object.hasOwn(keys, e.key) ? keys[e.key] : null;
    if (!action || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    action();
  });
}
