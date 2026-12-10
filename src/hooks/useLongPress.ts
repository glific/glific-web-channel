import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';

const LONG_PRESS_MS = 500;
// A finger drifts while held; further than this and the contact is scrolling, not pressing.
const MOVE_TOLERANCE_PX = 10;

/**
 * A long press on touch, and a right-click on desktop, as one gesture.
 *
 * iOS Safari fires no `contextmenu` on a long press, so touch is timed here; Android fires both,
 * which is harmless because `onLongPress` only opens something. A right-click over text the
 * contact has selected keeps the browser's own menu, so copying part of a message still works.
 */
export const useLongPress = (onLongPress: () => void) => {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const origin = useRef<{ x: number; y: number } | null>(null);
  // Set once a timed press has fired, so the click its release produces does not also tap a button
  // or link. A right-click produces no such click, and the next tap starts with a pointerdown.
  const fired = useRef(false);

  const cancel = () => {
    clearTimeout(timer.current);
    origin.current = null;
  };

  useEffect(() => cancel, []);

  return {
    onPointerDown: (event: PointerEvent) => {
      fired.current = false;
      if (event.pointerType === 'mouse') return;

      origin.current = { x: event.clientX, y: event.clientY };
      timer.current = setTimeout(() => {
        fired.current = true;
        onLongPress();
      }, LONG_PRESS_MS);
    },
    onPointerMove: (event: PointerEvent) => {
      const start = origin.current;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > MOVE_TOLERANCE_PX) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (event: MouseEvent) => {
      if (window.getSelection()?.toString()) return;

      event.preventDefault();
      cancel();
      onLongPress();
    },
    onClickCapture: (event: MouseEvent) => {
      if (!fired.current) return;

      event.preventDefault();
      event.stopPropagation();
      fired.current = false;
    },
  };
};
