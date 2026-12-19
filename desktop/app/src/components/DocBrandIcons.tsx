import { memo, useId, type ComponentType } from 'react';

export interface DocBrandIconProps {
  size?: number;
  stroke?: number;
  className?: string;
}

function useSvgIdPrefix(name: string): string {
  const raw = useId();
  return `${name}-${raw.replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

/**
 * Fluent 2025/2026-inspired Microsoft Word icon:
 * 3 curved layered ribbon bands (cyan -> sky -> periwinkle -> cobalt -> deep royal blue)
 * + glossy bottom-left rounded square badge with bold white "W".
 */
export const WordBrandIcon = memo(function WordBrandIcon({
  size = 24,
  className,
}: DocBrandIconProps) {
  const p = useSvgIdPrefix('word');
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      className={className}
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${p}-top`} x1="8" y1="2" x2="30" y2="12" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#72F2FF" />
          <stop offset="32%" stopColor="#35C8FF" />
          <stop offset="72%" stopColor="#5BB8FF" />
          <stop offset="100%" stopColor="#C4A8FF" />
        </linearGradient>
        <linearGradient id={`${p}-mid`} x1="8" y1="11" x2="30" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2DA6FF" />
          <stop offset="52%" stopColor="#1B8DF2" />
          <stop offset="100%" stopColor="#7C7CF6" />
        </linearGradient>
        <linearGradient id={`${p}-bot`} x1="8" y1="20" x2="30" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0D5AE0" />
          <stop offset="65%" stopColor="#0B43C4" />
          <stop offset="100%" stopColor="#0E2FA6" />
        </linearGradient>
        <linearGradient id={`${p}-badge`} x1="2" y1="14" x2="18" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3A7BFF" />
          <stop offset="45%" stopColor="#1952D8" />
          <stop offset="100%" stopColor="#092482" />
        </linearGradient>
        <linearGradient id={`${p}-sheen`} x1="3" y1="14.5" x2="16" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${p}-clip`}>
          <rect x="7" y="1.5" width="23" height="29" rx="5.2" />
        </clipPath>
      </defs>

      <g clipPath={`url(#${p}-clip)`}>
        <rect x="7" y="1.5" width="23" height="29" fill={`url(#${p}-bot)`} />
        <path
          d="M7 13.5C7 10.7 9.3 8.5 12.1 8.5H26.2C28.3 8.5 30 6.8 30 4.7V22.2C30 20.1 28.3 18.4 26.2 18.4H7V13.5Z"
          fill={`url(#${p}-mid)`}
        />
        <path
          d="M7 1.5H30V9.5C30 11.4 28.4 13 26.5 13H12.2C9.3 13 7 15.2 7 18V1.5Z"
          fill={`url(#${p}-top)`}
        />
        <path
          d="M7 22.8C7 19.9 9.3 17.8 12.2 17.8H26.5C28.4 17.8 30 16.2 30 14.3V30.5H7V22.8Z"
          fill={`url(#${p}-bot)`}
          opacity="0.96"
        />
      </g>

      <rect x="2" y="14.2" width="15.8" height="15.8" rx="4" fill="#061A61" opacity="0.28" transform="translate(0.4 0.8)" />
      <rect x="2" y="14" width="15.8" height="15.8" rx="4" fill={`url(#${p}-badge)`} />
      <rect x="2.6" y="14.6" width="14.6" height="14.6" rx="3.4" stroke={`url(#${p}-sheen)`} strokeWidth="0.9" />
      <path
        d="M5.1 17.6H7.2L8.35 23.15L9.9 17.6H11.6L13.1 23.15L14.25 17.6H16.35L14.2 26.2H12.1L10.75 21.15L9.4 26.2H7.3L5.1 17.6Z"
        fill="#FFFFFF"
      />
    </svg>
  );
});

/**
 * Fluent 2025/2026-inspired Microsoft Excel icon:
 * 3 layered emerald/mint curved bands + glossy bottom-left dark-emerald badge with bold white "X".
 */
