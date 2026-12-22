import { useRef, useState, type CSSProperties, type PointerEvent } from 'react';

const STEP = 16;

const handle: CSSProperties = {
  position: 'absolute', zIndex: 1, width: 16, top: -6, bottom: -6,
  display: 'grid', placeItems: 'center', cursor: 'col-resize', touchAction: 'none', userSelect: 'none',
};
const line: CSSProperties = { height: '40%', width: 1, pointerEvents: 'none' };

/** A focusable divider on the side that moves when the column changes width. */
export function ColumnGrip({ label, testID, width, min, max, lineColor, activeColor, onChange, edge = 'left' }: {
  label: string;
  testID: string;
  width: number;
  min: number;
  max: number;
  lineColor: string;
  activeColor: string;
  onChange: (width: number | null) => void;
  edge?: 'left' | 'right';
}) {
  const direction = edge === 'left' ? -1 : 1;
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const clamp = (value: number) => Math.max(min, Math.min(max, Math.round(value)));
  const proposed = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    return start?.id === event.pointerId ? clamp(start.width + direction * (event.clientX - start.x)) : null;
  };
  const clear = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setPreview(null);
  };
  const highlighted = hovered || focused || preview !== null;

  return (
    <div
      role="separator" aria-label={`Resize ${label} column`} aria-orientation="vertical"
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={preview ?? width}
      title={`Drag ${edge} to widen ${label}. Double-click to reset.`}
      tabIndex={0} data-testid={testID} style={{ ...handle, [edge]: -12 }}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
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
        const next = key === 'Enter' ? null : clamp(width + direction * (key === 'ArrowRight' ? STEP : -STEP));
        if (next !== width) onChange(next);
      }}
    >
      <span aria-hidden style={{ ...line, background: highlighted ? activeColor : lineColor,
        ...(highlighted ? { height: '70%', width: 2, borderRadius: 1 } : {}),
        ...(preview === null ? {} : { height: '100%', transform: `translateX(${direction * (preview - width)}px)` }),
      }} />
    </div>
  );
}
