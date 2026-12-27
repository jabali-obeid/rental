import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';

const HOLD_MS = 450;
const MOVE_TOLERANCE = 10;

/** Mantener el dedo (o el mouse) apretado sin moverse. Deslizar para scrollear no cuenta. */
export function useLongPress(onLongPress: () => void, enabled = true) {
  const timer = useRef<number | null>(null);
  const start = useRef({ x: 0, y: 0 });
  const fired = useRef(false);
  const callback = useRef(onLongPress);
  useEffect(() => {
    callback.current = onLongPress;
  });

  const cancel = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);

  useEffect(() => cancel, [cancel]);

  if (!enabled) return {};

  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('a, input')) return;
      cancel();
      fired.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      timer.current = window.setTimeout(() => {
        timer.current = null;
        fired.current = true;
        navigator.vibrate?.(20);
        callback.current();
      }, HOLD_MS);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > MOVE_TOLERANCE) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    // Al soltar llega un click: el toque largo ya hizo lo suyo
    onClickCapture: (e: React.MouseEvent) => {
      if (!fired.current) return;
      fired.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
    // En Android el toque largo abre el menú del navegador
    onContextMenu: (e: React.MouseEvent) => {
      if (!(e.target as HTMLElement).closest('a, input')) e.preventDefault();
    },
  };
}
