import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

const base = (size: number, className?: string): React.SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  className,
  'aria-hidden': true,
});

export function IconBrand({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <rect x="2.5" y="2.5" width="6.5" height="9.5" rx="2" fill="currentColor" fillOpacity="0.95" />
      <rect x="11" y="2.5" width="6.5" height="6" rx="2" fill="currentColor" fillOpacity="0.58" />
      <rect x="11" y="10.5" width="6.5" height="7" rx="2" fill="currentColor" fillOpacity="0.82" />
      <rect x="2.5" y="14" width="6.5" height="3.5" rx="1.75" fill="currentColor" fillOpacity="0.45" />
    </svg>
  );
}

export function IconChevronDown({ size = 12, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

export function IconChevronRight({ size = 12, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M6 4l4 4-4 4" />
    </svg>
  );
}

export function IconSearch({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.4 10.4L13.75 13.75" />
    </svg>
  );
}

export function IconX({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M4.25 4.25l7.5 7.5M11.75 4.25l-7.5 7.5" />
    </svg>
  );
}

export function IconCursor({ size = 14, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M3.5 2.5l9.5 4.3-4.3 1.5-1.5 4.3-3.7-10.1z" />
    </svg>
  );
}

export function IconHand({ size = 14, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M6.5 8V3.5a1 1 0 112 0V7M8.5 7V3a1 1 0 112 0v4.5M10.5 7.5V4.5a1 1 0 112 0v5.2a4.3 4.3 0 01-4.3 4.3H7.4a3.9 3.9 0 01-3.3-1.8L2.7 9.9a1 1 0 011.6-1.2l2.2 1.8V8z" />
    </svg>
  );
}

export function IconPinPlus({ size = 14, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M8 2.25a5.25 5.25 0 015.25 5.25c0 3.15-3.45 5.75-5.25 6.5-1.8-.75-5.25-3.35-5.25-6.5A5.25 5.25 0 018 2.25z" />
      <path d="M8 5.5v4M6 7.5h4" />
    </svg>
  );
}

export function IconFit({ size = 14, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M2.5 5.5V3.5a1 1 0 011-1h2M10.5 2.5h2a1 1 0 011 1v2M13.5 10.5v2a1 1 0 01-1 1h-2M5.5 13.5h-2a1 1 0 01-1-1v-2" />
      <rect x="6" y="6" width="4" height="4" rx="0.75" />
    </svg>
  );
}

export function IconSun({ size = 14, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <circle cx="8" cy="8" r="2.75" />
      <path d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.58 3.58l1.06 1.06M11.36 11.36l1.06 1.06M12.42 3.58l-1.06 1.06M4.64 11.36l-1.06 1.06" />
    </svg>
  );
}

export function IconMoon({ size = 14, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M13.2 9.9A5.4 5.4 0 016.1 2.8a5.5 5.5 0 107.1 7.1z" />
    </svg>
  );
}

export function IconRefresh({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M13.25 8a5.25 5.25 0 11-1.35-3.5" />
      <path d="M13.25 2.75v2.75H10.5" />
    </svg>
  );
}

export function IconPanelRight({ size = 14, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M10 2.5v11" />
    </svg>
  );
}

export function IconLayers({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M8 2.25L2.25 5.5 8 8.75 13.75 5.5 8 2.25z" />
      <path d="M2.25 8.5L8 11.75 13.75 8.5" />
      <path d="M2.25 11.25L8 14.5 13.75 11.25" />
    </svg>
  );
}

export function IconCheckSquare({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2.5" />
      <path d="M5.25 8.1l1.9 1.9 3.6-3.8" />
    </svg>
  );
}

export function IconSend({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M13.75 2.25L7.25 8.75" />
      <path d="M13.75 2.25L9.5 13.75l-2.25-5-5-2.25 11.5-4.25z" />
    </svg>
  );
}

export function IconCopy({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 5.5V3.75a1.25 1.25 0 00-1.25-1.25h-5.5A1.25 1.25 0 002.5 3.75v5.5a1.25 1.25 0 001.25 1.25H5.5" />
    </svg>
  );
}

export function IconCheck({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M3.25 8.5l3 3 6.5-7" />
    </svg>
  );
}

export function IconRotateCcw({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M2.75 8a5.25 5.25 0 101.4-3.55L2.75 5.75" />
      <path d="M2.75 2.75v3h3" />
    </svg>
  );
}

export function IconTrash({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M3 4.5h10M6.25 2.5h3.5M4.5 4.5l.6 8.2a1.25 1.25 0 001.25 1.15h3.3a1.25 1.25 0 001.25-1.15l.6-8.2" />
    </svg>
  );
}

export function IconEdit({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M11.2 2.6a1.5 1.5 0 012.15 2.15L6 12.1 2.75 13.25 3.9 10l7.3-7.4z" />
    </svg>
  );
}

export function IconFrame({ size = 12, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <rect x="3.5" y="2" width="9" height="12" rx="1.75" />
      <path d="M6.75 11.75h2.5" />
    </svg>
  );
}

export function IconPlus({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M8 3.25v9.5M3.25 8h9.5" />
    </svg>
  );
}

export function IconMinus({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M3.5 8h9" />
    </svg>
  );
}

export function IconCode({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M5.25 4.75L2 8l3.25 3.25" />
      <path d="M10.75 4.75L14 8l-3.25 3.25" />
      <path d="M9.25 3.25l-2.5 9.5" />
    </svg>
  );
}

export function IconSparkles({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size, className)}>
      <path d="M8 2.25l1.35 3.65L13 7.25l-3.65 1.35L8 12.25l-1.35-3.65L3 7.25l3.65-1.35L8 2.25z" />
      <path d="M12.75 2.25v2M11.75 3.25h2" />
    </svg>
  );
}
