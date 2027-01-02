import type {ReactNode} from 'react';

// System controls share one 24-unit stroke grid. Geometry tools, object glyphs
// and mathematical status badges keep their own palettes.
const downstream='M5 4v6.5A3.5 3.5 0 0 0 8.5 14H19m-4-4 4 4-4 4';
const paths={
  projective:'M2.5 5 21.5 8.5M2.5 15.5 21.5 19M3.5 19.5 11.5 3M9.5 21 16 3.5M15.5 21 20.8 5.5',
  projectiveHidden:'M3 3 21 21M8 6 21.5 8.5M2.5 15.5 16 18M3.5 19.5 7.5 11.2M9.8 6.5 11.5 3M9.5 21 11.6 15.3M13.7 9.7 16 3.5M15.5 21 16 19.4M18 13.5 20.8 5.5',
  lineGaps:'M4 20 20 4M4 4l5.4 5.4m5.2 5.2L20 20',
  sun:'M16.2 12a4.2 4.2 0 1 1-8.4 0 4.2 4.2 0 1 1 8.4 0ZM12 2.5v2.2m0 14.6v2.2M2.5 12h2.2m14.6 0h2.2M5.3 5.3l1.6 1.6m10.2 10.2 1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6',
  moon:'M20.5 14.6A8.8 8.8 0 0 1 9.4 3.5a8.8 8.8 0 1 0 11.1 11.1Z',
  pin:'M8.5 3.5h7m-6 0v6l-3.5 3.5v1.5h12V13l-3.5-3.5v-6M12 14.5v6.5',
  once:'M4 12h12m-4-4.2L16.2 12 12 16.2M20 6v12',
  repeat:'M4.5 11V9a3 3 0 0 1 3-3H19m-3-3 3 3-3 3M19.5 13v2a3 3 0 0 1-3 3H5m3 3-3-3 3-3',
  chain:'M5.8 15.3 10.7 8.3m2.6 0 4.9 7M6.5 17.5a2.3 2.3 0 1 1-4.6 0 2.3 2.3 0 1 1 4.6 0Zm7.8-11a2.3 2.3 0 1 1-4.6 0 2.3 2.3 0 1 1 4.6 0Zm7.8 11a2.3 2.3 0 1 1-4.6 0 2.3 2.3 0 1 1 4.6 0Z',
  link:'m9.2 14.8 5.6-5.6M7.6 10.6l-2.8 2.8a4 4 0 0 0 5.7 5.7l2.8-2.8m-2.7-8.7 2.8-2.8a4 4 0 0 1 5.7 5.7l-2.8 2.8',
  info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v.5M11 11h1v6m-1 0h2',
  star:'m12 2.6 2.9 6 6.6.9-4.8 4.6 1.2 6.6L12 17.6 6.1 20.7l1.2-6.6-4.8-4.6 6.6-.9Z',
  menu:'M4 6.5h16M4 12h16M4 17.5h16',
  folder:'M3.5 6.5a2 2 0 0 1 2-2h4.2l2 2.5h6.8a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z',
  tree:'M5 3.5v13.5h5M5 7.5h5M13.5 4h6a1.5 1.5 0 0 1 1.5 1.5v3A1.5 1.5 0 0 1 19.5 10h-6A1.5 1.5 0 0 1 12 8.5v-3A1.5 1.5 0 0 1 13.5 4Zm0 10h6a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-6a1.5 1.5 0 0 1-1.5-1.5v-3a1.5 1.5 0 0 1 1.5-1.5Z',
  inputs:downstream,outputs:downstream,
  approximate:'M3 10c6-8 12 6 18-2M3 16c6-8 12 6 18-2',
  symbolic:'M18 5H6l7 7-7 7h12',
  multipleRoot:'M3 16h12M9 10v12M13 6c0-4 7-4 7 0 0 2-6 4-7 6h7',
  nullPolarity:'M2 17 7 7H22L17 17ZM10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M12 2V8M12 16V22',
  complexAxis:'M2 12H22M3 4 11 20M13 4 21 20',
  up:'m6.5 14.5 5.5-5.5 5.5 5.5',
  dependencies:'M4.5 9.5h4a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1Zm11-6h4a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1Zm0 12h4a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1ZM9.5 12h3m2-6h-1a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1',
  image:'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm0 13 4.8-4.8a1 1 0 0 1 1.4 0l2.8 2.8 2.3-2.3a1 1 0 0 1 1.4 0L21 16M16.5 8.5a1.3 1.3 0 1 1-2.6 0 1.3 1.3 0 1 1 2.6 0Z',
  multiple:'M4.5 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm0 10h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1ZM13 7l2 2 5-5m-7 13 2 2 5-5',
  lock:'M6.5 11h11a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5v-7A1.5 1.5 0 0 1 6.5 11ZM8.5 11V8a3.5 3.5 0 1 1 7 0v3M12 14.8v2.4',
  commands:'M5 4.5h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2ZM7.5 9l3.2 3-3.2 3m5.5 0h3.5',
  down:'m6.5 9.5 5.5 5.5 5.5-5.5',
  right:'m9.5 6.5 5.5 5.5-5.5 5.5',
  left:'m14.5 6.5-5.5 5.5 5.5 5.5',
  close:'M6 6 18 18M6 18 18 6',
  check:'m4.5 12.5 5 5 10-10.5',
  undo:'m8.5 4.5-4.5 4.5 4.5 4.5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  redo:'m15.5 4.5 4.5 4.5-4.5 4.5M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
  file:'M14 3H6.5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8.5L14 3Zm0 0v5.5h5.5M8.5 13h7m-7 3.5h4.5',
  filePlus:'M14 3H6.5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8.5L14 3Zm0 0v5.5h5.5M12 11.5v5M9.5 14h5',
  draftRestore:'M14 3H6.5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4M14 3v5h5v2.2M13.3 13v2.8h2.8m-2.8 0a3.6 3.6 0 1 1 .8 3.2',
  note:'M5.5 4h13A1.5 1.5 0 0 1 20 5.5v9L14.5 20h-9A1.5 1.5 0 0 1 4 18.5v-13A1.5 1.5 0 0 1 5.5 4Zm9 16v-4.5a1 1 0 0 1 1-1H20M8 9h8M8 13h5',
  open:'M3.5 18V6a1.5 1.5 0 0 1 1.5-1.5h4.5l2 2.5h7.5a1.5 1.5 0 0 1 1.5 1.5V11M3.8 19.2 6.2 11h14.5l-2.4 8.2a1.2 1.2 0 0 1-1.2.8H5a1.2 1.2 0 0 1-1.2-.8Z',
  save:'M5 3.5h11l4.5 4.5v11a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5ZM7.5 3.5v5h8v-5M7.5 20.5v-7h9v7',
  camera:'M4 7h3.5l1.8-2.5h5.4L16.5 7H20a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 20 20H4a1.5 1.5 0 0 1-1.5-1.5v-10A1.5 1.5 0 0 1 4 7Zm12 6.2a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z',
  view:'M2.5 12S6.2 5.2 12 5.2 21.5 12 21.5 12s-3.7 6.8-9.5 6.8S2.5 12 2.5 12Zm12.7 0a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 1 1 6.4 0Z',
  hidden:'M3 3 21 21M9.8 5.5A10 10 0 0 1 12 5.2c5.8 0 9.5 6.8 9.5 6.8a17 17 0 0 1-2.7 3.5M6.3 7.3C3.9 9.2 2.5 12 2.5 12s3.7 6.8 9.5 6.8a10 10 0 0 0 4.6-1.2M9.5 10.2a3.2 3.2 0 0 0 4.3 4.3',
  library:'M4 4.5v15M8 4.5v15m4-15v15m3.5-14.5 3.2-.8 2.8 14.3-3.2.8Z',
  layers:'m12 3 9.5 4.8L12 12.6 2.5 7.8ZM2.5 12.2 12 17l9.5-4.8M2.5 16.4 12 21.2l9.5-4.8',
  options:'M10.75 2.68L13.25 2.68L13.6 5.08L15.76 5.98L17.7 4.53L19.47 6.3L18.02 8.24L18.92 10.4L21.32 10.75L21.32 13.25L18.92 13.6L18.02 15.76L19.47 17.7L17.7 19.47L15.76 18.02L13.6 18.92L13.25 21.32L10.75 21.32L10.4 18.92L8.24 18.02L6.3 19.47L4.53 17.7L5.98 15.76L5.08 13.6L2.68 13.25L2.68 10.75L5.08 10.4L5.98 8.24L4.53 6.3L6.3 4.53L8.24 5.98L10.4 5.08ZM15.2 12a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 1 1 6.4 0Z',
  plus:'M12 5v14M5 12h14',
  copy:'M10 8.5h8.5a1.5 1.5 0 0 1 1.5 1.5v9.5a1.5 1.5 0 0 1-1.5 1.5H10a1.5 1.5 0 0 1-1.5-1.5V10A1.5 1.5 0 0 1 10 8.5ZM15.5 5.5V5A1.5 1.5 0 0 0 14 3.5H5.5A1.5 1.5 0 0 0 4 5v9.5A1.5 1.5 0 0 0 5.5 16H6',
  cut:'M8.6 7.8 20 18.5M8.6 16.2 20 5.5M8.8 6.5a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 1 1 5.6 0Zm0 11a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 1 1 5.6 0Z',
  paste:'M8.5 4.5H6A1.5 1.5 0 0 0 4.5 6v13.5A1.5 1.5 0 0 0 6 21h12a1.5 1.5 0 0 0 1.5-1.5V6A1.5 1.5 0 0 0 18 4.5h-2.5M9.5 2.5h5a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-2a1 1 0 0 1 1-1ZM8.5 12h7m-7 4h4.5',
  selectAll:'M3.5 7V5A1.5 1.5 0 0 1 5 3.5h2m4 0h2m4 0h2A1.5 1.5 0 0 1 20.5 5v2m0 4v2m0 4v2a1.5 1.5 0 0 1-1.5 1.5h-2m-4 0h-2m-4 0H5A1.5 1.5 0 0 1 3.5 19v-2m0-4v-2M9 8h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z',
  minus:'M5 12h14',
  focus:'M3.5 8.5V5.5A2 2 0 0 1 5.5 3.5h3m7 0h3a2 2 0 0 1 2 2v3m0 7v3a2 2 0 0 1-2 2h-3m-7 0h-3a2 2 0 0 1-2-2v-3M12 7.5v2m0 5v2M7.5 12h2m5 0h2M14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  reset:'m3.5 10.5 8.5-7 8.5 7V19a1.5 1.5 0 0 1-1.5 1.5h-4.5v-6h-5v6H5A1.5 1.5 0 0 1 3.5 19Z',
  detach:'m11 7 2.2-2.2a3.8 3.8 0 0 1 5.4 5.4L16.4 12.4M13 17l-2.2 2.2a3.8 3.8 0 0 1-5.4-5.4L7.6 11.6M5.5 5.5 8 8M16 16l2.5 2.5',
  edit:'M14.2 5.2 18.8 9.8M4 20l1.2-4.6L16.3 4.3a1.8 1.8 0 0 1 2.6 0l.8.8a1.8 1.8 0 0 1 0 2.6L8.6 18.8Z',
  trash:'M4 6.5h16M9.5 6.5V4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2.5M6.5 6.5l.9 13a1.5 1.5 0 0 0 1.5 1.5h6.2a1.5 1.5 0 0 0 1.5-1.5l.9-13M10 10.5v6.5m4-6.5v6.5',
  cube:'m12 2.8 8.5 4.8v8.8L12 21.2l-8.5-4.8V7.6Zm-8.5 4.8L12 12.4l8.5-4.8M12 12.4v8.8',
  planeView:'M8 5h13l-5 14H3ZM5.5 12h13M14.5 5l-5 14',
  orthographic:'M4.5 8.5h11v11h-11ZM4.5 8.5l4-4h11v11l-4 4M15.5 8.5l4-4',
  axes:'M12 13V3.5M9.2 6.3 12 3.5l2.8 2.8M12 13l8 4.8m-3.6.8 3.6-.8-.9-3.5M12 13l-8 4.8m.9-3.5L4 17.8l3.6.8',
  grid:'M5 3.5h14a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5ZM9.2 3.5v17m5.6-17v17M3.5 9.2h17m-17 5.6h17',
  tag:'M4.5 3.5h6.8a1.5 1.5 0 0 1 1.1.4l8.2 8.2a1.5 1.5 0 0 1 0 2.1l-6.4 6.4a1.5 1.5 0 0 1-2.1 0l-8.2-8.2a1.5 1.5 0 0 1-.4-1.1V5a1.5 1.5 0 0 1 1-1.5Zm4 4.5a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z',
  untag:'M20 4 4 20M14.6 6.1l-2.2-2.2a1.5 1.5 0 0 0-1.1-.4H5A1.5 1.5 0 0 0 3.5 5v5.3c0 .4.1.8.4 1.1l1.8 1.8m3.4 3.4 3 3a1.5 1.5 0 0 0 2.1 0l6.4-6.4a1.5 1.5 0 0 0 0-2.1l-2.7-2.7M8.5 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z',
  infinityPlane:'M2.5 14 7 4h14.5L17 14ZM5 9h14M14 2.5 8 15.5M16 19c-2-3.5-5-2.6-5 0s3 3.5 5 0 5-2.6 5 0-3 3.5-5 0Z',
  infinity:'M12 12C9 8 8 7 6 7a5 5 0 0 0 0 10c4 0 8-10 12-10a5 5 0 0 1 0 10c-2 0-3-1-6-5Z',
  sample:'M11.5 2.5 3 16.8l10.8 4.7 7.2-6.7Zm0 0 2.3 19M3 16.8l18-2',
  group:'M4.5 4.5h4a1 1 0 0 1 1 1v3.5a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1Zm0 9.5h4a1 1 0 0 1 1 1v3.5a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V15a1 1 0 0 1 1-1ZM13 5.8h7.5M13 9h4.8M13 15.2h7.5M13 18.4h4.8',
  list:'M4.5 6h.01M4.5 12h.01M4.5 18h.01M9.5 6h10M9.5 12h10M9.5 18h10',
  floatWindow:'M9.5 4.5H5.5a1.5 1.5 0 0 0-1.5 1.5v12.5A1.5 1.5 0 0 0 5.5 20H18a1.5 1.5 0 0 0 1.5-1.5V14M12.5 4h7a.5.5 0 0 1 .5.5v7a.5.5 0 0 1-.5.5h-7a.5.5 0 0 1-.5-.5v-7a.5.5 0 0 1 .5-.5ZM6.8 17.2l3.7-3.7m-2.7 0h2.7v2.7',
  openWindow:'M14 4h6v6m-8 2 8-8m-1 9.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4.5',
  dockView:'M5 4h14a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 5 4ZM3.5 9h17M9 9v11',
  maximize:'M5.5 4.5h13a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18V6a1.5 1.5 0 0 1 1.5-1.5Z',
  restoreWindow:'M5.5 8.5h9.5a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 15 20H5.5A1.5 1.5 0 0 1 4 18.5V10a1.5 1.5 0 0 1 1.5-1.5ZM8.5 8.5V5.5A1.5 1.5 0 0 1 10 4h8.5A1.5 1.5 0 0 1 20 5.5V14a1.5 1.5 0 0 1-1.5 1.5h-2',
  resize:'M6 19 19 6M13 19l6-6',
  panel:'M5 4h14a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 5 4ZM9 4v16m7-11-3 3 3 3',
  expand:'M5 4h14a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 5 4ZM9 4v16m4.5-11 3 3-3 3',
  enter:'M19.5 6v8.5H5m4.2-4.2L5 14.5l4.2 4.2',
  text:'M3.5 18.5 8 5.5l4.5 13M5 14.5h6M15.2 11.5c.8-.9 2-1.2 3.2-.8 1.1.3 1.8 1.2 1.8 2.4v5.4m0-3.5h-2.8a2.2 2.2 0 1 0 0 4.4c1.2 0 2.3-.7 2.8-1.7',
  play:'M7 4.5 19.5 12 7 19.5Z',
  pause:'M8 5v14M16 5v14',
  rewind:'M6 5.5v13M18.5 5.5 9.5 12l9 6.5Z',
  formula:'M14 4.5c-1.8-1.2-4-.5-4.5 1.8L7.2 17.5c-.4 2-1.8 2.8-3.7 2.1M5.8 10.5h6m2.2 2.5 6 6m0-6-6 6',
  tune:'M3.5 7.5h3m4.5 0h9.5M3.5 16.5h9.5m4.5 0h3M11 7.5a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 1 1 4.4 0Zm6.5 9a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 1 1 4.4 0Z',
  palette:'M12 2.8a9.2 9.2 0 1 0 0 18.4h1.1a1.9 1.9 0 0 0 1.6-2.9c-.7-1.1-.4-2.5 1.1-2.8h2c2.1 0 3.4-1.5 3.4-3.7A9 9 0 0 0 12 2.8Z',
  brush:'M18.2 3.8a2 2 0 0 1 2.8 2.8l-9.2 9.2-2.8-2.8ZM8.4 13.4c-2.2.3-3.6 1.8-3.6 3.9 0 1.2-.5 2-1.4 2.5 1.7.7 3.8.6 5.3-.3 1.4-.8 2.2-2.2 2.2-3.6',
  horizontal:'M3.5 12h17m-3.8-3.8 3.8 3.8-3.8 3.8M7.3 8.2 3.5 12l3.8 3.8',
  vertical:'M12 3.5v17m-3.8-3.8L12 20.5l3.8-3.8M8.2 7.3 12 3.5l3.8 3.8',
  warning:'M12 7v6m0 3.5v.2M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',
  search:'M16.8 10.4a6.4 6.4 0 1 1-12.8 0 6.4 6.4 0 1 1 12.8 0Zm-1.8 4.8 5 5',
  refresh:'M4.5 10.5a7.8 7.8 0 1 1 1.4 6.4M4.5 4.8v5.7h5.7',
  rotate:'M19.5 5v5.5H14M19.5 10.5a7.8 7.8 0 1 0-1.6 6.5',
  broom:'M19.5 4.5 13 11m-2.8-2.2 5 5M10.2 8.8 4.2 15.8l4 4 7-6M6.5 17.5l2-2',
  history:'M4.5 10.5a7.8 7.8 0 1 1 1.4 6.4M4.5 4.8v5.7h5.7M12 7.5V12l3 1.8',
  saveAs:'M10.5 20.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5h10.5L19.5 7.5V11M7.5 3.5v4.5h7.5V3.5M7.5 20.5v-6.5h4.2m2.5 6.8.7-3 4.2-4.2a1.3 1.3 0 0 1 1.9 1.9l-4.2 4.2Z',
  templates:'M4.5 3.5h15A1.5 1.5 0 0 1 21 5v4a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 9V5a1.5 1.5 0 0 1 1.5-1.5Zm0 10h4.5a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5H4.5A1.5 1.5 0 0 1 3 19v-4a1.5 1.5 0 0 1 1.5-1.5Zm10.5 0h4.5A1.5 1.5 0 0 1 21 15v4a1.5 1.5 0 0 1-1.5 1.5H15a1.5 1.5 0 0 1-1.5-1.5v-4a1.5 1.5 0 0 1 1.5-1.5Z',
  templateAdd:'M4.5 3.5h15A1.5 1.5 0 0 1 21 5v4a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 9V5a1.5 1.5 0 0 1 1.5-1.5Zm0 10h4.5a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5H4.5A1.5 1.5 0 0 1 3 19v-4a1.5 1.5 0 0 1 1.5-1.5ZM17.2 13.8v6.4M14 17h6.4',
  wrench:'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.3-3.3a5.8 5.8 0 0 1-7.6 7.6l-6.6 6.6a2 2 0 0 1-2.8-2.8l6.6-6.6a5.8 5.8 0 0 1 7.6-7.6Z',
  code:'m8 8-4.2 4L8 16m8-8 4.2 4L16 16M13.8 5.5l-3.6 13',
  keyboard:'M4 6h16a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 20 18H4a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 4 6Zm2.5 4h.01M10.2 10h.01M13.8 10h.01M17.5 10h.01M8 14h8',
  book:'M2.8 5.2h5.5a3.7 3.7 0 0 1 3.7 3.7v10.4a2.8 2.8 0 0 0-2.8-2.8H2.8Zm18.4 0h-5.5a3.7 3.7 0 0 0-3.7 3.7v10.4a2.8 2.8 0 0 1 2.8-2.8h6.4Z',
  sphere:'M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 1 1 17 0Zm-17 0a8.5 3.3 0 1 0 17 0 8.5 3.3 0 1 0-17 0',
  sphereSpace:'M15 15a6.2 6.2 0 1 1-12.4 0 6.2 6.2 0 1 1 12.4 0Zm-12.4 0a6.2 2.3 0 0 0 12.4 0M21.2 7.6a4.4 4.4 0 1 1-8.8 0 4.4 4.4 0 1 1 8.8 0Zm-8.8 0a4.4 1.6 0 0 0 8.8 0',
  sphereSpaceHidden:'M3 3 21 21M14.1 18.2a6.2 6.2 0 1 1-8.4-8.4M2.6 15a6.2 2.3 0 0 0 11.2 1.4M12.5 8.5a4.4 4.4 0 1 1 3.4 3.4M12.4 7.6a4.4 1.6 0 0 0 8.8 0',
  globe:'M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 1 1 17 0Zm-17 0h17M12 3.5a4.2 8.5 0 0 0 0 17 4.2 8.5 0 0 0 0-17Z',
  material:'M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 1 1 17 0ZM7.5 9a5.8 5.8 0 0 1 3.5-2.6M11.2 19.2 19.2 11.2M8.4 17.6 17.6 8.4M14.8 19.6 19.6 14.8',
  export:'M12 14.5V3.5m-4 4 4-4 4 4M4 15v3.5A2 2 0 0 0 6 20.5h12a2 2 0 0 0 2-2V15',
  import:'M12 3.5v11m-4-4 4 4 4-4M4 15v3.5A2 2 0 0 0 6 20.5h12a2 2 0 0 0 2-2V15',
  splitColumns:'M5 4h14a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 5 4ZM12 4v16',
  sparkles:'m10 3.2 1.6 5.2L16.8 10l-5.2 1.6L10 16.8l-1.6-5.2L3.2 10l5.2-1.6Zm8.5 11.3.7 2.1 2.1.7-2.1.7-.7 2.1-.7-2.1-2.1-.7 2.1-.7Z',
  crop:'M6.5 2.5v13A2 2 0 0 0 8.5 17.5h13M2.5 6.5h13a2 2 0 0 1 2 2v13',
  migrate:'M4 8.5h13.5m-3-3 3 3-3 3M20 15.5H6.5m3-3-3 3 3 3',
  pullToSheet:'M3 12h8.5m-3-3 3 3-3 3M11.5 6.5V5A1.5 1.5 0 0 1 13 3.5h6A1.5 1.5 0 0 1 20.5 5v14a1.5 1.5 0 0 1-1.5 1.5h-6a1.5 1.5 0 0 1-1.5-1.5v-1.5M14.5 8.5h3m-3 3.5h3m-3 3.5h2',
  summary:'M6 3.5h12a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5ZM8 8h8M8 12h.01M11 12h5M8 16h.01M11 16h5',
  snap:'M5 4.5v7.5a7 7 0 0 0 14 0V4.5h-4V12a3 3 0 0 1-6 0V4.5ZM5 8.5h4m6 0h4',
  snapOff:'M3.5 3.5 20.5 20.5M15 4.5h4V12a7 7 0 0 1-.8 3.2M15 8.5h4M15 4.5v6.2M5 9.5V12a7 7 0 0 0 10.6 6M9 12a3 3 0 0 0 4.5 2.6',
  pickTarget:'M4 8.5V5.5A1.5 1.5 0 0 1 5.5 4h3M15.5 4h3A1.5 1.5 0 0 1 20 5.5v3M4 15.5v3A1.5 1.5 0 0 0 5.5 20h3m4.5-8 2.8 8.2 1.7-3.3 3.3-1.7Z',
  unpack:'M9.5 9.5h5v5h-5ZM4 8V4h4M4 4l3.5 3.5M20 8V4h-4m4 0-3.5 3.5M4 16v4h4m-4 0 3.5-3.5M20 16v4h-4m4 0-3.5-3.5',
  lookAt:'M16.5 4.5 20 7v10l-3.5 2.5ZM3.5 12h9.5m-3-3 3 3-3 3',
};

