import { useRef, type TouchEvent, type WheelEvent } from 'react';

const TOUCH_DISTANCE = 50;
const WHEEL_DISTANCE = 80;
const WHEEL_GAP_MS = 250;

/** A two-finger swipe: left calls with true (open), right with false. Trackpads report it as a sideways wheel. */
export function useSwipe(onSwipe: (leftwards: boolean) => void) {
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const wheel = useRef({ sum: 0, at: 0, done: false });

  const middle = (event: TouchEvent) => {
    const [first, second] = [event.touches[0], event.touches[1]];
    if (event.touches.length !== 2 || !first || !second) return null;
    return { x: (first.clientX + second.clientX) / 2, y: (first.clientY + second.clientY) / 2 };
  };

  return {
    onTouchStart: (event: TouchEvent) => { touchStart.current = middle(event); },
    onTouchMove: (event: TouchEvent) => {
      const start = touchStart.current;
      const now = middle(event);
      if (!start || !now) return;
      const sideways = now.x - start.x;
      if (Math.abs(sideways) < TOUCH_DISTANCE || Math.abs(sideways) < 1.5 * Math.abs(now.y - start.y)) return;
      touchStart.current = null;
      onSwipe(sideways < 0);
    },
    onWheel: (event: WheelEvent) => {
      if (Math.abs(event.deltaX) < 1.5 * Math.abs(event.deltaY)) return;
      const now = Date.now();
      if (now - wheel.current.at > WHEEL_GAP_MS) wheel.current = { sum: 0, at: now, done: false };
      wheel.current.at = now;
      wheel.current.sum += event.deltaX;
      if (wheel.current.done || Math.abs(wheel.current.sum) < WHEEL_DISTANCE) return;
      wheel.current.done = true;
      onSwipe(wheel.current.sum > 0);
    },
  };
}
