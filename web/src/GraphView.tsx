import { useEffect, useRef, useState } from 'react';
import { LaneStrip } from './map/LaneStrip.tsx';
import { ThreadMap } from './map/ThreadMap.tsx';
import type { GraphProps } from './props.ts';

/** The width of the element, for the map components that need it in pixels. */
function useWidth() {
  const element = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const target = element.current;
    if (!target) return;
    const measure = () => { if (target.clientWidth > 0) setWidth(target.clientWidth); };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  return { element, width };
}

/** The thread map above and the lanes below; each brings its own title bar, fold button and drag grip. */
export function GraphView(props: Omit<GraphProps, 'width'>) {
  const { element, width } = useWidth();
  return (
    <div className="graph-view" ref={element}>
      <ThreadMap {...props} width={width} />
      <LaneStrip {...props} width={width} />
    </div>
  );
}