const rich={
  more:()=><g fill="currentColor" stroke="none">
    <circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/>
  </g>,
  grip:()=><g fill="currentColor" stroke="none">
    <circle cx="9" cy="6.5" r="1.35"/><circle cx="15" cy="6.5" r="1.35"/>
    <circle cx="9" cy="12" r="1.35"/><circle cx="15" cy="12" r="1.35"/>
    <circle cx="9" cy="17.5" r="1.35"/><circle cx="15" cy="17.5" r="1.35"/>
  </g>,
  divider:()=><g>
    <path d="M4 5.5h16M4 18.5h16" opacity=".42"/>
    <path d="M3.5 12h17" strokeDasharray="2.8 3.2"/>
  </g>,
  palette:()=><g>
    <path d={paths.palette}/>
    <g fill="currentColor" stroke="none">
      <circle cx="8" cy="9.5" r="1.2"/><circle cx="11.5" cy="6.8" r="1.2"/>
      <circle cx="15.8" cy="8.2" r="1.2"/><circle cx="7.4" cy="14" r="1.2"/>
    </g>
  </g>,
  faces:()=><g>
    <path d="M3.5 15.2 8.8 5.2 20.5 8 15.2 18Z" fill="currentColor" fillOpacity=".22"/>
    <path d="M6.2 19.5 17.5 19.5 20.5 13.5" opacity=".45"/>
  </g>,
  hiddenLines:()=><g>
    <path d="M4 9h11v11H4ZM4 9l5-5h11v11l-5 5M15 9l5-5"/>
    <path d="M9 4v11h11M4 20l5-5" opacity=".72" strokeDasharray="2.2 2.4"/>
  </g>,
  frame:()=><g>
    <path d="M12 4.5 19.2 17.5 4.8 17.5Z" fill="currentColor" fillOpacity=".12" strokeDasharray="2.2 2.4" opacity=".6"/>
    <path d="M12 14V4.5m0 9.5 7.2 3.5M12 14l-7.2 3.5"/>
    <circle cx="12" cy="14" r="1.6" fill="currentColor" stroke="none"/>
  </g>,
  face:()=><g>
    <path d="M2.8 16.5 8 6.5 21.2 9 16 19Z" fill="currentColor" fillOpacity=".1"/>
    <path d="M8.8 12.2l6.4 1.2M13.2 9.4l-2.4 6.6" opacity=".6"/>
  </g>,
  isolate:()=><g>
    <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" opacity=".45" strokeDasharray="2.5 2.5"/>
    <rect x="8.2" y="8.2" width="7.6" height="7.6" rx="1.4" fill="currentColor" fillOpacity=".24"/>
  </g>,
  dockLeft:()=><g>
    <rect x="3.5" y="4" width="17" height="16" rx="1.8"/>
    <path d="M3.5 5.8A1.8 1.8 0 0 1 5.3 4H9v16H5.3a1.8 1.8 0 0 1-1.8-1.8Z" fill="currentColor" fillOpacity=".26" stroke="none"/>
    <path d="M9 4v16"/>
  </g>,
  dockRight:()=><g>
    <rect x="3.5" y="4" width="17" height="16" rx="1.8"/>
    <path d="M15 4h3.7a1.8 1.8 0 0 1 1.8 1.8v12.4a1.8 1.8 0 0 1-1.8 1.8H15Z" fill="currentColor" fillOpacity=".26" stroke="none"/>
    <path d="M15 4v16"/>
  </g>,
  tabs:()=><g>
    <rect x="3.5" y="4.5" width="17" height="15" rx="1.8"/>
    <path d="M3.5 9.2h17M9.5 4.5v4.7"/>
    <path d="M15 4.5v4.7" opacity=".48"/>
    <path d="M3.5 6.3A1.8 1.8 0 0 1 5.3 4.5h4.2v4.7h-6Z" fill="currentColor" fillOpacity=".22" stroke="none"/>
  </g>,
  rebind:()=><g>
    <circle cx="5.2" cy="7" r="2" opacity=".45"/>
    <path d="M7.5 7H10" opacity=".45" strokeDasharray="1.8 2"/>
    <circle cx="5.2" cy="17" r="2" fill="currentColor" fillOpacity=".25"/>
    <path d="M7.4 17h2.4a2.7 2.7 0 0 0 2.7-2.7V9.7A2.7 2.7 0 0 1 15.2 7h4.3m-2.8-2.8L19.5 7l-2.8 2.8"/>
  </g>,
  complexGuides:()=><g>
    <circle cx="10.2" cy="13.8" r="6.4" strokeDasharray="2.5 2.5"/>
    <path d="M18.2 7.2v5"/>
    <circle cx="18.2" cy="4.2" r="1.15" fill="currentColor" stroke="none"/>
  </g>,
  surfaceTexture:()=><g>
    <path d="M3.5 8.2c5.4-3.1 11.6-3.1 17 0-.8 4-.8 6.4 0 9.6-5.4-3.1-11.6-3.1-17 0 .8-3.2.8-5.6 0-9.6Z"/>
    <path d="M4 13c5.1-2.8 10.9-2.8 16 0M9.3 6.2c-.6 3.7-.6 6.1 0 9.6M14.7 6.2c.6 3.7.6 6.1 0 9.6" opacity=".72"/>
  </g>,
  twoSided:()=><g>
    <path d="M3.5 6.5 12 4.5v15l-8.5-2Z" fill="currentColor" fillOpacity=".3"/>
    <path d="M12 4.5 20.5 6.5v11L12 19.5"/>
  </g>,
  surfaceRim:()=><g>
    <circle cx="12" cy="12" r="8.2" opacity=".42"/>
    <path d="M5.6 17.2A8.2 8.2 0 0 1 16.4 5.1" strokeWidth="2.5"/>
    <path d="M7.6 14.5A5.4 5.4 0 0 1 14 7.8" opacity=".68"/>
  </g>,
  contrast:()=><g>
    <circle cx="12" cy="12" r="8.5"/>
    <path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" stroke="none"/>
  </g>,
  fadeFocus:()=><g>
    <circle cx="12" cy="12" r="9" opacity=".42" strokeDasharray="2.4 2.8"/>
    <circle cx="12" cy="12" r="5.2" opacity=".82"/>
    <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/>
  </g>,
  fadeTetra:()=><g>
    <circle cx="12" cy="12" r="9.3" opacity=".42" strokeDasharray="2.4 2.8"/>
    <path d="M12 6.8 7.2 15.2l5.6 1.8 4-2.5Zm0 0 .8 10.2"/>
  </g>,
  previewGeometry:()=><g>
    <circle cx="12" cy="12" r="8.4"/>
    <ellipse cx="12" cy="12" rx="8.4" ry="3.2" opacity=".72"/>
    <ellipse cx="12" cy="12" rx="3.8" ry="8.4" opacity=".72"/>
  </g>,
  previewMaterial:()=><g>
    <circle cx="12" cy="12" r="8.4"/>
    <path d="M17.9 6.1a8.4 8.4 0 0 1-11.8 11.8 6.8 6.8 0 0 0 11.8-11.8Z" fill="currentColor" fillOpacity=".42" stroke="none"/>
    <path d="M7.6 9.8A5.2 5.2 0 0 1 10.8 6.8" opacity=".88"/>
  </g>,
  previewArt:()=><g>
    <circle cx="10.5" cy="13.5" r="7.5"/>
    <path d="M15.8 8.2a7.5 7.5 0 0 1-10.6 10.6A6 6 0 0 0 15.8 8.2Z" fill="currentColor" fillOpacity=".4" stroke="none"/>
    <path d="M7 11.4a4.4 4.4 0 0 1 2.6-2.6" opacity=".88"/>
    <path d="m18.5 2.2.8 2.5 2.5.8-2.5.8-.8 2.5-.8-2.5-2.5-.8 2.5-.8Z" fill="currentColor" stroke="none"/>
  </g>,
  xray:()=><g>
    <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Z" opacity=".52" strokeDasharray="2.3 2.3"/>
    <circle cx="12" cy="12" r="3" fill="currentColor" fillOpacity=".26"/>
  </g>,
  snapHelpers:()=><g>
    <path d="M3 17h18M8.5 17v-3.5H12V17"/>
    <path d="M8.5 3v18M3 7.5h18" opacity=".72" strokeDasharray="2.4 2.4"/>
  </g>,
  gridSnapNone:()=><g>
    <path d={paths.snapOff}/>
  </g>,
  gridSnapMinor:()=><g>
    <path d={paths.snap}/>
    <circle cx="12" cy="5.5" r="1.45" fill="currentColor" stroke="none"/>
  </g>,
  gridSnapMajor:()=><g>
    <path d={paths.snap}/>
    <path d="M12 3.2v4.6M9.7 5.5h4.6"/>
  </g>,
  freeObject:()=><g>
    <circle cx="12" cy="12" r="7.5" opacity=".45" strokeDasharray="2.5 2.5"/>
    <circle cx="12" cy="12" r="2.8" fill="currentColor" stroke="none"/>
  </g>,
  locus:()=><g>
    <path d="M4.5 17.5C8 17.5 8.5 6.5 12 6.5s4 11 7.5 11" strokeDasharray="2.6 2.4"/>
    <circle cx="4.5" cy="17.5" r="1.6" fill="currentColor" stroke="none"/>
    <circle cx="19.5" cy="17.5" r="1.6" fill="currentColor" stroke="none"/>
  </g>,
  symmetry:()=><g>
    <path d="M12 3.5 4.5 16.5l7.5 4 7.5-4Z" opacity=".48"/>
    <path d="M7.5 8.5A6.2 6.2 0 0 1 17 8.8m0-3.3v3.3h-3.3"/>
    <path d="M16.5 15.5a6.2 6.2 0 0 1-9.5-.3m0 3.3v-3.3h3.3"/>
  </g>,
} satisfies Record<string,()=>ReactNode>;

