/** Deep Work's own icons: 2px rounded strokes on a 20px grid. */
const paths = {
  plus: 'M10 4v12M4 10h12',
  search: 'M9 3.5a5.5 5.5 0 1 1 0 11a5.5 5.5 0 0 1 0-11zM13 13l4 4',
  inbox: 'M3.5 11.5 5.5 4h9l2 7.5V16h-13zM3.5 11.5H7l1 2h4l1-2h3.5',
  today: 'M10 6.5a3.5 3.5 0 1 1 0 7a3.5 3.5 0 0 1 0-7zM10 2v1.5M10 16.5V18M2 10h1.5M16.5 10H18M4.5 4.5l1 1M14.5 14.5l1 1M4.5 15.5l1-1M14.5 5.5l1-1',
  upcoming: 'M3.5 5h13v11.5h-13zM3.5 8.5h13M7 3v3M13 3v3',
  filter: 'M3.5 4.5h13L12 10v6l-4-2v-4z',
  log: 'M4 16.5v-5M8 16.5v-9M12 16.5v-7M16 16.5v-13',
  someday: 'M5.5 3.5h9M5.5 16.5h9M6.5 3.5c0 4 7 4 7 0M6.5 16.5c0-4 7-4 7 0M10 9.5v1',
  menu: 'M3.5 5.5h13M3.5 10h13M3.5 14.5h13',
  more: 'M5 10h.01M10 10h.01M15 10h.01',
  check: 'm5 10.5 3.2 3.2L15 6.5',
  chevron: 'm7.5 5 5 5-5 5',
  down: 'm5 7.5 5 5 5-5',
  focus: 'M10 3a7 7 0 1 1 0 14a7 7 0 0 1 0-14zM10 8a2 2 0 1 1 0 4a2 2 0 0 1 0-4z',
  repeat: 'M5 7.5h8.5a2.5 2.5 0 0 1 2.5 2.5M7 5 4.5 7.5 7 10M15 12.5H6.5A2.5 2.5 0 0 1 4 10M13 15l2.500-2.500L13 10',
  comment: 'M4 4.500h12v9H9l-3.500 3v-3H4z',
  tree: 'M6 4v9.500a1.500 1.500 0 0 0 1.500 1.500H11M6 8.500h5M13 7h3v3h-3zM13 13.500h3v3h-3z',
  x: 'M5.500 5.500l9 9M14.500 5.500l-9 9',
  trash: 'M4.500 6h11M8 6V4h4v2M6 6l.7 10.500h6.600L14 6',
  settings: 'M4 6h7M15 6h1M4 14h1M9 14h7M13 4v4M7 12v4',
  sync: 'M15.500 8a6 6 0 0 0-11-1M4.500 12a6 6 0 0 0 11 1M4.500 3.500V7H8M15.500 16.500V13H12',
  flag: 'M5 17V3.500h9.500l-2 3.500 2 3.500H5',
  calendar: 'M3.500 5h13v11.500h-13zM3.500 8.500h13M7 3v3M13 3v3',
  tag: 'M3.500 3.500H10l6.500 6.500-6.500 6.500L3.500 10zM7 7h.01',
  star: 'm10 3 2.100 4.400 4.900.6-3.600 3.400 1 4.800L10 13.800l-4.400 2.400 1-4.800L3 8l4.900-.6z',
  open: 'M11 4h5v5M16 4l-7 7M14 12v4H4V6h4',
  broom: 'M13 3 9.500 9M6 9.500l7 3.500-1.500 4-8-2.500z',
};

export type IconName = keyof typeof paths;

export const Icon = ({ name, size = 18, fill = false }: { name: IconName; size?: number; fill?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill={fill ? 'currentColor' : 'none'} stroke="currentColor"
    strokeWidth={name === 'more' ? 2.8 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>
);

/** Four squares, one amber: the Deep Work mark. */
export const Mark = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <rect width="32" height="32" rx="8" fill="#2B46C9" />
    <rect x="7" y="7" width="8" height="8" rx="2" fill="#fff" />
    <rect x="17" y="7" width="8" height="8" rx="2" fill="#fff" />
    <rect x="7" y="17" width="8" height="8" rx="2" fill="#fff" />
    <rect x="17" y="17" width="8" height="8" rx="2" fill="#FFD166" />
  </svg>
);
