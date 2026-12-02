// Iconos SVG propios en línea: trazo de 1,75 px sobre una cuadrícula de 24 px.

import type { SVGProps } from "react";

const PATHS = {
  home: <><path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" /></>,
  image: <><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><circle cx="9" cy="10" r="1.8" /><path d="m4 17 5-4.5 4 3.5 2.5-2 4.5 4" /></>,
  video: <><rect x="3" y="6" width="13" height="12" rx="3" /><path d="m16 10.5 5-3v9l-5-3" /></>,
  motion: <><circle cx="13" cy="4.8" r="1.8" /><path d="m9.5 21 2.2-5.5L9 12.5l2-4.5 3.5 2.5 3 .5" /><path d="m11.7 15.5 3.3 1.5.5 4" /><path d="M5 9.5h3M3.5 13h3.5" /></>,
  swap: <><circle cx="8" cy="8" r="3" /><path d="M3 19c.6-3 2.6-5 5-5s4.4 2 5 5" /><path d="M15 6h6m0 0-2.5-2.5M21 6l-2.5 2.5M21 16h-6m0 0 2.5-2.5M15 16l2.5 2.5" /></>,
  editImage: <><path d="M14 4.5H6.5a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V11" /><path d="m4 17.5 4.5-4 3.5 3" /><path d="m13.5 11.5 6.8-6.8a1.6 1.6 0 0 1 2.2 2.3l-6.7 6.7-3 .8z" /></>,
  editVideo: <><path d="M3.5 7.5a3 3 0 0 1 3-3h7a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-7a3 3 0 0 1-3-3z" /><path d="m16.5 10.5 4.5-2.5v8l-4.5-2.5" /><path d="M7.5 15.5 12.8 10" /><path d="m7.5 15.5.4-2" /></>,
  library: <><rect x="3.5" y="3.5" width="7.5" height="9" rx="2" /><rect x="13" y="3.5" width="7.5" height="5.5" rx="2" /><rect x="3.5" y="14.5" width="7.5" height="6" rx="2" /><rect x="13" y="11" width="7.5" height="9.5" rx="2" /></>,
  character: <><circle cx="12" cy="8.5" r="4" /><path d="M4.5 20.5c1-4 3.9-6 7.5-6s6.5 2 7.5 6" /></>,
  folder: <><path d="M3.5 7a2.5 2.5 0 0 1 2.5-2.5h3.6l2 2.2H18A2.5 2.5 0 0 1 20.5 9.2V17A2.5 2.5 0 0 1 18 19.5H6A2.5 2.5 0 0 1 3.5 17z" /></>,
  chip: <><rect x="6" y="6" width="12" height="12" rx="2.5" /><rect x="9.5" y="9.5" width="5" height="5" rx="1" /><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" /></>,
  queue: <><path d="M4 6h11M4 12h8M4 18h11" /><path d="m17 10 4 2-4 2z" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" /></>,
  chevronLeft: <><path d="m14.5 6-6 6 6 6" /></>,
  chevronRight: <><path d="m9.5 6 6 6-6 6" /></>,
  chevronDown: <><path d="m6 9.5 6 6 6-6" /></>,
  sidebar: <><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M9.5 4.5v15" /></>,
  play: <><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none" /></>,
  pause: <><rect x="6.5" y="5.5" width="3.8" height="13" rx="1" fill="currentColor" stroke="none" /><rect x="13.7" y="5.5" width="3.8" height="13" rx="1" fill="currentColor" stroke="none" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  close: <><path d="m6 6 12 12M18 6 6 18" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>,
  download: <><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5" /><path d="M4.5 16.5v1.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-1.5" /></>,
  star: <><path d="m12 3.8 2.5 5.1 5.6.8-4 4 1 5.6-5.1-2.7-5 2.7 1-5.6-4.1-4 5.6-.8z" /></>,
  starFilled: <><path d="m12 3.8 2.5 5.1 5.6.8-4 4 1 5.6-5.1-2.7-5 2.7 1-5.6-4.1-4 5.6-.8z" fill="currentColor" /></>,
  trash: <><path d="M4.5 7h15M9.5 7V5a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 5v2M6.5 7l.8 11.5a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9L17.5 7" /></>,
  refresh: <><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" /><path d="M19.5 4.5v4h-4" /></>,
  pencil: <><path d="m14.5 5.5 4 4M4.5 19.5l1-4.5L16 4.5a2.1 2.1 0 0 1 3 3L8.5 18z" /></>,
  arrowRight: <><path d="M5 12h14m0 0-5.5-5.5M19 12l-5.5 5.5" /></>,
  upload: <><path d="M12 15.5V4.5m0 0L7.5 9M12 4.5 16.5 9" /><path d="M4.5 15v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3" /></>,
  check: <><path d="m5 12.5 4.5 4.5L19 7.5" /></>,
  alert: <><path d="M12 4 2.8 19.5h18.4z" /><path d="M12 10v4.2M12 16.8v.2" /></>,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.5M12 7.8v.2" /></>,
  move: <><path d="M3.5 7a2.5 2.5 0 0 1 2.5-2.5h3.6l2 2.2H18A2.5 2.5 0 0 1 20.5 9.2V17A2.5 2.5 0 0 1 18 19.5H6A2.5 2.5 0 0 1 3.5 17z" /><path d="M9 13h6m0 0-2.5-2.5M15 13l-2.5 2.5" /></>,
  external: <><path d="M13.5 4.5h6v6M19.5 4.5 11 13M17 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h4" /></>,
  sparkles: <><path d="M10 3.5 11.6 8 16 9.5 11.6 11 10 15.5 8.4 11 4 9.5 8.4 8z" /><path d="M17.5 13.5 18.3 16l2.2.8-2.2.8-.8 2.4-.8-2.4-2.2-.8 2.2-.8z" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  stop: <><rect x="6.5" y="6.5" width="11" height="11" rx="2" /></>,
  menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
  compare: <><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M12 2.5v19" /><path d="m8 10-2 2 2 2M16 10l2 2-2 2" /></>,
  layers: <><path d="m12 4 8.5 4.5L12 13 3.5 8.5z" /><path d="m3.5 12.5 8.5 4.5 8.5-4.5M3.5 16.5 12 21l8.5-4.5" /></>,
  drive: <><rect x="3.5" y="13" width="17" height="6.5" rx="2" /><path d="M5.5 13 8 5.5h8l2.5 7.5" /><path d="M16.5 16.3h.1" /></>,
  power: <><path d="M12 3.5v7.5" /><path d="M7 6.5a7.5 7.5 0 1 0 10 0" /></>,
  globe: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5s1-5.9 3.5-8.5z" /></>,
  shield: <><path d="M12 3.5 19 6v5.5c0 4.4-3 7.7-7 9-4-1.3-7-4.6-7-9V6z" /></>,
  heart: <><path d="M12 19.5s-7.5-4.4-7.5-10A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 7.5 2.5c0 5.6-7.5 10-7.5 10z" /></>,
  wand: <><path d="m4 20 10.5-10.5M13 5.5l1-2.5 1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1zM18 12l.6-1.5.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6z" /></>,
  users: <><circle cx="9" cy="8.5" r="3.5" /><path d="M2.5 19.5c.8-3.4 3.3-5.3 6.5-5.3s5.7 1.9 6.5 5.3" /><path d="M15.5 5.3a3.3 3.3 0 0 1 0 6.4M17.5 14.6c2 .7 3.4 2.4 4 4.9" /></>,
  logout: <><path d="M14 4.5h3.5a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H14" /><path d="M10 12H3.5m0 0L7 8.5M3.5 12 7 15.5" /></>,
  key: <><circle cx="8" cy="15" r="4" /><path d="m10.8 12.2 8.7-8.7M16.5 6.5l2.5 2.5M14 9l2 2" /></>,
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20, ...rest }: { name: IconName; size?: number } & Omit<SVGProps<SVGSVGElement>, "name">) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}
    >
      {PATHS[name]}
    </svg>
  );
}

export function BrandMark({ size = 32 }: { size?: number }) {
  // Marca oficial (public/brand/nexusjutsu-mark.svg) servida como archivo estático.
  return <img src="/brand/nexusjutsu-mark.svg" width={size} height={size} alt="" aria-hidden="true" className="brand-mark" />;
}