export const ExcelBrandIcon = memo(function ExcelBrandIcon({
  size = 24,
  className,
}: DocBrandIconProps) {
  const p = useSvgIdPrefix('excel');
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      className={className}
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${p}-top`} x1="7" y1="2" x2="30" y2="12" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7CF9BE" />
          <stop offset="50%" stopColor="#33D787" />
          <stop offset="100%" stopColor="#1DB76E" />
        </linearGradient>
        <linearGradient id={`${p}-mid`} x1="7" y1="11" x2="30" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#26C276" />
          <stop offset="55%" stopColor="#169958" />
          <stop offset="100%" stopColor="#0E7842" />
        </linearGradient>
        <linearGradient id={`${p}-bot`} x1="7" y1="19" x2="30" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0E7540" />
          <stop offset="65%" stopColor="#09562E" />
          <stop offset="100%" stopColor="#063F22" />
        </linearGradient>
        <linearGradient id={`${p}-badge`} x1="2" y1="14" x2="18" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#28A964" />
          <stop offset="48%" stopColor="#167B45" />
          <stop offset="100%" stopColor="#0A4826" />
        </linearGradient>
        <linearGradient id={`${p}-sheen`} x1="3" y1="14.5" x2="16" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${p}-clip`}>
          <rect x="7" y="1.5" width="23" height="29" rx="5.2" />
        </clipPath>
      </defs>

      <g clipPath={`url(#${p}-clip)`}>
        <rect x="7" y="1.5" width="23" height="29" fill={`url(#${p}-bot)`} />
        <path
          d="M7 13.5C7 10.7 9.3 8.5 12.1 8.5H26.2C28.3 8.5 30 6.8 30 4.7V22.2C30 20.1 28.3 18.4 26.2 18.4H7V13.5Z"
          fill={`url(#${p}-mid)`}
        />
        <path
          d="M7 1.5H30V9.5C30 11.4 28.4 13 26.5 13H12.2C9.3 13 7 15.2 7 18V1.5Z"
          fill={`url(#${p}-top)`}
        />
        <path
          d="M7 22.8C7 19.9 9.3 17.8 12.2 17.8H26.5C28.4 17.8 30 16.2 30 14.3V30.5H7V22.8Z"
          fill={`url(#${p}-bot)`}
          opacity="0.96"
        />
      </g>

      <rect x="2" y="14.2" width="15.8" height="15.8" rx="4" fill="#042B16" opacity="0.3" transform="translate(0.4 0.8)" />
      <rect x="2" y="14" width="15.8" height="15.8" rx="4" fill={`url(#${p}-badge)`} />
      <rect x="2.6" y="14.6" width="14.6" height="14.6" rx="3.4" stroke={`url(#${p}-sheen)`} strokeWidth="0.9" />
      <path
        d="M5.6 17.5H8.0L9.95 20.6L11.9 17.5H14.25L11.15 21.85L14.4 26.3H12.0L9.95 23.05L7.85 26.3H5.5L8.75 21.85L5.6 17.5Z"
        fill="#FFFFFF"
      />
    </svg>
  );
});

/**
 * Fluent 2025/2026-inspired Microsoft PowerPoint icon:
 * Coral/amber/vermilion layered pie disc + glossy bottom-left burnt-orange badge with bold white "P".
 */
