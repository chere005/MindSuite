import React, { useRef, useState } from 'react';
import { T } from '../../theme';
import { COL_GAP, COL_STEP, dayRight, rightRange } from './day-right-width';

type GripEvent = { pointerId: number; clientX: number; button: number; currentTarget: any; preventDefault: () => void };

/**
 * Web only: the divider between the Day's two columns (wide layout, one row). Dragged or arrowed it changes the right column's
 * width (the divider moving left widens it); a double-click or Enter puts the equal split back. The columns follow live; the
 * width is kept when the drag ends.
 */
export function DayColsGrip({ containerWidth, width }: { containerWidth: number; width: number }) {
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);
  const [hot, setHot] = useState(false);
  const [dragging, setDragging] = useState(false);
  const range = rightRange(containerWidth);
  if (!range) { return null; }
  const clamp = (value: number) => Math.max(range.min, Math.min(range.max, Math.round(value)));
  const at = (event: GripEvent) => {
    const start = drag.current;
    return start?.id === event.pointerId ? clamp(start.width - (event.clientX - start.x)) : null;
  };
  const end = (event: GripEvent, keep: boolean) => {
    const start = drag.current;
    if (start?.id !== event.pointerId) { return; }
    const next = keep ? at(event) : null;
    drag.current = null;
    setDragging(false);
    if (next !== null && next !== start.width) { dayRight.choose(next); } else { dayRight.setLive(null); }
  };
  const shown = hot || dragging;
  const left = containerWidth - width - COL_GAP / 2 - 5;
  return React.createElement('div', {
    role: 'separator', 'aria-label': 'Resize right column', 'aria-orientation': 'vertical',
    'aria-valuemin': range.min, 'aria-valuemax': range.max, 'aria-valuenow': width, tabIndex: 0,
    title: 'Drag to resize the right column. Double-click to reset.', 'data-testid': 'day-cols-grip',
    style: { position: 'absolute', top: 0, bottom: 0, left, width: 9, zIndex: 5, cursor: 'col-resize',
      touchAction: 'none', userSelect: 'none', display: 'flex', justifyContent: 'center', outline: 'none' },
    onPointerEnter: () => setHot(true), onPointerLeave: () => setHot(false),
    onFocus: () => setHot(true), onBlur: () => setHot(false),
    onPointerDown: (event: GripEvent) => {
      if (event.button !== 0 || drag.current !== null) { return; }
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, x: event.clientX, width };
      setDragging(true);
    },
    onPointerMove: (event: GripEvent) => { const next = at(event); if (next !== null) { dayRight.setLive(next); } },
    onPointerUp: (event: GripEvent) => end(event, true),
    onPointerCancel: (event: GripEvent) => end(event, false),
    onDoubleClick: () => dayRight.choose(null),
    onKeyDown: (event: { key: string; preventDefault: () => void; stopPropagation: () => void }) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Enter') { return; }
      event.preventDefault();
      event.stopPropagation();
      dayRight.choose(event.key === 'Enter' ? null : clamp(width + (event.key === 'ArrowLeft' ? COL_STEP : -COL_STEP)));
    },
  }, React.createElement('span', { 'aria-hidden': true, style: { width: shown ? 2 : 0, height: '100%', background: T.accent } }));
}
