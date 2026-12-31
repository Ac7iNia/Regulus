// Five planes X_i=0 in sum X_i=0. Map the basis e_i-e_(i+1), i=0..3,
// to homogeneous points (22.5,1.5,-6), (22.5,18.5,4), (3,22.5,-4),
// (1.5,5.5,6) with weights 3,2,2,3. Project along -z in SVG coordinates.
// For i<j<k the edge from e_i-e_j to e_j-e_k passes through e_i-e_k.
// Preserve all ten triples. Break only rear strokes at unrelated crossings.
// The four lines in X_2=0 are the accent.
export const pentahedronMark={
  base:'M22.5 1.5V18.5L3 22.5 1.5 5.5'+
    'M22.5 8.3 14.15 14.38M8.74 18.32 3 22.5'+
    'M22.5 8.3 7.89 11.17M4.16 11.9 2.1 12.3M22.5 18.5 2.1 12.3',
  accent:'M22.5 1.5 19.49 7.37M17.75 10.75 15.82 14.52M14.09 17.9 12.75 20.5'+
    'M22.5 1.5 7.93 14.07M16.93 12.36 1.5 5.5 12.75 20.5'
} as const;
