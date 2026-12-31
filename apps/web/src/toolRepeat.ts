import type {ConstructionDefinition as Definition,ObjectKind} from '@projective3d/contracts';
import {formerPickers} from './toolShelf.ts';

export type ToolMode='once'|'repeat'|'chain'|'fixed';
type Anchor={label:string;keep(inputs:readonly Definition[]):Definition[]};

const first=(label:string,n=1):Anchor=>({label,keep:inputs=>inputs.slice(0,n)});
const matching=(label:string,...kinds:ObjectKind[]):Anchor=>({
  label,keep:inputs=>inputs.filter(input=>kinds.includes(input.kind)).slice(0,1)
});
// A frame can be supplied as one object (in either pick order), or as
// ordered vertices. The construction must keep exactly the representation
// the user supplied. Never manufacture a tetrahedron for a repeated tool.
function frame(kind:'triangle'|'tetrahedron',count:number):Anchor{
  return {label:'固定标架',keep(inputs){
    const object=inputs.find(input=>input.kind===kind);
    return object?[object]:inputs.filter(input=>input.kind==='point').slice(0,count);
  }};
}
const start=first('固定起点'),input=first('固定首项'),tetrahedron=frame('tetrahedron',4);
const quadric=matching('固定二次曲面','quadric','sphere'),curve=matching('固定曲线','curve');
const polarity=matching('固定配极对象','curve','circle','quadric','sphere','lineFamily');
const foci=first('固定焦点',2);
const involution:Anchor={label:'固定等度共轭',keep:inputs=>inputs.slice(0,-1)};
const anchors:Partial<Record<string,Anchor>>={
  Segment:start,Vector:start,Ray:start,Line:input,Midpoint:input,Distance:input,
  Angle:input,AngleBisector:input,AngleBisectorPlane:input,DihedralAngle:first('固定棱',2),
  CircleAxisPoint:matching('固定轴线','line','segment'),
  AutoPlane:input,ParallelLine:input,ParallelPlane:input,PerpendicularLine:input,PerpendicularPlane:input,
  AutoIntersect:input,AutoIntersectPoint:input,AutoIntersectCurve:input,
  SphereCenterPoint:first('固定球心'),CircleCenterPointPlane:matching('固定圆心','point'),
  Ellipse:foci,Hyperbola:foci,Parabola:matching('固定准线','line','segment'),
  Isoconjugation:tetrahedron,Isoconjugate:involution,PivotQuartic:involution,ComplexQuartic:involution,PivotSeptic:involution,
  SteinerQuartic:tetrahedron,ReflectionSphereQuintic:tetrahedron,PedalSphereTangentOctic:tetrahedron,
  Isogonal:tetrahedron,NearPoint:tetrahedron,FarPoint:tetrahedron,TriangleIsogonal:frame('triangle',3),
  Tangent:curve,OsculatingPlane:curve,NullPolarity:curve,
  Polarity:polarity,PolarPlane:quadric,Pole:polarity,PolarLine:polarity,
  Harmonic:{label:'固定两点或两线',keep(inputs){
    const lines=inputs.filter(input=>input.kind==='line'||input.kind==='segment');
    return lines.length===2?lines:inputs.slice(0,2);
  }}
};

const repeatByDefault=new Set(['Point','Segment','Ray','Vector']);
const basic:readonly ToolMode[]=['once','repeat'];
const fixed:readonly ToolMode[]=[...basic,'fixed'];
const chain:readonly ToolMode[]=[...basic,'chain','fixed'];

export function repeatOptions(tool:string|null){
  const anchor=tool?anchors[tool]:undefined;
  const initial:ToolMode=tool&&repeatByDefault.has(tool)?'repeat':'once';
  return {
    initial,
    modes:tool==='Segment'||tool==='Vector'?chain:anchor?fixed:basic,
    fixedLabel:anchor?.label
  };
}

const modeKey=(tool:string)=>'projective3d.toolMode.'+tool;
export function preferredMode(tool:string|null){
  const {initial,modes}=repeatOptions(tool);
  if(tool&&typeof window!=='undefined'){
    try{
      for(const id of [tool,...(formerPickers.get(tool)??[])]){
        const stored=window.localStorage.getItem(modeKey(id));
        const choice=modes.find(mode=>mode===stored);
        if(choice)return choice;
      }
    }catch{/* Storage may be disabled. */}
  }
  return initial;
}
export function rememberMode(tool:string,mode:ToolMode){
  if(typeof window!=='undefined'){
    try{window.localStorage.setItem(modeKey(tool),mode);}
    catch{/* The current pane still keeps its mode. */}
  }
}

// Only return committed inputs, never preview positions, intermediate
// definitions, computed points or new aliases of existing objects.
export function nextInputs(tool:string,mode:ToolMode,inputs:readonly Definition[]){
  if(mode==='chain')return inputs.slice(-1);
  return mode==='fixed'?anchors[tool]?.keep(inputs)??[]:[];
}
