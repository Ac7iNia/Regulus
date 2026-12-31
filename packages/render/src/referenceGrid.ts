// CSS-pixel spacing and the normal component of a unit viewing ray control
// visibility in both the GPU reference plane and projected SVG grids.
export const referenceGrid={
  major:5,
  spacing:[5,16],
  perspective:[.003,.09],
  orthographic:[.00001,.001],
} as const;

// If the horizontal grid collapses to an edge, the independent reference axes
// remain usable. Otherwise the two zero grid lines own their axis colors.
export function gridAxes(grid:boolean,axes:boolean,vertical:number){
  return grid&&axes&&Math.abs(vertical)>referenceGrid.orthographic[0];
}

function smoothstep([low,high]:readonly [number,number],value:number){
  const t=Math.max(0,Math.min(1,(value-low)/(high-low)));
  return t*t*(3-2*t);
}

export function gridVisibility(spacing:number,rayZ:number,perspective:boolean){
  return smoothstep(referenceGrid.spacing,spacing)*
    smoothstep(perspective?referenceGrid.perspective:referenceGrid.orthographic,Math.abs(rayZ));
}
