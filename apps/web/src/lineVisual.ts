import {objectColors} from '@projective3d/basic';
import {strokeDashArray,type DisplayClip,type DisplaySurfaceStyle,type LineStyle} from '@projective3d/contracts';
import {doubleSixInks,defaultSizeFor,localRange,inheritedStyleFor,compositeRole,type SessionState} from '@projective3d/document';
import {preselectionColor,selectionColor,selectedPointRadius} from '@projective3d/render/preselection';

export const memberRadius=4.4;
export function linePointRadius(style?:LineVisual){
  return style?.selected?selectedPointRadius(memberRadius):style?memberRadius:4.8;
}

export type LineVisual=Pick<DisplaySurfaceStyle,'shading'|'occlude'|'wireStyle'|'wireDensity'>&{
  range?:DisplayClip;
  baseColor:string;color:string;size:number;lineStyle:LineStyle;dash?:string;
  wireframe:boolean;opacity:number;selected:boolean;hovered:boolean;
  labelFontSize?:number;
  labelOffset?:readonly [number,number];
};

// A line can appear in multiple charts, as a point, a trace and a list entry.
// Always resolve it by document ID, independently of chart order and visibility.
export function lineVisuals(state:Pick<SessionState,'definitions'|'defaultStyles'>&Partial<Pick<SessionState,'results'>>,
  selection:string|null|ReadonlySet<string>|readonly string[]=null,hover:string|null=null,previewStyle=false,labelFontSize?:number){
  const inks=doubleSixInks(state.definitions,state.results);
  const byId=new Map(state.definitions.map(d=>[d.id,d]));
  const selectedIds=typeof selection==='string'?new Set([selection]):new Set(selection??[]);
  const cache=new Map<string,LineVisual>();
  return (id:string):LineVisual=>{
    const known=cache.get(id);
    if(known)return known;
    const d=byId.get(id),kind=d?.kind??'line';
    const base=d&&inheritedStyleFor(state.defaultStyles,d,byId),style=d?.appearance;
    const baseColor=inks.get(id)??style?.color??base?.color??objectColors[kind];
    const owner=d&&compositeRole(d)?d.inputs[0]:undefined;
    const selected=!previewStyle&&(selectedIds.has(id)||owner!==undefined&&selectedIds.has(owner));
    const hovered=!previewStyle&&!selected&&hover!==null&&(hover===id||hover===owner);
    const color=selected?selectionColor(baseColor):preselectionColor(baseColor,id,owner,previewStyle?null:hover,selected);
    const lineStyle=style?.lineStyle??base?.lineStyle??'solid';
    const size=style?.size??base?.size??defaultSizeFor(kind);
    const region=d&&kind==='lineFamily'?localRange(kind,d.tool.name,style,base):'unlimited';
    const result={baseColor,color,selected,hovered,lineStyle,size,dash:strokeDashArray(lineStyle,size),labelOffset:style?.labelOffset,
      labelFontSize:style?.labelFontSize??base?.labelFontSize??labelFontSize,
      range:region==='unlimited'?undefined:region,shading:style?.shading??base?.shading,
      occlude:style?.occlude??base?.occlude,wireStyle:style?.wireStyle??base?.wireStyle??lineStyle,
      wireDensity:style?.wireDensity??base?.wireDensity??1,
      wireframe:style?.wireframe??base?.wireframe??false,opacity:style?.opacity??base?.opacity??.5};
    cache.set(id,result);
    return result;
  };
}
