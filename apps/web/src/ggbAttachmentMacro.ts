import type {GgbTag} from './geogebraFile.ts';
import type {GgbRecipe,GgbRef} from './ggbTypes.ts';
import {ninePointQuadric} from './ggbTangent.ts';
import {decimal} from './ggbSlider.ts';

type Catalog=ReadonlyMap<string,GgbTag|null>;
const point='point3d',line='line3d',plane='plane3d',conic='conic3d',quadric='quadric';
type Step=[command:string,inputs:number[],...outputs:string[]];

function slots(tag:GgbTag,key:string):string[]{
  const fields=tag.children.filter(t=>t.name===key);
  if(fields.length!==1)return [];
  const attrs=fields[0].attrs;
  const names=Object.keys(attrs).map((_,i)=>attrs['a'+i]);
  return names.every(Boolean)?names:[];
}

// References in a pattern count input slots first, followed by each command's
// ordered outputs. Both the graph and the types must match. User-defined
// commands shadowing any native step must take the ordinary expansion path.
function matches(macro:GgbTag,catalog:Catalog,types:string[],steps:Step[],nested?:string){
  const labels=slots(macro,'macroInput'),outputs=slots(macro,'macroOutput');
  const body=macro.children.filter(t=>t.name==='construction');
  if(body.length!==1||labels.length!==types.length||outputs.length!==1)return false;
  const commands=body[0].children.filter(t=>t.name==='command');
  const elements=body[0].children.filter(t=>t.name==='element');
  if(commands.length!==steps.length||body[0].children.length!==commands.length+elements.length)return false;
  const declared=new Map(elements.map(t=>[t.attrs.label,t.attrs.type]));
  if(declared.size!==elements.length||labels.some((label,i)=>declared.get(label)!==types[i]))return false;
  for(const [i,[name,refs,...kinds]] of steps.entries()){
    const command=commands[i],ins=slots(command,'input'),outs=slots(command,'output');
    if(command.attrs.name!==name||catalog.has(name)&&!(i===steps.length-1&&name===nested)||
      ins.length!==refs.length||ins.some((s,j)=>s!==labels[refs[j]])||
      outs.length!==kinds.length||outs.some((s,j)=>declared.get(s)!==kinds[j]))return false;
    labels.push(...outs);
  }
  return outputs[0]===labels.at(-1)&&labels.length===declared.size&&new Set(labels).size===labels.length;
}

// In a complete quadrangle the two diagonal intersections on NO form
// (N,O;P,Q)=-1. Neither the auxiliary plane point nor the point on NR
// enters the final harmonic conjugation. Harmonic checks collinearity.
const harmonic:Step[]=[
  ['Line',[1,2],line],['OrthogonalPlane',[0,3],plane],['PointIn',[4],point],
  ['Line',[1,5],line],['Line',[5,2],line],['Point',[6],point],['Line',[0,8],line],
  ['Intersect',[7,9],point],['Line',[1,10],line],['Line',[2,8],line],
  ['Intersect',[11,12],point],['Line',[13,5],line],['Intersect',[3,14],point]
];

// Each section polar is the restriction of X^T Q P = 0 to that section.
// Their intersection and a point on each line span the same polar plane.
const polar:Step[]=[
  ['Axes',[1],line,line,line],['Plane',[0,4],plane],['Plane',[0,3],plane],
  ['IntersectPath',[5,1],conic],['IntersectPath',[6,1],conic],
  ['Polar',[0,7],line],['Polar',[0,8],line],['Intersect',[10,9],point],
  ['Point',[10],point],['Point',[9],point],['Plane',[11,12,13],plane]
];

function ninePointBody(tag:GgbTag){
  const keys=slots(tag,'macroInput'),outputs=slots(tag,'macroOutput');
  const body=tag.children.filter(t=>t.name==='construction');
  if(keys.length!==9||outputs.length!==1||new Set([...keys,...outputs]).size!==10||body.length!==1)return false;
  const elements=body[0].children.filter(t=>t.name==='element');
  const types=new Map(elements.map(t=>[t.attrs.label,t.attrs.type]));
  if(elements.length!==10||keys.some(k=>types.get(k)!==point)||types.get(outputs[0])!==quadric)return false;
  const formulas=new Map<string,string>();
  for(const t of body[0].children){
    if(t.name==='element')continue;
    if(t.name!=='expression'||formulas.has(t.attrs.label)||!types.has(t.attrs.label))return false;
    formulas.set(t.attrs.label,t.attrs.exp);
  }
  const refs=new Map(keys.map((label,i)=>[label,{kind:'点',label:'P'+i}]));
  return !!ninePointQuadric(formulas.get(outputs[0]),refs);
}

// Reject repeated or missing samples. Only this distinctness test uses
// template coordinates, none of them supplies an argument in the drawing.
function distinctSamples(body:GgbTag){
  const samples=new Set<string>();
  for(const element of body.children){
    if(element.name!=='element'||element.attrs.type!==point)continue;
    const coords=element.children.filter(t=>t.name==='coords');
    if(coords.length!==1)return false;
    const {x,y,z,w}=coords[0].attrs;
    if(decimal(w)!=='1')return false;
    samples.add([x,y,z].map(decimal).join(','));
  }
  return samples.size===9;
}

export function attachmentMacro(tag:GgbTag,inputs:readonly GgbRef[],outputs:readonly GgbRef[],
  _helper:(recipe:GgbRecipe)=>GgbRef,catalog:Catalog):GgbRecipe|undefined{
  if(outputs.length!==1)return;
  const labels=inputs.map(p=>p.label),kinds=inputs.map(p=>p.kind).join(','),hint=outputs[0].coords;
  if(kinds==='点,点,点'&&matches(tag,catalog,[point,point,point],harmonic))
    return {kind:'点',body:'Harmonic('+[labels[1],labels[2],labels[0]].join(',')+')',hint};
  if((kinds==='点,球'||kinds==='点,二次曲面')&&matches(tag,catalog,[point,quadric],polar))
    return {kind:'平面',body:'PolarPlane('+labels.join(',')+')',hint};
  if(kinds!=='直线,直线,直线'||catalog.has('Determinant'))return;
  const body=tag.children.find(t=>t.name==='construction');
  if(!body)return;
  const nested=body.children.filter(t=>t.name==='command').at(-1)?.attrs.name;
  const tool=nested&&catalog.get(nested);
  if(!tool||!nested||!ninePointBody(tool))return;
  // Three distinct zeros force a quadratic restricted to a line to vanish
  // identically. Quadric(lines) checks the required pairwise skew condition.
  const ruled:Step[]=[1,1,1,0,0,0,2,2,2].map(i=>['Point',[i],point]);
  ruled.push([nested,[3,4,5,6,7,8,9,10,11],quadric]);
  if(!matches(tag,catalog,[line,line,line],ruled,nested)||!distinctSamples(body))return;
  return {kind:'二次曲面',body:'Quadric('+labels.join(',')+')'};
}
