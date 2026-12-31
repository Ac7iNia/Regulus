/** Source coordinates are hints for constrained construction, never substitutes for missing inputs. */
export interface GgbRef {
  label:string;
  kind:string;
  sourceType?:string;
  cone?:GgbRecipe['cone'];
  region?:string;
  parameter?:string;
  listKind?:string;
  allowOutlyingIntersections?:boolean;
  coords?:string[];
  vertices?:string[];
  original?:string;
  sibling?:string;
  planes?:readonly [GgbRef,GgbRef];
}
export interface GgbRecipe {
  kind:string;
  body:string;
  cone?:{base:string[];apex:string[];u:string[];v:string[]};
  parameter?:string;
  xy?:[string,string];
  region?:string;
  listKind?:string;
  vertices?:string[];
  part?:string;
  hint?:string[];
  carrier?:string;
  tick?:number;
  sectionNormal?:true;
  alternate?:string;
  planes?:readonly [GgbRef,GgbRef];
}
export interface GgbNode extends GgbRecipe {
  label:string;
  originalLabel?:string;
  visible?:boolean;
  initiallyUndefined?:boolean;
  appearance?:import('@projective3d/contracts').Appearance;
  internal?:boolean;
}
export const ggbTimeout='GGB 试算超时';
export interface GgbPlan {
  steps:GgbNode[][];
  view?:import('./ggbView.ts').GgbView;
  pageTexts?:import('@projective3d/document').PageText[];
  pointGroups?:{after:number;normals?:string[];outputs:{label:string;hint:string[]}[]}[];
}
