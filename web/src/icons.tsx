interface IconProps {
  path: string;
  size?: number;
  width?: number;
  className?: string;
}

export function Icon({ path, size = 22, width = 2, className }: IconProps) {
  return (
    <svg aria-hidden="true" className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={width} strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>
  );
}

export const PATHS = {
  milestone: 'M12 3 V21 M6 5 H17 L20 8 L17 11 H6 Z',
  tick: 'M5 12 L10 17 L19 7',
  side: 'M4 5 H20 V19 H4 Z M10 5 V19',
  down: 'M5 9 L12 16 L19 9',
  close: 'M5 5 L19 19 M19 5 L5 19',
  update: 'M20 11 A8 8 0 1 0 18 17 M20.5 5 V11 H14.5',
  sun: 'M16 12 A4 4 0 1 1 8 12 A4 4 0 1 1 16 12 M12 2.5 V4.5 M12 19.5 V21.5 M2.5 12 H4.5 M19.5 12 H21.5 M5.3 5.3 L6.7 6.7 M17.3 17.3 L18.7 18.7 M5.3 18.7 L6.7 17.3 M17.3 6.7 L18.7 5.3',
  moon: 'M20 14.5 A8.5 8.5 0 1 1 9.5 4 A7 7 0 0 0 20 14.5 Z',
};

export const RESOURCE_PATHS = {
  deploy: 'M7 18 C1 18 1 10 7 10 C8 3 18 4 18 10 C23 10 23 18 18 18 M12 21 V12 M9 15 L12 12 L15 15',
  'lm-studio': 'M6 6 H18 V18 H6 Z M9 2 V6 M15 2 V6 M9 18 V22 M15 18 V22 M2 9 H6 M2 15 H6 M18 9 H22 M18 15 H22',
  database: 'M4 6 C4 3 20 3 20 6 V18 C20 21 4 21 4 18 Z M4 6 C4 9 20 9 20 6 M4 12 C4 15 20 15 20 12',
  'mac-tests': 'M9 3 H15 M10 3 V9 L4 20 H20 L14 9 V3 M7 15 H17',
  merge: 'M8.5 5.5 A2.5 2.5 0 1 1 3.5 5.5 A2.5 2.5 0 1 1 8.5 5.5 M8.5 18.5 A2.5 2.5 0 1 1 3.5 18.5 A2.5 2.5 0 1 1 8.5 18.5 M20.5 13 A2.5 2.5 0 1 1 15.5 13 A2.5 2.5 0 1 1 20.5 13 M6 8 V16 M6 8 C6 12 10 13 15.5 13',
};
