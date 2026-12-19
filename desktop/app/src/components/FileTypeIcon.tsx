import { memo, type ComponentType, type ReactNode } from 'react';
import {
  ArchiveBrandIcon,
  CsvBrandIcon,
  EbookBrandIcon,
  ExcelBrandIcon,
  OneNoteBrandIcon,
  PdfBrandIcon,
  PowerPointBrandIcon,
  WordBrandIcon,
  type DocBrandIconProps,
} from './DocBrandIcons';
import { FILE_EXT_TO_ICON, FILE_TYPE_ICONS } from './fileTypeIconData';

const BRAND_ICON_EXTS: Record<string, ComponentType<DocBrandIconProps>> = {
  doc: WordBrandIcon,
  docx: WordBrandIcon,
  docm: WordBrandIcon,
  dotx: WordBrandIcon,
  odt: WordBrandIcon,
  rtf: WordBrandIcon,
  pages: WordBrandIcon,
  xls: ExcelBrandIcon,
  xlsx: ExcelBrandIcon,
  xlsm: ExcelBrandIcon,
  xlsb: ExcelBrandIcon,
  ods: ExcelBrandIcon,
  numbers: ExcelBrandIcon,
  ppt: PowerPointBrandIcon,
  pptx: PowerPointBrandIcon,
  pptm: PowerPointBrandIcon,
  odp: PowerPointBrandIcon,
  key: PowerPointBrandIcon,
  pdf: PdfBrandIcon,
  csv: CsvBrandIcon,
  tsv: CsvBrandIcon,
  one: OneNoteBrandIcon,
  onetoc2: OneNoteBrandIcon,
  epub: EbookBrandIcon,
  fb2: EbookBrandIcon,
  mobi: EbookBrandIcon,
  azw3: EbookBrandIcon,
  djvu: EbookBrandIcon,
  zip: ArchiveBrandIcon,
  '7z': ArchiveBrandIcon,
  rar: ArchiveBrandIcon,
  tar: ArchiveBrandIcon,
  gz: ArchiveBrandIcon,
  tgz: ArchiveBrandIcon,
  bz2: ArchiveBrandIcon,
  xz: ArchiveBrandIcon,
};