export type IconName=keyof typeof paths|keyof typeof rich|'brand'|'doubleSix'|'absoluteConic'|'circularPoint';
export function windowIcon(id:string,camera=false):IconName{
  switch(id){
    case 'view':return 'cube';
    case 'objects':return 'tree';
    case 'properties':return 'tune';
    case 'command':return 'commands';
    case 'algebra':return 'formula';
    case 'line-space':return 'projective';
    case 'sphere-space':return 'sphereSpace';
    case 'dependencies':return 'dependencies';
    case 'projective-ball':return 'infinityPlane';
    default:return camera?'cube':id.startsWith('plane-')?'planeView':'dockView';
  }
}

export const REGULUS_EMBLEM_LINES:readonly (readonly [string,number,number])[]=[
  ['M150.97 23.16 57.93 158.21',0.44,0.16],
  ['M142.07 19.78 49.03 161.58',0.44,0.16],
  ['M156.4 27.06 69.7 155.58',0.45,0.17],
  ['M130.3 17.16 43.6 165.48',0.45,0.17],
  ['M157.98 31.21 83.53 153.88',0.47,0.19],
  ['M116.47 15.46 42.02 169.63',0.47,0.19],
  ['M155.61 35.33 98.48 153.23',0.51,0.21],
  ['M101.52 14.81 44.39 173.75',0.51,0.21],
  ['M149.45 39.14 113.54 153.67',0.56,0.24],
  ['M86.46 15.24 50.55 177.56',0.56,0.24],
  ['M139.92 42.39 127.68 155.16',0.62,0.28],
  ['M72.32 16.74 60.08 180.81',0.62,0.28],
  ['M127.68 44.84 139.92 157.61',0.69,0.7],
  ['M60.08 19.19 72.32 183.26',0.69,0.7],
  ['M113.54 46.33 149.45 160.86',0.76,0.82],
  ['M50.55 22.44 86.46 184.76',0.76,0.82],
  ['M98.48 46.77 155.61 164.67',0.83,0.89],
  ['M44.39 26.25 101.52 185.19',0.83,0.89],
  ['M83.53 46.12 157.98 168.79',0.89,0.95],
  ['M42.02 30.37 116.47 184.54',0.89,0.95],
  ['M69.7 44.42 156.4 172.94',0.93,0.98],
  ['M43.6 34.52 130.3 182.84',0.93,0.98],
  ['M57.93 41.79 150.97 176.84',0.95,1],
  ['M49.03 38.42 142.07 180.22',0.95,1],
];

