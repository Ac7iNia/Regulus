import type {ConstructionDefinition as Definition,DisplayVector3 as Vec,FrozenNumeric,GeometryValue,ObjectKind} from '@projective3d/contracts';
import {numericCertificate,validPrecision} from './certificate.ts';
import {dd,ddAdd,ddMul,ddSub} from './dd.ts';

const sizes={point:3,line:6,segment:6,plane:9,triangle:9,tetrahedron:12,sphere:4,circle:7,quadric:10,vector:6,scalar:1};
export const frozenKinds=Object.keys(sizes) as (keyof typeof sizes)[];
export const frozenName=(k:string)=>'FrozenNumeric'+k[0].toUpperCase()+k.slice(1);
const label=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=512;
// A vector's anchor positions its glyph. Only the three components are operands.
const operands=(kind:ObjectKind,a:readonly number[])=>kind==='vector'?a.slice(3):a;
function resolvedBasis(a:readonly number[],bound:number){
  const edge=(i:number)=>[a[i]-a[0],a[i+1]-a[1],a[i+2]-a[2]];
  const u=edge(3),scale=Math.max(1,Math.hypot(...a));
  // The sheet and pointer need a resolvable basis even for DD data.
  const uncertainty=8*(bound+32*Number.EPSILON)*scale;
  if(a.length===6)return Math.hypot(...u)>uncertainty;
  const v=edge(6),n=u.map((_,i)=>u[(i+1)%3]*v[(i+2)%3]-u[(i+2)%3]*v[(i+1)%3]);
  const diameter=Math.max(Math.hypot(...u),Math.hypot(...v));
  if(!(Math.hypot(...n)>diameter*uncertainty))return false;
  if(a.length===9)return true;
  const w=edge(9);
  const volume=Math.abs(n.reduce((s,x,i)=>s+x*w[i],0));
  return volume>uncertainty*Math.max(Math.hypot(...n),diameter*Math.hypot(...w));
}
export function readFrozen(kind:ObjectKind,data:unknown):FrozenNumeric{
  const fail=():never=>{throw Error('冻结数值的载体或精度信息无效');};
  if(!data||typeof data!=='object'||!Object.hasOwn(sizes,kind))return fail();
  const {source,sourceId,frameId,world,low,dimension,precision,extent}=data as FrozenNumeric;
  if(!label(source)||!label(sourceId)||frameId!==undefined&&!label(frameId)||
    !Array.isArray(world)||world.length!==sizes[kind as keyof typeof sizes]||
    !world.every(x=>Number.isFinite(x)&&(kind==='scalar'||kind==='quadric'||Math.abs(x)<=1e8))||
    !Number.isInteger(dimension)||Math.abs(dimension)>1024||
    kind!=='scalar'&&kind!=='vector'&&dimension!==(kind==='quadric'?0:1)||
    (kind==='line'?extent!=='line'&&extent!=='ray':kind==='segment'?extent!=='segment':extent!==undefined)||
    (kind==='circle'||kind==='sphere')&&!(world[3]>0)||
    kind==='quadric'&&!world.some(x=>x!==0)||
    precision?.tier!=='certified-numeric'||!['f64','dd'].includes(precision.mode)||precision.certified!==true||
    precision.errorKind!==undefined&&precision.errorKind!=='estimate'||
    !numericCertificate(precision.mode,precision.residual,precision.errorBound).certified)return fail();
  const {mode,residual,errorBound}=precision;
  if(['line','segment','plane','triangle','tetrahedron'].includes(kind)&&!resolvedBasis(world,errorBound))return fail();
  if(mode==='dd'){
    const words=operands(kind,world);
    if(!Array.isArray(low)||low.length!==words.length||errorBound<=0)return fail();
    for(const [i,hi] of words.entries()){
      const lo=low[i];
      if(!Number.isFinite(lo)||Math.abs(lo)>Math.abs(hi)*Number.EPSILON||hi+lo!==hi)return fail();
    }
    if(kind==='circle'){
      const norm2=words.slice(4).reduce((s,hi,i)=>{
        const x=dd(hi,low[4+i]);
        return ddAdd(s,ddMul(x,x));
      },dd(0));
      if(Math.abs(ddSub(norm2,dd(1)).hi)>1e-28)return fail();
    }
  }else if(low!==undefined||errorBound<Number.EPSILON||
    kind==='circle'&&Math.abs(Math.hypot(...world.slice(4))-1)>errorBound+8*Number.EPSILON)return fail();
  return {source,sourceId,...frameId&&{frameId},world:[...world],dimension,...extent&&{extent},
    ...low&&{low:[...low]},precision:{...numericCertificate(mode,residual,errorBound),
      ...precision.errorKind==='estimate'&&{errorKind:'estimate' as const}}};
}

