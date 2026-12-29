import type { Wire } from './lines.ts';

export function Wires({ wires, width, height }: { wires: Wire[]; width: number; height: number }) {
  return (
    <svg aria-hidden="true" className="mapWires" width={width} height={height} fill="none">
      {wires.map((wire) => <path key={wire.key} d={wire.d} className={`mapWire ${wire.kind}${wire.lit ? ' isLit' : ''}`} />)}
    </svg>
  );
}