export function Icon({name,size=18}:{name:IconName;size?:number}){
  if(name==='brand'){
    const scale=size<=28?4.2:2.4;
    return <svg className="ui-icon" width={size} height={size} viewBox="8 8 184 184" stroke="currentColor" strokeLinecap="round" fill="none" aria-hidden="true">
      {REGULUS_EMBLEM_LINES.map(([d,sw,op],i)=><path key={i} d={d} strokeWidth={+(sw*scale).toFixed(2)} opacity={op<0.5?+(op+0.08).toFixed(2):op}/>)}
    </svg>;
  }
  const custom=name in rich?rich[name as keyof typeof rich]:undefined;
  return <svg className="ui-icon" width={size} height={size} viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" aria-hidden="true">
    {name==='doubleSix'?<g fill="currentColor" stroke="none" textAnchor="middle" fontFamily="Arial,sans-serif" fontWeight="700" fontSize="16">
      <text x="6.6" y="12.5">6</text><text x="17.4" y="22.5">6</text>
    </g>:name==='absoluteConic'?<circle cx="12" cy="12" r="9.5" pathLength="64" strokeDasharray="4 4" strokeDashoffset="2" strokeWidth="2.4"/>:
      name==='circularPoint'?<g fill="currentColor" stroke="none"><circle cx="6.5" cy="12" r="3.5"/><circle cx="17.5" cy="12" r="3.5"/></g>:
      custom?custom():
      <path d={paths[name as keyof typeof paths]} transform={name==='inputs'?'rotate(180 12 12)':undefined}/>}
  </svg>;
}
