import type { ReactNode } from 'react';

// Inline geometric SVG icons (zero external requests, zero CSS url(), CSP safe).
// Every icon is purely decorative (aria-hidden="true") so accessible names stay clean Indonesian text.

interface IconProps {
  className?: string | undefined;
}

function Svg({
  className,
  children,
}: {
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className === undefined ? 'icon' : `icon ${className}`}
    >
      {children}
    </svg>
  );
}

export function BrandMark({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={className === undefined ? 'brand-mark' : `brand-mark ${className}`}
    >
      <rect width="64" height="64" rx="16" fill="currentColor" />
      <path d="M32 14c-8 7-14 12-14 19v17h28V33c0-7-6-12-14-19Z" fill="var(--on-primary)" />
      <rect x="27" y="36" width="10" height="14" rx="5" fill="currentColor" />
    </svg>
  );
}

export function HomeIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5.5 9.5V20a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V9.5" />
      <path d="M9.5 21v-6.5h5V21" />
    </Svg>
  );
}

export function PlusCircleIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v8" />
      <path d="M8 12h8" />
    </Svg>
  );
}

export function FileTextIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
      <path d="M14 3v5h5" />
      <path d="M9 13h6" />
      <path d="M9 17h4" />
    </Svg>
  );
}

export function BuildingIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 20h16" />
      <path d="M6 20V10a6 6 0 0 1 12 0v10" />
      <path d="M12 2v2" />
      <path d="M10 20v-4a2 2 0 0 1 4 0v4" />
    </Svg>
  );
}

export function DatabaseIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <ellipse cx="12" cy="6" rx="7.5" ry="3" />
      <path d="M4.5 6v6c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3V6" />
      <path d="M4.5 12v6c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-6" />
    </Svg>
  );
}

export function ArrowDownLeftIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M17 7 7 17" />
      <path d="M16 17H7V8" />
    </Svg>
  );
}

export function ArrowUpRightIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M7 17 17 7" />
      <path d="M8 7h9v9" />
    </Svg>
  );
}

export function ArrowLeftRightIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M17 4l3 3-3 3" />
      <path d="M20 7H6" />
      <path d="M7 20l-3-3 3-3" />
      <path d="M4 17h14" />
    </Svg>
  );
}

export function FlagIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M5 4v16" />
      <path d="M5 5h11l-2 4.5L16 14H5" />
    </Svg>
  );
}

export function RotateCcwIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </Svg>
  );
}

export function WalletIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <rect x="3" y="6" width="18" height="13" rx="2.5" />
      <path d="M3 10h18" />
      <path d="M15.5 14.5h2" />
    </Svg>
  );
}

export function LayersIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="m12 3 9 4.5-9 4.5-9-4.5Z" />
      <path d="m3 12 9 4.5 9-4.5" />
      <path d="m3 16.5 9 4.5 9-4.5" />
    </Svg>
  );
}

export function CopyIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </Svg>
  );
}

export function DownloadIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 4v11" />
      <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
      <path d="M4 19h16" />
    </Svg>
  );
}

export function PrinterIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M6 9V4h12v5" />
      <path d="M6 18H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-1" />
      <rect x="6" y="14" width="12" height="6" rx="1" />
    </Svg>
  );
}

export function InboxIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 13h4l2 3h4l2-3h4" />
      <path d="M5.4 5h13.2L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5L5.4 5Z" />
    </Svg>
  );
}

export function HeartIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 20s-7-4.5-7-9.5A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 7 3.5C19 15.5 12 20 12 20Z" />
    </Svg>
  );
}

export function ZapIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />
    </Svg>
  );
}

export function UsersIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M3 19a6 6 0 0 1 12 0" />
      <circle cx="17" cy="9" r="2.5" />
      <path d="M16 14.5a4.5 4.5 0 0 1 5 4.5" />
    </Svg>
  );
}

export function GiftIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <rect x="3" y="8" width="18" height="4" rx="1" />
      <path d="M12 8v12" />
      <path d="M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7" />
      <path d="M12 8H8.5a2.5 2.5 0 1 1 0-5C11 3 12 8 12 8Z" />
      <path d="M12 8h3.5a2.5 2.5 0 1 0 0-5C13 3 12 8 12 8Z" />
    </Svg>
  );
}

export function TagIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12.5 3H5a2 2 0 0 0-2 2v7.5l8.5 8.5a2 2 0 0 0 2.8 0l6.7-6.7a2 2 0 0 0 0-2.8L12.5 3Z" />
      <circle cx="8" cy="8" r="1.2" />
    </Svg>
  );
}

export function LogOutIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5" />
      <path d="M21 12H9" />
    </Svg>
  );
}

export function SunIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.93 4.93 1.41 1.41" />
      <path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.34 17.66-1.41 1.41" />
      <path d="m19.07 4.93-1.41 1.41" />
    </Svg>
  );
}

export function MoonIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" />
    </Svg>
  );
}

export function CategoryIcon({ name, className }: { name: string; className?: string | undefined }) {
  switch (name) {
    case 'inbox':
      return <InboxIcon className={className} />;
    case 'heart':
      return <HeartIcon className={className} />;
    case 'zap':
      return <ZapIcon className={className} />;
    case 'building':
      return <BuildingIcon className={className} />;
    case 'users':
      return <UsersIcon className={className} />;
    case 'gift':
      return <GiftIcon className={className} />;
    case 'wallet':
      return <WalletIcon className={className} />;
    case 'layers':
      return <LayersIcon className={className} />;
    default:
      return <TagIcon className={className} />;
  }
}
