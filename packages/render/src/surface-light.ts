// Scene lights use world-space directions. Hex tints are sRGB. Every other
// colour, including the accent offsets, is a linear RGB value.
export const lambert={
  ambient:2.1, intensity:2.5, position:[-3,-4,8], tint:'#dce9df', amount:.22,
} as const;

export const palette={
  direction:[-.3,-.5,.8], ambient:.55, diffuse:.45, normal:.8,
  bands:5, bandLimit:.99999, bandBase:.42, bandStep:.145,
  low:[.025,.07,.23], high:[1,.87,.48], lowMix:.65, highMix:.64,
  heightScale:.48, heightAmbient:.65, heightDiffuse:.35,
} as const;

export const accent={
  backFactor:.75, backOffset:[.045,.11,.2], edgePower:4, tintPower:3,
  edgeFactor:.65, opacity:.48,
} as const;
