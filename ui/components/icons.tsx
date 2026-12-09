import type { ReactNode } from 'react';
const shapes: Record<string, ReactNode> = {
  'chevron-up': <path d="m6 15 6-6 6 6" />,
  'chevron-down': <path d="m6 9 6 6 6-6" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="5.5" />
      <path d="m14.5 14.5 4.5 4.5" />
    </>
  ),
  connections: (
    <>
      <path d="M8 11 16 6M8 13l8 5" />
      <circle cx="5" cy="12" r="3" />
      <circle cx="19" cy="5" r="3" />
      <circle cx="19" cy="19" r="3" />
    </>
  ),
  settings: (
    <>
      <path d="M10 2.5h4l.7 3 1.6.9 3-.9 2 3.5-2.3 2.1v1.8l2.3 2.1-2 3.5-3-.9-1.6.9-.7 3h-4l-.7-3-1.6-.9-3 .9-2-3.5 2.3-2.1v-1.8L2.7 9l2-3.5 3 .9 1.6-.9Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
    </>
  ),
  moon: <path d="M20.9 13.4A9 9 0 0 1 10.6 3.1a9 9 0 1 0 10.3 10.3Z" />,
  ssh: (
    <>
      <rect x="3" y="5" width="18" height="15" rx="2" />
      <path d="m7 10 3 2-3 2m6 0h4M9 5V3m6 2V3" />
    </>
  ),
  telnet: (
    <>
      <rect x="2" y="4" width="20" height="14" rx="2" />
      <path d="m6 9 3 2-3 2m6 0h3M8 21h8m-4-3v3" />
    </>
  ),
  serial: (
    <>
      <path d="M5 7h14l-2 10H7L5 7ZM9 7V4m6 3V4M9 17v3m6-3v3" />
      <circle cx="9" cy="11" r=".6" />
      <circle cx="12" cy="11" r=".6" />
      <circle cx="15" cy="11" r=".6" />
      <circle cx="10.5" cy="14" r=".6" />
      <circle cx="13.5" cy="14" r=".6" />
    </>
  ),
  folder: (
    <>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
    </>
  ),
  sftp: (
    <>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
      <path d="M9 17v-6m-2 2 2-2 2 2m4-2v6m-2-2 2 2 2-2" />
    </>
  ),
  'folder-add': (
    <>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
      <path d="M12 14h6m-3-3v6" />
    </>
  ),
  file: (
    <>
      <path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" />
      <path d="M14 3v5h5" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6m4-6v6" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 11a8 8 0 0 0-15-4L4 9m0-5v5h5M4 13a8 8 0 0 0 15 4l1-2m0 5v-5h-5" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  'eye-off': (
    <>
      <path d="M3 3l18 18M10.5 6.1c.5-.1 1-.1 1.5-.1 6 0 9.5 6 9.5 6a16 16 0 0 1-2.4 2.9M6.3 8.1A16 16 0 0 0 2.5 12s3.5 6 9.5 6c1.4 0 2.7-.3 3.8-.9M10 10a2.8 2.8 0 0 0 4 4" />
    </>
  )
};
export function Icon({ name, className = '' }: { name: string; className?: string }) {
  return (
    <svg className={'icon ' + className} viewBox="0 0 24 24" aria-hidden="true">
      {shapes[name]}
    </svg>
  );
}