export const PowerPointBrandIcon = memo(function PowerPointBrandIcon({
  size = 24,
  className,
}: DocBrandIconProps) {
  const p = useSvgIdPrefix('ppt');
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      className={className}
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${p}-base`} x1="6" y1="6" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F04A2B" />
          <stop offset="55%" stopColor="#C92B1B" />
          <stop offset="100%" stopColor="#8A140C" />
        </linearGradient>
        <linearGradient id={`${p}-slice-tl`} x1="8" y1="2" x2="21" y2="17" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFC08A" />
          <stop offset="55%" stopColor="#FF865A" />
          <stop offset="100%" stopColor="#F25634" />
        </linearGradient>
        <linearGradient id={`${p}-slice-tr`} x1="18" y1="2" x2="30" y2="17" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FF9362" />
          <stop offset="100%" stopColor="#E03B24" />
        </linearGradient>
        <linearGradient id={`${p}-badge`} x1="2" y1="14" x2="18" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F25E32" />
          <stop offset="48%" stopColor="#C9331B" />
          <stop offset="100%" stopColor="#8F1D0E" />
        </linearGradient>
        <linearGradient id={`${p}-sheen`} x1="3" y1="14.5" x2="16" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>

      <circle cx="18.2" cy="15.8" r="12.2" fill={`url(#${p}-base)`} />
      <path d="M18.2 3.6A12.2 12.2 0 0 1 30.4 15.8H18.2V3.6Z" fill={`url(#${p}-slice-tr)`} />
      <path d="M6 15.8A12.2 12.2 0 0 1 18.2 3.6V15.8H6Z" fill={`url(#${p}-slice-tl)`} />
      <path d="M18.2 15.8H30.4A12.2 12.2 0 0 1 18.2 28V15.8Z" fill="#9E1A11" opacity="0.52" />

      <rect x="2" y="14.2" width="15.8" height="15.8" rx="4" fill="#540B06" opacity="0.32" transform="translate(0.4 0.8)" />
      <rect x="2" y="14" width="15.8" height="15.8" rx="4" fill={`url(#${p}-badge)`} />
      <rect x="2.6" y="14.6" width="14.6" height="14.6" rx="3.4" stroke={`url(#${p}-sheen)`} strokeWidth="0.9" />
      <path
        d="M6.35 17.5H10.35C12.35 17.5 13.65 18.65 13.65 20.55C13.65 22.45 12.3 23.6 10.25 23.6H8.45V26.3H6.35V17.5ZM8.45 19.25V21.85H10.05C11.0 21.85 11.55 21.35 11.55 20.55C11.55 19.75 11.0 19.25 10.05 19.25H8.45Z"
        fill="#FFFFFF"
      />
    </svg>
  );
});

/**
 * Rich crimson/ruby folded PDF document with crisp white "PDF" mark.
 */
