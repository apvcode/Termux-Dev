import { memo } from 'react';
import { FILE_EXT_TO_ICON, FILE_TYPE_ICONS } from './fileTypeIconData';

export function getFileIconKey(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const ext = dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : fileName.toLowerCase();
  const key = FILE_EXT_TO_ICON[ext];
  if (key && FILE_TYPE_ICONS[key]) return key;
  return 'ft_unknown';
}

interface FileTypeIconProps {
  name: string;
  size?: number;
  strokeWidth?: number;
  className?: string;
}

export const FileTypeIcon = memo(function FileTypeIcon({
  name,
  size = 24,
  strokeWidth = 1.85,
  className,
}: FileTypeIconProps) {
  const key = getFileIconKey(name);
  const paths = FILE_TYPE_ICONS[key] ?? FILE_TYPE_ICONS.ft_unknown ?? [];

  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {paths.map((p, idx) =>
        p.tx || p.ty ? (
          <g key={idx} transform={`translate(${p.tx ?? 0}, ${p.ty ?? 0})`}>
            <path d={p.d} />
          </g>
        ) : (
          <path key={idx} d={p.d} />
        ),
      )}
    </svg>
  );
});