export function getFileIconKey(fileName: string): string {
  const base = (fileName.split(/[\\/]/).pop() ?? fileName).trim();
  const dot = base.lastIndexOf('.');
  const ext = dot >= 0 ? base.slice(dot + 1).toLowerCase() : base.toLowerCase();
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

type ColoredGlyph = (sw: number) => ReactNode;

const GLYPH_BUILDERS: Record<string, ColoredGlyph> = {
  ts: (sw) => (
    <>
      <path d="M4.5 7.5h7.5M8.25 7.5v10.5" stroke="#3178C6" strokeWidth={Math.max(sw, 2.2)} />
      <path
        d="M19.2 9.4c-.7-.9-1.9-1.4-3.1-1.4-1.7 0-2.9.9-2.9 2.2 0 1.5 1.3 2.1 3.1 2.6 1.8.5 3.1 1.1 3.1 2.8 0 1.6-1.4 2.6-3.3 2.6-1.5 0-2.8-.6-3.6-1.6"
        stroke="#3178C6"
        strokeWidth={Math.max(sw, 2.2)}
      />
    </>
  ),
  react: () => (
    <>
      <circle cx="12" cy="12" r="2.1" fill="#61DAFB" />
      <ellipse cx="12" cy="12" rx="9.5" ry="3.8" stroke="#61DAFB" strokeWidth="1.55" />
      <ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(60 12 12)" stroke="#61DAFB" strokeWidth="1.55" />
      <ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(120 12 12)" stroke="#61DAFB" strokeWidth="1.55" />
    </>
  ),
  js: (sw) => (
    <>
      <path
        d="M9.5 7.5v7.8c0 1.6-.9 2.7-2.6 2.7-1.1 0-2-.5-2.5-1.3"
        stroke="#F7DF1E"
        strokeWidth={Math.max(sw, 2.2)}
      />
      <path
        d="M19.2 9.4c-.7-.9-1.9-1.4-3.1-1.4-1.7 0-2.9.9-2.9 2.2 0 1.5 1.3 2.1 3.1 2.6 1.8.5 3.1 1.1 3.1 2.8 0 1.6-1.4 2.6-3.3 2.6-1.5 0-2.8-.6-3.6-1.6"
        stroke="#F7DF1E"
        strokeWidth={Math.max(sw, 2.2)}
      />
    </>
  ),
  python: () => (
    <>
      <path
        d="M11.9 3.2c-3.4 0-3.2 1.5-3.2 1.5v2.2h3.4v.8H7.2c-1.8 0-3.4 1.1-3.4 4.1s1.4 4.2 3.4 4.2h1.3v-2.1c0-1.5 1.3-2.9 2.9-2.9h3.9c1.2 0 2.2-1 2.2-2.2V5.4c0-1.3-1.1-2.2-5.6-2.2z"
        fill="#3776AB"
      />
      <circle cx="9.9" cy="5.2" r="0.85" fill="#FFFFFF" />
      <path
        d="M12.1 20.8c3.4 0 3.2-1.5 3.2-1.5v-2.2h-3.4v-.8h4.9c1.8 0 3.4-1.1 3.4-4.1s-1.4-4.2-3.4-4.2h-1.3v2.1c0 1.5-1.3 2.9-2.9 2.9H8.7c-1.2 0-2.2 1-2.2 2.2v3.4c0 1.3 1.1 2.2 5.6 2.2z"
        fill="#FFD43B"
      />
      <circle cx="14.1" cy="18.8" r="0.85" fill="#1F2937" />
    </>
  ),
  rust: (sw) => (
    <>
      <circle cx="12" cy="12" r="7.5" stroke="#DE6E3C" strokeWidth={sw} />
      <path
        d="M12 2.8v2.2M12 19v2.2M2.8 12H5M19 12h2.2M5.5 5.5l1.6 1.6M16.9 16.9l1.6 1.6M18.5 5.5l-1.6 1.6M7.1 16.9l-1.6 1.6"
        stroke="#DE6E3C"
        strokeWidth={sw}
      />
      <path d="M9.5 15.5V8.8h3.3c1.3 0 2.2.8 2.2 1.9 0 1-.7 1.7-1.8 1.9l2 2.9M9.5 12.6h3" stroke="#DE6E3C" strokeWidth={sw} />
    </>
  ),
  shell: (sw) => (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="3" stroke="#4EAA25" strokeWidth={sw} />
      <path d="M7.5 9.5l3 2.5-3 2.5M12.5 15h4.5" stroke="#4EAA25" strokeWidth={sw} />
    </>
  ),
  batch: (sw) => (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="3" stroke="#5391FE" strokeWidth={sw} />
      <path d="M7.5 9.5l3 2.5-3 2.5M12.5 15h4.5" stroke="#5391FE" strokeWidth={sw} />
    </>
  ),
  markdown: (sw) => (
    <>
      <rect x="2.8" y="5" width="18.4" height="14" rx="2.5" stroke="#42A5F5" strokeWidth={sw} />
      <path d="M6.2 15V9l2.6 3.2L11.4 9v6M15.8 9v6m0 0l-2-2m2 2l2-2" stroke="#42A5F5" strokeWidth={sw} />
    </>
  ),
  json: (sw) => (
    <>
      <path
        d="M9.2 4.8C7.4 4.8 7 5.8 7 7.2v2.4c0 1.1-.6 1.9-1.8 2.4 1.2.5 1.8 1.3 1.8 2.4v2.4c0 1.4.4 2.4 2.2 2.4"
        stroke="#FBC02D"
        strokeWidth={Math.max(sw, 2.0)}
      />
      <path
        d="M14.8 4.8c1.8 0 2.2 1 2.2 2.4v2.4c0 1.1.6 1.9 1.8 2.4-1.2.5-1.8 1.3-1.8 2.4v2.4c0 1.4-.4 2.4-2.2 2.4"
        stroke="#FBC02D"
        strokeWidth={Math.max(sw, 2.0)}
      />
    </>
  ),
  css: (sw) => (
    <path
      d="M9.5 5l-2 14M16.5 5l-2 14M5.5 9.5h14M4.5 14.5h14"
      stroke="#42A5F5"
      strokeWidth={Math.max(sw, 2.1)}
    />
  ),
  sass: (sw) => (
    <path
      d="M9.5 5l-2 14M16.5 5l-2 14M5.5 9.5h14M4.5 14.5h14"
      stroke="#CD6799"
      strokeWidth={Math.max(sw, 2.1)}
    />
  ),
  html: (sw) => (
    <path
      d="M8.5 7.5L3.8 12l4.7 4.5M15.5 7.5l4.7 4.5-4.7 4.5M13.5 5.5l-3 13"
      stroke="#E44D26"
      strokeWidth={Math.max(sw, 2.0)}
    />
  ),
  image: (sw) => (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="3" stroke="#26A69A" strokeWidth={sw} />
      <circle cx="8.8" cy="9.2" r="1.4" fill="#26A69A" />
      <path d="M4.2 16.8l4.6-4.4 3.4 3.1 2.6-2.4 4.8 4.4" stroke="#26A69A" strokeWidth={sw} />
    </>
  ),
  svg: (sw) => (
    <>
      <path d="M5 17C5 9 19 15 19 7" stroke="#FFB13B" strokeWidth={sw} />
      <circle cx="5" cy="17" r="2.1" fill="#FFB13B" />
      <circle cx="19" cy="7" r="2.1" fill="#FFB13B" />
      <circle cx="12" cy="12" r="2" stroke="#FFB13B" strokeWidth={sw} fill="none" />
    </>
  ),
  yaml: (sw) => (
    <>
      <path d="M6.5 6l4 6v6M14.5 6l-4 6" stroke="#F06292" strokeWidth={Math.max(sw, 2.0)} />
      <circle cx="17.8" cy="16.5" r="1.4" fill="#F06292" />
      <path d="M17.8 6.5v6.5" stroke="#F06292" strokeWidth={Math.max(sw, 2.0)} />
    </>
  ),
  toml: (sw) => (
    <>
      <path d="M7.5 5.5H4.8v13h2.7M16.5 5.5h2.7v13h-2.7" stroke="#D97742" strokeWidth={Math.max(sw, 2.0)} />
      <path d="M9 9h6M12 9v7.5" stroke="#D97742" strokeWidth={Math.max(sw, 2.0)} />
    </>
  ),
  config: (sw) => (
    <>
      <circle cx="12" cy="12" r="3.2" stroke="#E6B422" strokeWidth={sw} />
      <path
        d="M12 4.2v2.1M12 17.7v2.1M4.2 12h2.1M17.7 12h2.1M6.5 6.5l1.5 1.5M16 16l1.5 1.5M17.5 6.5L16 8M8 16l-1.5 1.5"
        stroke="#E6B422"
        strokeWidth={sw}
      />
    </>
  ),
  go: (sw) => (
    <path
      d="M10.5 9.2A4.5 4.5 0 1 0 11 14.5H8.5M17 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"
      stroke="#00ADD8"
      strokeWidth={Math.max(sw, 2.1)}
    />
  ),
  c: (sw) => (
    <path
      d="M16.5 8.2a5.5 5.5 0 1 0 0 7.6"
      stroke="#5C6BC0"
      strokeWidth={Math.max(sw, 2.4)}
    />
  ),
  cpp: (sw) => (
    <>
      <path d="M11.5 8.2a5.2 5.2 0 1 0 0 7.6" stroke="#007ACC" strokeWidth={Math.max(sw, 2.2)} />
      <path d="M14.5 10.2v3.6M12.7 12h3.6M19.5 10.2v3.6M17.7 12h3.6" stroke="#007ACC" strokeWidth={sw} />
    </>
  ),
  java: (sw) => (
    <>
      <path d="M6.5 12.5h9a2 2 0 0 1 0 4h-1M6.5 12.5v2.2a4.3 4.3 0 0 0 8.6 0v-2.2" stroke="#F89820" strokeWidth={sw} />
      <path d="M5.5 19.5h11M9.5 9c-.8-1.2.8-2.2 0-3.5M13 9c-.8-1.2.8-2.2 0-3.5" stroke="#F89820" strokeWidth={sw} />
    </>
  ),
  kotlin: () => (
    <path d="M4.5 4.5h15l-7.5 7.5 7.5 7.5h-15V4.5z" fill="#A97BFF" />
  ),
  csharp: (sw) => (
    <>
      <path d="M12.5 8a5.2 5.2 0 1 0 0 8" stroke="#9B4F96" strokeWidth={Math.max(sw, 2.2)} />
      <path d="M16.2 8.8l-.8 6.4M19.2 8.8l-.8 6.4M14.6 10.8h5.8M14.2 13.4h5.8" stroke="#9B4F96" strokeWidth={sw} />
    </>
  ),
  swift: (sw) => (
    <path
      d="M18.8 16.5c-2.6 2.1-6.5 2.4-10.3.3C6.1 15.5 4.4 13.4 4 11.4c2.8 1.6 5.6 1.7 7.6 1-2.5-1.7-4.5-4.3-5.6-6.9 2.5 1.8 5.2 3.2 7.5 3.9-.7-1.6-.9-3.4-.5-5.1 3.7 3.1 6.3 7.5 5.8 12.2z"
      stroke="#F05138"
      strokeWidth={sw}
      fill="rgba(240, 81, 56, 0.18)"
    />
  ),
  ruby: (sw) => (
    <>
      <polygon points="7,5 17,5 20.5,9.8 12,19.5 3.5,9.8" stroke="#CC342D" strokeWidth={sw} fill="rgba(204, 52, 45, 0.16)" />
      <path d="M3.5 9.8h17M7 5l2.5 4.8L12 19.5l2.5-9.7L17 5" stroke="#CC342D" strokeWidth={Math.max(1.2, sw * 0.8)} />
    </>
  ),
  php: (sw) => (
    <>
      <ellipse cx="12" cy="12" rx="9.5" ry="5.5" stroke="#777BB4" strokeWidth={sw} />
      <path d="M7 14v-4h1.8a1.2 1.2 0 0 1 0 2.4H7M12 10v4M14.5 10v4M12 12h2.5M17 14v-4h1.6a1.2 1.2 0 0 1 0 2.4H17" stroke="#777BB4" strokeWidth={sw} />
    </>
  ),
  dart: (sw) => (
    <path
      d="M5 9l7-4.5 7 5v5.5L13 20l-6.5-3.2L5 9zM5 9l8 4.2L19 9.5"
      stroke="#0175C2"
      strokeWidth={sw}
      fill="rgba(1, 117, 194, 0.16)"
    />
  ),
  lua: (sw) => (
    <>
      <circle cx="11.5" cy="12.5" r="7" stroke="#5C7CFA" strokeWidth={sw} fill="rgba(92, 124, 250, 0.16)" />
      <circle cx="18.2" cy="5.8" r="2" fill="#5C7CFA" />
    </>
  ),
  vue: (sw) => (
    <>
      <path d="M3.5 5.5L12 20l8.5-14.5h-4L12 13.2 7.5 5.5h-4z" stroke="#42B883" strokeWidth={sw} />
      <path d="M7.5 5.5L12 13.2l4.5-7.7" stroke="#35495E" strokeWidth={sw} />
    </>
  ),
  svelte: (sw) => (
    <path
      d="M16.5 6.8a3.8 3.8 0 0 0-5.2-1.2L7.4 8.2a3.6 3.6 0 0 0 .2 6.1l6.4 3.4a3.6 3.6 0 0 1-5 1.3l-1.5-.9"
      stroke="#FF3E00"
      strokeWidth={Math.max(sw, 2.2)}
    />
  ),
  sql: (sw) => (
    <>
      <ellipse cx="12" cy="6.5" rx="7" ry="2.6" stroke="#FFCA28" strokeWidth={sw} />
      <path d="M5 6.5v11c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6v-11" stroke="#FFCA28" strokeWidth={sw} />
      <path d="M5 12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6" stroke="#FFCA28" strokeWidth={sw} />
    </>
  ),
  xml: (sw) => (
    <path
      d="M8.5 7.5L3.8 12l4.7 4.5M15.5 7.5l4.7 4.5-4.7 4.5M10.5 16.5l3-9"
      stroke="#FF7043"
      strokeWidth={Math.max(sw, 2.0)}
    />
  ),
  pdf: (sw) => (
    <>
      <path d="M14 3v4a1 1 0 0 0 1 1h4" stroke="#EF5350" strokeWidth={sw} />
      <path d="M5 12V5a2 2 0 0 1 2-2h7l5 5v4" stroke="#EF5350" strokeWidth={sw} />
      <path d="M5.5 20.5v-5.5h2a1.7 1.7 0 0 1 0 3.4h-2M11 15v5.5h1.8a2.2 2.2 0 0 0 0-4.4H11M17.2 20.5V15h2.6M17.2 17.8h2" stroke="#EF5350" strokeWidth={sw} />
    </>
  ),
  archive: (sw) => (
    <>
      <path d="M6 20.5a2 2 0 0 1-1-1.7V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2h-1" stroke="#FFA726" strokeWidth={sw} />
      <rect x="9.5" y="16.5" width="4" height="5" rx="1" stroke="#FFA726" strokeWidth={sw} />
      <path d="M11 6h-1M13 8h-1M11 10h-1M13 12h-1M11 14h-1" stroke="#FFA726" strokeWidth={sw} />
    </>
  ),
  audio: (sw) => (
    <>
      <circle cx="8" cy="17.5" r="2.6" stroke="#AB47BC" strokeWidth={sw} />
      <circle cx="17" cy="15.5" r="2.6" stroke="#AB47BC" strokeWidth={sw} />
      <path d="M10.6 17.5V6.5l9-2v11M10.6 10l9-2" stroke="#AB47BC" strokeWidth={sw} />
    </>
  ),
  video: (sw) => (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="3" stroke="#EC407A" strokeWidth={sw} />
      <polygon points="10,9 16,12 10,15" fill="#EC407A" />
    </>
  ),
  font: (sw) => (
    <path d="M6 18.5L11.5 5.5 17 18.5M8 14.5h7" stroke="#FF7043" strokeWidth={Math.max(sw, 2.0)} />
  ),
  text: (sw) => (
    <>
      <path d="M14 3v4a1 1 0 0 0 1 1h4" stroke="#90A4AE" strokeWidth={sw} />
      <path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2z" stroke="#90A4AE" strokeWidth={sw} />
      <path d="M8.5 12h7M8.5 16h5" stroke="#90A4AE" strokeWidth={sw} />
    </>
  ),
  lock: (sw) => (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2.5" stroke="#B0BEC5" strokeWidth={sw} />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" stroke="#B0BEC5" strokeWidth={sw} />
    </>
  ),
  diff: (sw) => (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" stroke="#3FB950" strokeWidth={sw} />
      <path d="M12 7.5v4M10 9.5h4M9.5 15.5h5" stroke="#3FB950" strokeWidth={sw} />
    </>
  ),
  docker: (sw) => (
    <>
      <path d="M3.5 13.5h15.5c-.5 3.6-3.2 5.8-7.4 5.8-4.5 0-7.5-2.2-8.1-5.8z" stroke="#2496ED" strokeWidth={sw} />
      <path d="M6.5 10.5h3v3h-3zM10 10.5h3v3h-3zM13.5 10.5h3v3h-3zM10 7.5h3v3h-3z" stroke="#2496ED" strokeWidth={sw} />
    </>
  ),
  makefile: (sw) => (
    <>
      <circle cx="12" cy="12" r="3" stroke="#E65100" strokeWidth={sw} />
      <path d="M4.5 17.5L9.5 12.5M14.5 9.5l4.2-4.2M6 6l12 12" stroke="#E65100" strokeWidth={sw} />
    </>
  ),
  git: (sw) => (
    <>
      <circle cx="7.5" cy="6.5" r="2" stroke="#F05032" strokeWidth={sw} />
      <circle cx="16.5" cy="9.5" r="2" stroke="#F05032" strokeWidth={sw} />
      <circle cx="7.5" cy="17.5" r="2" stroke="#F05032" strokeWidth={sw} />
      <path d="M7.5 8.5v7M9.5 16.5c3.5 0 7-1.2 7-5" stroke="#F05032" strokeWidth={sw} />
    </>
  ),
};

const SPECIAL_NAMES: Record<string, string> = {
  dockerfile: 'docker',
  'docker-compose.yml': 'docker',
  'docker-compose.yaml': 'docker',
  makefile: 'makefile',
  gnumakefile: 'makefile',
  'cmakelists.txt': 'makefile',
  '.gitignore': 'git',
  '.gitattributes': 'git',
  '.gitmodules': 'git',
  '.env': 'config',
  '.env.local': 'config',
  '.env.example': 'config',
  'cargo.lock': 'lock',
  'package-lock.json': 'lock',
  'yarn.lock': 'lock',
  'pnpm-lock.yaml': 'lock',
};

const EXT_TO_GLYPH: Record<string, string> = {
  ts: 'ts',
  mts: 'ts',
  cts: 'ts',
  tsx: 'react',
  jsx: 'react',
  js: 'js',
  mjs: 'js',
  cjs: 'js',
  py: 'python',
  pyw: 'python',
  pyi: 'python',
  ipynb: 'python',
  rs: 'rust',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  fish: 'shell',
  ksh: 'shell',
  bat: 'batch',
  cmd: 'batch',
  ps1: 'batch',
  psm1: 'batch',
  md: 'markdown',
  mdx: 'markdown',
  markdown: 'markdown',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  css: 'css',
  scss: 'sass',
  sass: 'sass',
  less: 'sass',
  html: 'html',
  htm: 'html',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  gif: 'image',
  bmp: 'image',
  ico: 'image',
  avif: 'image',
  svg: 'svg',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  ini: 'config',
  cfg: 'config',
  conf: 'config',
  env: 'config',
  properties: 'config',
  go: 'go',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  cs: 'csharp',
  swift: 'swift',
  rb: 'ruby',
  php: 'php',
  dart: 'dart',
  lua: 'lua',
  vue: 'vue',
  svelte: 'svelte',
  sql: 'sql',
  db: 'sql',
  sqlite: 'sql',
  sqlite3: 'sql',
  xml: 'xml',
  plist: 'xml',
  xhtml: 'xml',
  pdf: 'pdf',
  zip: 'archive',
  tar: 'archive',
  gz: 'archive',
  tgz: 'archive',
  '7z': 'archive',
  rar: 'archive',
  bz2: 'archive',
  xz: 'archive',
  mp3: 'audio',
  wav: 'audio',
  ogg: 'audio',
  flac: 'audio',
  m4a: 'audio',
  mp4: 'video',
  mkv: 'video',
  webm: 'video',
  mov: 'video',
  avi: 'video',
  ttf: 'font',
  otf: 'font',
  woff: 'font',
  woff2: 'font',
  txt: 'text',
  log: 'text',
  lock: 'lock',
  diff: 'diff',
  patch: 'diff',
};

function resolveGlyphId(fileName: string): string | null {
  const base = (fileName.split(/[\\/]/).pop() ?? fileName).trim().toLowerCase();
  if (!base) return null;
  if (SPECIAL_NAMES[base]) return SPECIAL_NAMES[base];
  if (base.startsWith('.env.')) return 'config';
  const dot = base.lastIndexOf('.');
  const ext = dot >= 0 ? base.slice(dot + 1) : base;
  // Preserve `.apk` fallback path shape (`<g transform="translate(`) with Android green tint
  if (ext === 'apk') return null;
  return EXT_TO_GLYPH[ext] ?? null;
}

export const FileTypeIcon = memo(function FileTypeIcon({
  name,
  size = 24,
  strokeWidth = 1.85,
  className,
}: FileTypeIconProps) {
  const base = (name.split(/[\\/]/).pop() ?? name).trim().toLowerCase();
  const dot = base.lastIndexOf('.');
  const ext = dot >= 0 ? base.slice(dot + 1) : base;
  const BrandIcon = BRAND_ICON_EXTS[ext];
  if (BrandIcon) {
    return <BrandIcon size={size} stroke={strokeWidth} className={className} />;
  }

  const glyphId = resolveGlyphId(name);
  if (glyphId && GLYPH_BUILDERS[glyphId]) {
    return (
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        fill="none"
        stroke="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        style={{ flexShrink: 0 }}
        aria-hidden="true"
      >
        {GLYPH_BUILDERS[glyphId](strokeWidth)}
      </svg>
    );
  }

  const key = getFileIconKey(name);
  const paths = FILE_TYPE_ICONS[key] ?? FILE_TYPE_ICONS.ft_unknown ?? [];
  const strokeColor = key === 'ft_apk' ? '#3DDC84' : '#94A3B8';

  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke={strokeColor}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={{ flexShrink: 0 }}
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