export function freezeDefinition(d:Definition,v:GeometryValue,frameId?:string):Definition|undefined{
  const c=v.precision;
  if(!v.approximate||!validPrecision(v)||v.kind!==d.kind||c?.tier!=='certified-numeric'||d.parameters.frozen||
    !numericCertificate(c.mode,c.residual,c.errorBound).certified)return;
  const {kind,previewBall:b}=v;
  // Keep the vector components separately from the origin to avoid subtractive cancellation.
  const world=kind==='scalar'?[v.scalar?.approximation]:kind==='point'?v.previewPoint:
    kind==='vector'&&v.previewVector?[...(v.previewBasis?.[0]??[0,0,0]),...v.previewVector]:
    kind==='quadric'?v.previewQuadric:b?[...b.center,b.radius,...b.normal??[]]:v.previewBasis?.flat();
  if(!world)return;
  const pairs=kind==='scalar'&&v.scalar?.numericPair?[v.scalar.numericPair]:v.numericComponents;
  if(c.mode==='dd'&&(!pairs||!pairs.every((x,i)=>x.hi===world[i+(kind==='vector'?3:0)])))return;
  const low=c.mode==='dd'?pairs?.map(x=>x.lo):undefined;
  const precision=c.mode==='dd'?c:{...numericCertificate('f64',c.residual,c.errorBound+Number.EPSILON),
    ...c.errorKind==='estimate'&&{errorKind:'estimate' as const}};
  const dimension=v.scalar?.dimension??v.previewVectorDimension??(kind==='quadric'?0:1);
  const extent=kind==='line'?v.extent??'line':kind==='segment'?'segment':undefined;
  try{
    const frozen=readFrozen(kind,{world,low,dimension,extent,precision,source:d.tool.name,sourceId:d.id,frameId});
    return {...d,inputs:[],parameters:{frozen},tool:{package:'projective3d.basic',version:'0.1.0',name:frozenName(kind)}};
  }catch{return;}
}

export function frozenValue(d:Definition):GeometryValue{
  const kind=d.kind;
  const {world:a,low,dimension,precision,extent}=readFrozen(kind,d.parameters.frozen);
  const pairs=low&&operands(kind,a).map((hi,i)=>({hi,lo:low[i]}));
  const vec=(i:number):Vec=>[a[i],a[i+1],a[i+2]];
  const base:GeometryValue={kind,approximate:true,precision,points:[],...pairs&&kind!=='scalar'&&{numericComponents:pairs}};
  switch(kind){
    case 'point':return {...base,previewPoint:vec(0)};
    case 'scalar':return {...base,scalar:{approximation:a[0],dimension,...pairs&&{numericPair:pairs[0]}}};
    case 'vector':return {...base,previewBasis:[vec(0),[a[0]+a[3],a[1]+a[4],a[2]+a[5]]],
      previewVector:vec(3),previewVectorDimension:dimension};
    case 'sphere':case 'circle':return {...base,previewBall:{center:vec(0),radius:a[3],...kind==='circle'&&{normal:vec(4)}}};
    case 'quadric':return {...base,previewQuadric:a};
    default:return {...base,extent,previewBasis:Array.from({length:a.length/3},(_,i)=>vec(i*3))};
  }
}
