import { useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { T } from '../theme';

const STEP = 16;

const handle: CSSProperties = {
  position: 'absolute', zIndex: 1, left: -10, width: 12, top: -6, bottom: -6,
  display: 'grid', placeItems: 'center', cursor: 'col-resize', touchAction: 'none', userSelect: 'none',
};
const line: CSSProperties = { height: '55%', width: 1, background: T.dim, pointerEvents: 'none' };

/** The leading edge of a right-aligned column. Drag toward Name to grow it. */
export function ColumnGrip({ label, testID, width, min, max, onChange }: {
  label: string;
  testID: string;
  width: number;
  min: number;
  max: number;
  onChange: (width: number | null) => void;
}) {
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const clamp = (value: number) => Math.max(min, Math.min(max, Math.round(value)));
  const proposed = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    return start?.id === event.pointerId ? clamp(start.width + start.x - event.clientX) : null;
  };
  const clear = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setPreview(null);
  };

  return (
    <div
      role="separator" aria-label={`Resize ${label} column`} aria-orientation="vertical"
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={preview ?? width}
      title={`Drag left to widen ${label}. Double-click to reset.`}
      tabIndex={0} data-testid={testID} style={handle}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current !== null) return;
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, x: event.clientX, width };
        setPreview(width);
      }}
      onPointerMove={(event) => {
        const next = proposed(event);
        if (next !== null) setPreview(next);
      }}
      onPointerUp={(event) => {
        const next = event.clientX === drag.current?.x ? null : proposed(event);
        clear(event);
        if (next !== null && next !== width) onChange(next);
      }}
      onPointerCancel={clear}
      onLostPointerCapture={clear}
      onDoubleClick={() => onChange(null)}
      onKeyDown={(event) => {
        const key = event.key;
        if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Enter') return;
        event.preventDefault();
        const next = key === 'Enter' ? null : clamp(width + (key === 'ArrowLeft' ? STEP : -STEP));
        if (next !== width) onChange(next);
      }}
    >
      <span aria-hidden style={preview === null ? line : {
        ...line, background: T.accent, height: '100%', transform: `translateX(${width - preview}px)`,
      }} />
    </div>
  );
}
