// Shared by the object list and rail. The broken back strand leaves the
// foreground stroke readable even over a transparent canvas.
export const polygonMark='M2.2 10 10 2 21.8 7 18.5 20.5 5 21.5Z';
export const planeCurve='M1.7 18C5.5 4 9 6 12 12S18.5 20 22.3 6';
export const spaceCurve='M1.5 20.5C7.8 21 16.5 11.9 16.5 6.6C16.5-.2 6.4 1.9 6.4 8.2Q6.4 12 9.3 13.1M16.6 13.6Q19.6 13 22.5 8.2';
// The near folds use the accent on the rail and the object's own ink in the tree.
export const clebschFolds=[
  'M5.55 5.4C5.65 4.4 9.35 1.5 12 1.5C14.65 1.5 18.35 4.4 18.45 5.4M8.15 8Q6.8 9.8 5.8 12.2M15.85 8Q17.2 9.8 18.2 12.2M9.8 17.1Q12 17 14.2 17.1',
  'M2.35 11.45C1.1 11.25 1.1 15.3 2.7 17.8C4.1 20.1 7.95 23.1 8.65 22.25M21.65 11.45C22.9 11.25 22.9 15.3 21.3 17.8C19.9 20.1 16.05 23.1 15.35 22.25',
  'M5.55 5.4C5.65 7.1 18.35 7.1 18.45 5.4M5.55 5.4C6.25 7 10.5 8.35 10.35 12.8M18.45 5.4C17.75 7 13.5 8.35 13.65 12.8',
  'M2.35 11.45C4.35 11.6 9.45 21.05 8.65 22.25C9.3 20.5 9.05 14.5 12 14.35C14.95 14.5 14.7 20.5 15.35 22.25C14.55 21.05 19.65 11.6 21.65 11.45M2.35 11.45Q12 14.15 21.65 11.45'
] as const;
export const surfacePatch='M2 5Q8 13 14 6L21 3Q16 11 22 19L15 21Q10 13 2 16Q6 10 2 5ZM6 9Q10 15 17 10M14 6Q11 13 15 21';

// Simplified projections in a 24-unit view box, not display meshes.
// [sin t : cos t : sin 3t : cos 3t], clipped around the three real poles.
export const twistedCubic='M8.27 1.94C10 4.84 10.97 6.8 12 6.8C13.03 6.8 14 4.84 15.73 1.94M22.58 13.8C19.2 13.85 17.02 13.71 16.5 14.6C15.99 15.49 17.2 17.31 18.85 20.26M5.15 20.26C6.8 17.31 8.01 15.49 7.5 14.6C6.98 13.71 4.8 13.85 1.42 13.8';
// K001 for A=(0,0), B=(4,0), C=(1,3), with y inverted for SVG.
export const planeCubic='M2.1 6.7C10 6.7 10.6 2.3 21.9 2.3M18.8 15.1C17.8 12 12.4 9.2 9.1 10.2C5.8 11.2 5.4 16.9 9.1 19.9C13.5 23.5 20.7 21 18.8 15.1Z';
// x²+y²=25, z²=25+x². Oblique projection of the two real components.
export const ellipticQuartic='M20.6 4.8C20.9 5.9 19.5 7.9 17 9.1C14.5 10.4 11.1 10.1 8.3 8.5C5.5 7 3.6 4.8 3.4 3.7C3.1 2.4 4.5 2.3 7 2.6C9.5 3 12.9 3.3 15.7 3.2C18.4 3.1 20.4 3.5 20.6 4.8Z'+
  'M20.6 20.3C20.9 21.6 19.5 21.7 17 21.4C14.5 21 11.1 20.7 8.3 20.8C5.5 20.9 3.6 20.5 3.4 19.2C3.1 18.1 4.5 16.1 7 14.9C9.5 13.6 12.9 13.9 15.7 15.5C18.4 17 20.4 19.2 20.6 20.3Z';
