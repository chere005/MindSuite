import React, { useRef, useState } from 'react';
import { T } from '../theme';
import { SIDEBAR_MIN, SIDEBAR_STEP, sidebarMax, sidebarWidth } from './sidebar-width';

type GripEvent = { pointerId: number; clientX: number; button: number; currentTarget: any; preventDefault: () => void };

/**
 * Web only: the desktop sidebar's right edge. Dragged or arrowed it widens or narrows the sidebar; a double-click or Enter
 * puts the default back. The page beside it follows live; the width is kept when the drag ends.
 */
export function SidebarGrip({ width, windowWidth }: { width: number; windowWidth: number }) {
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);
  const [hot, setHot] = useState(false);
  const [dragging, setDragging] = useState(false);
  const max = sidebarMax(windowWidth);
  const clamp = (value: number) => Math.max(SIDEBAR_MIN, Math.min(max, Math.round(value)));
  const at = (event: GripEvent) => {
    const start = drag.current;
    return start?.id === event.pointerId ? clamp(start.width + event.clientX - start.x) : null;
  };
  const end = (event: GripEvent, keep: boolean) => {
    const start = drag.current;
    if (start?.id !== event.pointerId) { return; }
    const next = keep ? at(event) : null;
    drag.current = null;
    setDragging(false);
    if (next !== null && next !== start.width) { sidebarWidth.choose(next); } else { sidebarWidth.setLive(null); }
  };
  const shown = hot || dragging;
  return React.createElement('div', {
    id: 'sidebar-grip', role: 'separator', 'aria-label': 'Resize sidebar', 'aria-orientation': 'vertical',
    'aria-valuemin': SIDEBAR_MIN, 'aria-valuemax': max, 'aria-valuenow': width, tabIndex: 0,
    title: 'Drag to resize the sidebar. Double-click to reset.', 'data-testid': 'sidebar-grip',
    style: { position: 'absolute', top: 0, bottom: 0, right: -5, width: 9, zIndex: 11, cursor: 'col-resize',
      touchAction: 'none', userSelect: 'none', display: 'flex', justifyContent: 'center', outline: 'none' },
    onPointerEnter: () => setHot(true), onPointerLeave: () => setHot(false),
    onFocus: () => setHot(true), onBlur: () => setHot(false),
    onPointerDown: (event: GripEvent) => {
      if (event.button !== 0 || drag.current !== null) { return; }
      // No text selection sweeps across the page while the edge is dragged.
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, x: event.clientX, width };
      setDragging(true);
    },
    onPointerMove: (event: GripEvent) => { const next = at(event); if (next !== null) { sidebarWidth.setLive(next); } },
    onPointerUp: (event: GripEvent) => end(event, true),
    onPointerCancel: (event: GripEvent) => end(event, false),
    onDoubleClick: () => sidebarWidth.choose(null),
    onKeyDown: (event: { key: string; preventDefault: () => void }) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Enter') { return; }
      event.preventDefault();
      sidebarWidth.choose(event.key === 'Enter' ? null : clamp(width + (event.key === 'ArrowRight' ? SIDEBAR_STEP : -SIDEBAR_STEP)));
    },
  }, React.createElement('span', { 'aria-hidden': true, style: { width: shown ? 2 : 0, height: '100%', background: T.accent } }));
}