export const PdfBrandIcon = memo(function PdfBrandIcon({
  size = 24,
  className,
}: DocBrandIconProps) {
  const p = useSvgIdPrefix('pdf');
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      className={className}
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${p}-bg`} x1="5" y1="2" x2="27" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FF7171" />
          <stop offset="48%" stopColor="#E11D48" />
          <stop offset="100%" stopColor="#9F1239" />
        </linearGradient>
        <linearGradient id={`${p}-fold`} x1="20" y1="2" x2="27" y2="9" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFD2D2" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#FFA5B4" stopOpacity="0.72" />
        </linearGradient>
      </defs>

      <path
        d="M8.5 2H20.4L27 8.6V26.2C27 28.3 25.3 30 23.2 30H8.8C6.7 30 5 28.3 5 26.2V5.5C5 3.6 6.6 2 8.5 2Z"
        fill={`url(#${p}-bg)`}
      />
      <path d="M20.4 2L27 8.6H22.4C21.3 8.6 20.4 7.7 20.4 6.6V2Z" fill={`url(#${p}-fold)`} />
      <rect x="8" y="16.2" width="16" height="8.2" rx="2.2" fill="#FFFFFF" fillOpacity="0.22" />
      <text
        x="16"
        y="22.4"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="6.7"
        fontWeight="800"
        fontFamily="Inter, system-ui, -apple-system, sans-serif"
        letterSpacing="0.25"
      >
        PDF
      </text>
      <path d="M9.5 11.2H18.5" stroke="#FFFFFF" strokeOpacity="0.58" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M9.5 8.1H15.2" stroke="#FFFFFF" strokeOpacity="0.42" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
});

/**
 * Clean teal/emerald CSV/TSV grid card with white header bar and 3x2 data cells.
 */
export const CsvBrandIcon = memo(function CsvBrandIcon({
  size = 24,
  className,
}: DocBrandIconProps) {
  const p = useSvgIdPrefix('csv');
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      className={className}
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${p}-bg`} x1="4" y1="3" x2="28" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#34D399" />
          <stop offset="52%" stopColor="#059669" />
          <stop offset="100%" stopColor="#047857" />
        </linearGradient>
      </defs>

      <rect x="4" y="3.5" width="24" height="25" rx="5" fill={`url(#${p}-bg)`} />
      <rect x="7.5" y="7.5" width="17" height="4.2" rx="1.4" fill="#FFFFFF" fillOpacity="0.95" />
      <rect x="7.5" y="13.8" width="4.8" height="4.4" rx="1.1" fill="#FFFFFF" fillOpacity="0.82" />
      <rect x="13.6" y="13.8" width="4.8" height="4.4" rx="1.1" fill="#FFFFFF" fillOpacity="0.65" />
      <rect x="19.7" y="13.8" width="4.8" height="4.4" rx="1.1" fill="#FFFFFF" fillOpacity="0.82" />
      <rect x="7.5" y="19.8" width="4.8" height="4.4" rx="1.1" fill="#FFFFFF" fillOpacity="0.62" />
      <rect x="13.6" y="19.8" width="4.8" height="4.4" rx="1.1" fill="#FFFFFF" fillOpacity="0.84" />
      <rect x="19.7" y="19.8" width="4.8" height="4.4" rx="1.1" fill="#FFFFFF" fillOpacity="0.68" />
    </svg>
  );
});

/**
 * Fluent-inspired purple/violet OneNote card with bottom-left "N" badge.
 */
export const OneNoteBrandIcon = memo(function OneNoteBrandIcon({
  size = 24,
  className,
}: DocBrandIconProps) {
  const p = useSvgIdPrefix('one');
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      className={className}
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${p}-bg`} x1="7" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E9D5FF" />
          <stop offset="35%" stopColor="#B86BFF" />
          <stop offset="72%" stopColor="#9333EA" />
          <stop offset="100%" stopColor="#581C87" />
        </linearGradient>
        <linearGradient id={`${p}-badge`} x1="2" y1="14" x2="18" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#A855F7" />
          <stop offset="55%" stopColor="#7E22CE" />
          <stop offset="100%" stopColor="#4C1D95" />
        </linearGradient>
      </defs>

      <rect x="7" y="1.5" width="23" height="29" rx="5.2" fill={`url(#${p}-bg)`} />
      <path d="M23 1.5H24.8C27.7 1.5 30 3.8 30 6.7V9.5H23V1.5Z" fill="#F3E8FF" fillOpacity="0.5" />
      <path d="M23 9.5H30V16.8H23V9.5Z" fill="#D8B4FE" fillOpacity="0.35" />
      <path d="M23 16.8H30V24H23V16.8Z" fill="#9333EA" fillOpacity="0.35" />

      <rect x="2" y="14.2" width="15.8" height="15.8" rx="4" fill="#2E1065" opacity="0.3" transform="translate(0.4 0.8)" />
      <rect x="2" y="14" width="15.8" height="15.8" rx="4" fill={`url(#${p}-badge)`} />
      <path
        d="M6.4 17.6H8.45L11.7 22.8V17.6H13.65V26.2H11.65L8.35 20.95V26.2H6.4V17.6Z"
        fill="#FFFFFF"
      />
    </svg>
  );
});

/**
 * Warm amber/gold e-book icon for .epub, .fb2, .mobi, .azw3, .djvu.
 */
export const EbookBrandIcon = memo(function EbookBrandIcon({
  size = 24,
  className,
}: DocBrandIconProps) {
  const p = useSvgIdPrefix('ebook');
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      className={className}
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${p}-bg`} x1="5" y1="2.5" x2="27" y2="29.5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="48%" stopColor="#D97706" />
          <stop offset="100%" stopColor="#92400E" />
        </linearGradient>
      </defs>

      <rect x="5" y="2.5" width="22" height="27" rx="4.5" fill={`url(#${p}-bg)`} />
      <path d="M5 7C5 4.5 7 2.5 9.5 2.5H10.5V29.5H9.5C7 29.5 5 27.5 5 25V7Z" fill="#78350F" fillOpacity="0.45" />
      <path d="M13.5 9.5H23" stroke="#FFFFFF" strokeOpacity="0.88" strokeWidth="2" strokeLinecap="round" />
      <path d="M13.5 14H21.2" stroke="#FFFFFF" strokeOpacity="0.72" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M13.5 18.2H19.4" stroke="#FFFFFF" strokeOpacity="0.58" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M19.5 2.5V10.5L21.8 8.8L24.1 10.5V2.5H19.5Z" fill="#FEF3C7" />
    </svg>
  );
});

/**
 * Soft sky/blue folded sheet for plain text documents (.txt, .log, .tex, .latex).
 */
export const TextDocBrandIcon = memo(function TextDocBrandIcon({
  size = 24,
  className,
}: DocBrandIconProps) {
  const p = useSvgIdPrefix('txtdoc');
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      className={className}
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${p}-bg`} x1="5" y1="2" x2="27" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#60A5FA" />
          <stop offset="100%" stopColor="#2563EB" />
        </linearGradient>
      </defs>

      <path
        d="M8.5 2H20.4L27 8.6V26.2C27 28.3 25.3 30 23.2 30H8.8C6.7 30 5 28.3 5 26.2V5.5C5 3.6 6.6 2 8.5 2Z"
        fill={`url(#${p}-bg)`}
      />
      <path d="M20.4 2L27 8.6H22.4C21.3 8.6 20.4 7.7 20.4 6.6V2Z" fill="#BFDBFE" fillOpacity="0.9" />
      <path d="M9.5 13H22.5" stroke="#FFFFFF" strokeOpacity="0.92" strokeWidth="1.9" strokeLinecap="round" />
      <path d="M9.5 17.5H22.5" stroke="#FFFFFF" strokeOpacity="0.82" strokeWidth="1.9" strokeLinecap="round" />
      <path d="M9.5 22H17.5" stroke="#FFFFFF" strokeOpacity="0.72" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  );
});

/**
 * Warm golden-amber archive package icon with crisp zipper track.
 */
export const ArchiveBrandIcon = memo(function ArchiveBrandIcon({
  size = 24,
  className,
}: DocBrandIconProps) {
  const p = useSvgIdPrefix('arch');
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      className={className}
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${p}-bg`} x1="4" y1="3" x2="28" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FCD34D" />
          <stop offset="55%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#D97706" />
        </linearGradient>
      </defs>

      <rect x="4" y="3.5" width="24" height="25" rx="5.2" fill={`url(#${p}-bg)`} />
      <rect x="14.2" y="3.5" width="3.6" height="25" fill="#78350F" fillOpacity="0.22" />
      <rect x="13.5" y="7" width="2.5" height="2.2" rx="0.5" fill="#FFFFFF" />
      <rect x="16" y="9.8" width="2.5" height="2.2" rx="0.5" fill="#FFFFFF" />
      <rect x="13.5" y="12.6" width="2.5" height="2.2" rx="0.5" fill="#FFFFFF" />
      <rect x="16" y="15.4" width="2.5" height="2.2" rx="0.5" fill="#FFFFFF" />
      <rect x="13.2" y="19" width="5.6" height="6" rx="1.6" fill="#FFFFFF" />
      <rect x="14.8" y="21.5" width="2.4" height="1.8" rx="0.5" fill="#D97706" />
    </svg>
  );
});

/**
 * Vibrant blue/indigo document with overlapping cyan/white magnifying glass lens
 * for generic doc_inspect steps when no specific extension is known.
 */
export const DocInspectBrandIcon = memo(function DocInspectBrandIcon({
  size = 24,
  className,
}: DocBrandIconProps) {
  const p = useSvgIdPrefix('inspect');
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      className={className}
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${p}-bg`} x1="4" y1="2" x2="24" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#60A5FA" />
          <stop offset="52%" stopColor="#3B82F6" />
          <stop offset="100%" stopColor="#1D4ED8" />
        </linearGradient>
        <linearGradient id={`${p}-lens`} x1="15" y1="14" x2="27" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#67E8F9" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
      </defs>

      <path
        d="M7.2 2H17.8L23.5 7.7V24.6C23.5 26.5 22 28 20.1 28H7.4C5.5 28 4 26.5 4 24.6V5.2C4 3.4 5.4 2 7.2 2Z"
        fill={`url(#${p}-bg)`}
      />
      <path d="M17.8 2L23.5 7.7H19.5C18.6 7.7 17.8 6.9 17.8 6V2Z" fill="#BFDBFE" fillOpacity="0.88" />
      <path d="M8 10.5H16.2" stroke="#FFFFFF" strokeOpacity="0.85" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M8 14.5H14.6" stroke="#FFFFFF" strokeOpacity="0.7" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M8 18.5H12.5" stroke="#FFFFFF" strokeOpacity="0.58" strokeWidth="1.7" strokeLinecap="round" />

      <path d="M24.2 24.2L28.5 28.5" stroke="#0C4A6E" strokeWidth="3.8" strokeLinecap="round" />
      <path d="M24.2 24.2L28.2 28.2" stroke="#38BDF8" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="20.4" cy="20.4" r="6.1" fill={`url(#${p}-lens)`} stroke="#FFFFFF" strokeWidth="2" />
      <path d="M18.1 18.1A3.6 3.6 0 0 1 21.8 17.6" stroke="#FFFFFF" strokeOpacity="0.75" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
});

export function getDocBrandIconForName(
  fileName?: string,
): ComponentType<DocBrandIconProps> | null {
  if (!fileName) return null;
  const base = (fileName.split(/[\\/]/).pop() ?? fileName).trim().toLowerCase();
  const dot = base.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = base.slice(dot + 1);
  switch (ext) {
    case 'xlsx':
    case 'xls':
    case 'xlsm':
    case 'xlsb':
    case 'ods':
    case 'numbers':
      return ExcelBrandIcon;
    case 'docx':
    case 'doc':
    case 'docm':
    case 'dotx':
    case 'odt':
    case 'rtf':
    case 'pages':
      return WordBrandIcon;
    case 'pptx':
    case 'ppt':
    case 'pptm':
    case 'odp':
    case 'key':
      return PowerPointBrandIcon;
    case 'pdf':
      return PdfBrandIcon;
    case 'csv':
    case 'tsv':
      return CsvBrandIcon;
    case 'one':
    case 'onetoc2':
      return OneNoteBrandIcon;
    case 'epub':
    case 'fb2':
    case 'mobi':
    case 'azw3':
    case 'djvu':
      return EbookBrandIcon;
    default:
      return null;
  }
}

/**
 * Smoothly animated terminal icon with breathing cursor bar and subtle prompt chevron nudge.
 */
export const AnimatedTerminalIcon = memo(function AnimatedTerminalIcon({
  size = 18,
  stroke = 1.9,
  className,
}: DocBrandIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className ? `devx-term-anim-icon ${className}` : 'devx-term-anim-icon'}
      style={{ flexShrink: 0 }}
      aria-hidden="true"
    >
      <rect x="2.5" y="4" width="19" height="16" rx="3.2" opacity="0.92" />
      <path className="devx-term-chevron" d="M7.2 9.4L10.4 12L7.2 14.6" />
      <line className="devx-term-cursor" x1="12.2" y1="15" x2="16.8" y2="15" />
    </svg>
  );
});
