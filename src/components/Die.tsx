const PIP_LAYOUTS: Record<number, Array<[number, number]>> = {
  1: [[50, 50]],
  2: [
    [28, 28],
    [72, 72],
  ],
  3: [
    [28, 28],
    [50, 50],
    [72, 72],
  ],
  4: [
    [28, 28],
    [72, 28],
    [28, 72],
    [72, 72],
  ],
  5: [
    [28, 28],
    [72, 28],
    [50, 50],
    [28, 72],
    [72, 72],
  ],
  6: [
    [28, 24],
    [72, 24],
    [28, 50],
    [72, 50],
    [28, 76],
    [72, 76],
  ],
};

export type DieAnimation = 'none' | 'roll' | 'bust';

interface DieProps {
  value: number | null;
  bust?: boolean;
  dim?: boolean;
  animation?: DieAnimation;
  tumble?: boolean;
}

export function Die({ value, bust = false, dim = false, animation = 'none', tumble = false }: DieProps) {
  const placeholder = value === null || value < 1 || value > 6;
  const safeValue = placeholder ? 5 : Math.trunc(value);
  const pips = placeholder ? [[50, 50] as [number, number]] : PIP_LAYOUTS[safeValue];
  const one = safeValue === 1 && !placeholder;
  const radius = one ? 11 : 8.8;

  return (
    <div
      className="pig-die-slot"
      data-dim={dim}
      data-animation={animation}
      data-tumble={tumble || undefined}
      data-placeholder={placeholder || undefined}
    >
      <svg
        viewBox="0 0 100 100"
        role={placeholder ? undefined : 'img'}
        aria-label={placeholder ? undefined : `Die showing ${safeValue}`}
        aria-hidden={placeholder || undefined}
        className={[
          bust ? 'pig-die--bust' : '',
          placeholder ? 'pig-die--placeholder' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <rect className="pig-die-rect" x="4" y="4" width="92" height="92" rx="16" />
        {pips.map(([cx, cy], index) => (
          <circle
            key={index}
            className={one ? 'pig-die-pip pig-die-pip--one' : 'pig-die-pip'}
            cx={cx}
            cy={cy}
            r={placeholder ? 7 : radius}
            opacity={placeholder ? 0.22 : 1}
          />
        ))}
      </svg>
    </div>
  );
}
