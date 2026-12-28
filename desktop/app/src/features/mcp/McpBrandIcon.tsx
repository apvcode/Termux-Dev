import { IconPlug } from '@tabler/icons-react';

export function McpBrandIcon({ id, size = 20 }: { id: string; size?: number }) {
  const key = id.trim().toLowerCase();

  if (key.includes('notion')) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.98-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466l1.823 1.447z"
          fill="#FFFFFF"
        />
        <path
          d="M5.252 6.26v13.736c0 .747.373 1.027 1.214.98l14.523-.84c.841-.046.934-.56.934-1.167V5.327c0-.606-.233-.933-.747-.886l-15.177.887c-.56.046-.747.326-.747.933zm14.337.747c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952l1.448.327s0 .84-1.168.84l-3.22.186c-.094-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.456-.233 4.764 7.279v-6.44l-1.215-.14c-.093-.514.28-.887.747-.933l3.222-.187z"
          fill="#FFFFFF"
        />
        <path
          d="M17.21 8.85l-2.35.14v6.44L10.1 8.15l-2.1.14v7.99l1.4.25v.1l-2.5.14v-.2l.7-.2V9.85l-.8-.1v-.2l3.1-.2 4.6 7.1V9.7l-.9-.1v-.2l3.61-.22v-.33z"
          fill="#191919"
          opacity="0.2"
        />
      </svg>
    );
  }

  if (key.includes('linear')) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M2.886 14.075a9.18 9.18 0 0 0 7.04 7.039l-7.04-7.04zm-.435-2.616 10.09 10.09a9.22 9.22 0 0 0 1.482-.307L2.758 9.977a9.2 9.2 0 0 0-.307 1.482zm1.124-3.44 12.406 12.406a9.2 9.2 0 0 0 1.158-.687L4.262 6.86a9.2 9.2 0 0 0-.687 1.158zm1.93-2.502 12.978 12.978a9.16 9.16 0 0 0 .935-.935L6.44 4.582a9.16 9.16 0 0 0-.935.935zM12 2.8a9.2 9.2 0 0 0-4.33 1.08l12.45 12.45A9.2 9.2 0 0 0 12 2.8z"
          fill="#5E6AD2"
        />
      </svg>
    );
  }

  if (key.includes('figma')) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M8.5 2h3.5v7H8.5a3.5 3.5 0 0 1 0-7z" fill="#F24E1E" />
        <path d="M12 2h3.5a3.5 3.5 0 0 1 0 7H12V2z" fill="#FF7262" />
        <path d="M12 12.5a3.5 3.5 0 1 1 7 0 3.5 3.5 0 0 1-7 0z" fill="#1ABCFE" />
        <path d="M5 12.5A3.5 3.5 0 0 1 8.5 9H12v7H8.5A3.5 3.5 0 0 1 5 12.5z" fill="#A259FF" />
        <path d="M5 19.5A3.5 3.5 0 0 1 8.5 16H12v3.5a3.5 3.5 0 0 1-7 0z" fill="#0ACF83" />
      </svg>
    );
  }

  if (key.includes('supabase')) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M13.5 21.3c-.56.71-1.7.32-1.7-.59V13.8h7.56c1.03 0 1.6 1.19.95 1.99L13.5 21.3z"
          fill="#3ECF8E"
        />
        <path
          d="M10.5 2.7c.56-.71 1.7-.32 1.7.59v6.91H4.64c-1.03 0-1.6-1.19-.95-1.99L10.5 2.7z"
          fill="#249361"
        />
        <path
          d="M10.5 2.7c.56-.71 1.7-.32 1.7.59V13.8H4.64c-1.03 0-1.6-1.19-.95-1.99L10.5 2.7z"
          fill="#3ECF8E"
          opacity="0.7"
        />
      </svg>
    );
  }

  if (key.includes('cloudflare')) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M17.3 17.5H6.1a3.1 3.1 0 0 1-.4-6.17 4.4 4.4 0 0 1 8.48-1.45 2.8 2.8 0 0 1 3.92 2.9 2.4 2.4 0 0 1-.8 4.72z"
          fill="#F38020"
        />
        <path
          d="M18.9 11.4c-.3 0-.6.05-.88.14a3.1 3.1 0 0 1 .28 1.26c0 .15-.01.3-.03.44l-.05.28h1.58a1.9 1.9 0 0 0 .14-.7 1.95 1.95 0 0 0-1.04-1.42z"
          fill="#FAAE40"
        />
        <path
          d="M16.5 17.5h3.1a2.4 2.4 0 0 0 .3-4.78 2.4 2.4 0 0 0-2.6 1.02 2.35 2.35 0 0 0-.8 3.76z"
          fill="#FAAE40"
        />
      </svg>
    );
  }

  if (key.includes('stripe')) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="#635BFF" />
        <path
          d="M11.6 9.8c0-.72.6-1.02 1.56-1.02 1.39 0 3.15.42 4.54 1.18V5.95A12.1 12.1 0 0 0 13.16 5C9.5 5 7.05 6.91 7.05 10.1c0 4.98 6.85 4.18 6.85 6.33 0 .86-.75 1.14-1.79 1.14-1.55 0-3.53-.64-5.1-1.5v4.06A12.9 12.9 0 0 0 12.11 21c3.75 0 6.34-1.85 6.34-5.08-.02-5.38-6.85-4.43-6.85-6.12z"
          fill="#FFFFFF"
          transform="translate(0 0) scale(0.76) translate(3.8 3.2)"
        />
      </svg>
    );
  }

  if (key.includes('github')) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#FFFFFF"
          fillRule="evenodd"
          clipRule="evenodd"
          d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0 0 22 12.017C22 6.484 17.522 2 12 2z"
        />
      </svg>
    );
  }

  if (key.includes('context7')) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="#059669" />
        <path
          d="M7 9.5h10M7 13h7M14.2 15.8l2.5-5.3"
          stroke="#ECFDF5"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle cx="16.9" cy="15.8" r="1.1" fill="#A7F3D0" />
      </svg>
    );
  }

  if (key.includes('brave')) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M12 2l7.5 2.7L20 11c-.4 4.2-3.4 8.2-8 11-4.6-2.8-7.6-6.8-8-11l.5-6.3L12 2z"
          fill="#FB542B"
        />
        <path
          d="M12 5.3l4.6 1.5.4 3.8L15 12.2l1.2 2.7-4.2 3.4-4.2-3.4L9 12.2 7 10.6l.4-3.8L12 5.3z"
          fill="#FFFFFF"
          opacity="0.92"
        />
        <path
          d="M10.4 10.3l1.6 1.4 1.6-1.4-.4 3.3-1.2 1-1.2-1-.4-3.3z"
          fill="#FB542B"
        />
      </svg>
    );
  }

  if (key.includes('blender')) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M12.1 5.2a1.1 1.1 0 0 1 1.56 0l5.05 4.95a5.6 5.6 0 1 1-8.76 6.84L4.2 19.3a1.1 1.1 0 0 1-.82-2.04l4.64-1.88a5.6 5.6 0 0 1-.02-1.88H3.4a1.1 1.1 0 0 1 0-2.2h6.06l2.64-2.6-1.92-1.9a1.1 1.1 0 0 1 1.54-1.58l.38-.02z"
          fill="#EA7600"
        />
        <circle cx="14.2" cy="14" r="3.4" fill="#FFFFFF" />
        <circle cx="14.2" cy="14" r="2.1" fill="#265787" />
      </svg>
    );
  }

  if (key.includes('playwright')) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M3 6.5c0-.7.6-1.2 1.3-1.1 2.7.5 5.4.5 8.1 0 .7-.1 1.3.4 1.3 1.1v4.2c0 3.4-2.2 6.3-5.35 6.8C5.2 17 3 14.1 3 10.7V6.5z"
          fill="#E2574C"
        />
        <path
          d="M5.7 10.1a1.1 1.1 0 1 1 2.2 0M9.3 10.1a1.1 1.1 0 1 1 2.2 0"
          stroke="#FFFFFF"
          strokeWidth="1.2"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M10.3 8.5c0-.7.6-1.2 1.3-1.1 2.7.5 5.4.5 8.1 0 .7-.1 1.3.4 1.3 1.1v4.2c0 3.4-2.2 6.3-5.35 6.8-3.15-.5-5.35-3.4-5.35-6.8V8.5z"
          fill="#2EAD33"
        />
        <path
          d="M13 12.1a1.1 1.1 0 0 1 2.2 0M16.6 12.1a1.1 1.1 0 0 1 2.2 0M13.6 15.1c1 .9 3.1.9 4.1 0"
          stroke="#FFFFFF"
          strokeWidth="1.2"
          strokeLinecap="round"
          fill="none"
        />
      </svg>
    );
  }

  if (key.includes('chrome')) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 2a10 10 0 0 1 8.66 5H12a5 5 0 0 0-4.33 2.5L4.34 5.01A9.97 9.97 0 0 1 12 2z" fill="#EA4335" />
        <path d="M20.66 7A10 10 0 0 1 12 22l4.33-7.5A5 5 0 0 0 12 7h8.66z" fill="#FBBC05" />
        <path d="M12 22A10 10 0 0 1 4.34 5.01L7.67 9.5a5 5 0 0 0 8.66 5L12 22z" fill="#34A853" />
        <circle cx="12" cy="12" r="4.6" fill="#FFFFFF" />
        <circle cx="12" cy="12" r="3.5" fill="#4285F4" />
      </svg>
    );
  }

  if (key.includes('filesystem') || key === 'fs') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H9l2 2.2h7.5A2.5 2.5 0 0 1 21 8.7v2H3v-4.2z" fill="#F59E0B" />
        <path d="M3 9.2h18v8.3a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5V9.2z" fill="#FBBF24" />
      </svg>
    );
  }

  if (key.includes('postgres')) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <ellipse cx="12" cy="6.2" rx="7.5" ry="3.2" fill="#4A90C2" />
        <path
          d="M4.5 6.2v5.4c0 1.77 3.36 3.2 7.5 3.2s7.5-1.43 7.5-3.2V6.2c0 1.77-3.36 3.2-7.5 3.2S4.5 7.97 4.5 6.2z"
          fill="#336791"
        />
        <path
          d="M4.5 11.6V17c0 1.77 3.36 3.2 7.5 3.2s7.5-1.43 7.5-3.2v-5.4c0 1.77-3.36 3.2-7.5 3.2s-7.5-1.43-7.5-3.2z"
          fill="#265073"
        />
        <ellipse cx="12" cy="6.2" rx="5.1" ry="1.8" fill="#89BCE0" opacity="0.55" />
      </svg>
    );
  }

  if (key.includes('memory')) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M6.5 7.5L12 4.5l5.5 3L19 13l-3.5 6h-7L5 13l1.5-5.5z"
          fill="#A855F7"
          fillOpacity="0.22"
          stroke="#A855F7"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path
          d="M6.5 7.5l5.5 5 5.5-5M12 4.5v8M12 12.5l-3.5 6.5M12 12.5l3.5 6.5"
          stroke="#C084FC"
          strokeWidth="1.35"
          strokeLinecap="round"
        />
        <circle cx="12" cy="4.5" r="1.7" fill="#E9D5FF" />
        <circle cx="6.5" cy="7.5" r="1.6" fill="#C084FC" />
        <circle cx="17.5" cy="7.5" r="1.6" fill="#C084FC" />
        <circle cx="12" cy="12.5" r="2" fill="#A855F7" />
        <circle cx="8.5" cy="19" r="1.5" fill="#C084FC" />
        <circle cx="15.5" cy="19" r="1.5" fill="#C084FC" />
      </svg>
    );
  }

  if (key.includes('unity')) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 2.5L20 7v10l-8 4.5L4 17V7l8-4.5z" fill="#E5E7EB" fillOpacity="0.16" stroke="#FFFFFF" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M12 12l8-5M12 12L4 7M12 12v9.5" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }

  return <IconPlug size={size} stroke={1.65} />;
}
