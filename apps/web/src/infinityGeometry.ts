import type {ExactComplexInput as Z,GeometryValue as V,KernelPort} from '@projective3d/contracts';
import {compute,geometryRequest,worldEquation} from '@projective3d/library';
import {infinityDirections,tetraDirections} from '@projective3d/basic';
import type {SavedViews} from './workspaceViews.ts';

export type Settings=NonNullable<SavedViews['infinityView']>;
export type Axis=[number,number,number];
export type Layer='objects'|'lines'|'planes'|'curves'|'surfaces'|'segments'|'vectors'|'face'|'edge'|'diagonal'|'normal';
export type Item={owner:string;key:string;layer:Layer;kind:'point'|'line'|'curve'|'absolute';command?:string;index?:number;
  h?:Axis;exact?:string[];multiplicity?:number;terms?:{coefficient:number;exact:string;powers:readonly number[]}[];suffix?:string;reason?:string};
export const standard:Axis[]=[[1,0,0],[0,1,0],[0,0,1]];
export const charts=['XY','YZ','ZX'] as const;
export const home={x:0,y:0,span:6};
export const defaults:Settings={chart:'XY',camera:home,hidden:[],labels:{},layers:{
  grid:true,axes:true,labels:true,snap:true,multiplicity:true,objects:true,lines:true,planes:true,curves:true,surfaces:true
}};
export function basisOf(s:Settings){
  const i=charts.indexOf(s.chart);
  return s.basis??[...standard.slice(i),...standard.slice(0,i)];
}
export const dot=(a:Axis,b:Axis)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const local=(h:Axis,b:Axis[])=>b.map(e=>dot(e,h)) as Axis;
export const world=(x:number,y:number,b:Axis[])=>standard.map((_,j)=>x*b[0][j]+y*b[1][j]+b[2][j]) as Axis;
export function orient(n:Axis,axis?:Axis){
  const unit=(a:Axis)=>{const r=Math.hypot(...a);if(!r||!Number.isFinite(r))throw Error('无法确定坐标轴');return a.map(x=>x/r) as Axis;};
  const cross=([a,b,c]:Axis,[x,y,z]:Axis):Axis=>[b*z-c*y,c*x-a*z,a*y-b*x];
  const w=unit(n),u=axis??standard[+(Math.abs(w[0])>.95)];
  const y=unit(cross(w,unit(u)));
  return [unit(cross(y,w)),y,w];
}
const zero=(z:Z)=>typeof z==='string'?z==='0':z[0]==='0'&&z[1]==='0';
const repr=(z:Z)=>typeof z==='string'?z:z[1]==='0'?z[0]:'Complex('+z.join(',')+')';
const ideal=(v:V)=>v.points.length===2&&v.points.every(p=>zero(p[3]));
const horizon=(p:readonly Z[])=>p.slice(0,3).every(zero)&&!zero(p[3]);
const quadPowers=[[2,0,0],[0,2,0],[0,0,2],[],[1,1,0],[1,0,1],[],[0,1,1],[],[]];

// Geometry stays in the evaluation graph. These disposable rows carry a recipe
// for extraction, never sampled world points for constructing dependencies.
export function infinityItems(owner:string,v:V,kernel:KernelPort):Item[]{
  const rows:Item[]=[];
  function add(layer:Layer,kind:Item['kind'],command?:string,index?:number):Item{
    const key=[owner,command??'self',index??0].join('/');
    const item:Item={owner,key,layer,kind,command,index};
    rows.push(item);return item;
  }
  function number(z:Z){
    if(typeof z!=='string'&&z[1]!=='0')return NaN;
    const source=typeof z==='string'?z:z[0];
    if(/^-?\d{1,14}$/.test(source))return Number(source);
    const reply=kernel.evaluate({protocolVersion:1,op:'real',source});
    return reply.status==='exact'?(reply.value as {approximation:number}).approximation:NaN;
  }
  function coordinates(row:Item,c:readonly Z[]){
    const d=c.slice(0,3);
    row.exact=d.map(repr);
    const a=d.map(number) as Axis;
    if(a.every(Number.isFinite)&&Math.hypot(...a)>0)row.h=a;
    else row.reason=d.some(z=>typeof z!=='string'&&z[1]!=='0')?'虚':'坐标超出显示范围';
  }
  const call=(name:string,inputs:V[]=[])=>compute(kernel,geometryRequest(name,inputs)) as V;
  const pole=(l:V)=>call('Pole',[l,call('AbsoluteConic')]).coordinates!;
  if(v.approximate||v.precision&&v.precision.tier!=='exact'){
    if(v.previewHomogeneous?.[3]===0){
      const a=v.previewHomogeneous.slice(0,3) as Axis;
      if(a.every(Number.isFinite)&&Math.hypot(...a))add('objects','point').h=a;
    }
    return rows;
  }
  if(v.kind==='point'&&v.coordinates&&zero(v.coordinates[3])){
    const row=add('objects','point');coordinates(row,v.coordinates);row.multiplicity=v.multiplicity;
  }else if(v.kind==='line'||v.kind==='segment'){
    if(ideal(v))coordinates(add('objects','line'),pole(v));
    else coordinates(add(v.kind==='segment'||v.extent==='ray'?'segments':'lines','point','InfinitySection'),call('IdealPoint',[v]).coordinates!);
  }else if(v.kind==='plane'&&v.coordinates&&!horizon(v.coordinates)){
    coordinates(add('planes','line','InfinityLine'),v.coordinates);
  }else if(v.kind==='vector'&&v.vector?.components.some(x=>!zero(x))){
    coordinates(add('vectors','point','VectorDirection'),v.vector.components);
  }else if(v.kind==='tetrahedron'){
    const data=tetraDirections(v,kernel);
    for(const layer of ['face','edge','diagonal','normal'] as const)data[layer].forEach((part,i)=>{
      const row=add(layer,part.kind==='point'?'point':'line','TetraDirection'+layer[0].toUpperCase()+layer.slice(1),i+1);
      row.suffix=({face:'f',edge:'e',diagonal:'d',normal:'n'})[layer]+(i+1);
      coordinates(row,part.kind==='point'?part.coordinates!:pole(part));
    });
  }else if(v.kind==='sphere'||v.absolute==='conic'){
    add(v.kind==='sphere'?'surfaces':'objects','absolute',v.kind==='sphere'?'InfinitySection':undefined);
  }else if(['curve','circle','surface','quadric'].includes(v.kind)){
    const surface=v.kind==='surface'||v.kind==='quadric';
    const forms=v.equations?.map(worldEquation);
    const hasW=forms?.findIndex(f=>f.degree===1&&f.terms.length===1&&f.terms[0].powers[3]===1)??-1;
    const contained=!!v.plane&&horizon(v.plane)||hasW>=0;
    if(surface||contained){
      const row=add(surface?'surfaces':'objects','curve',surface?'InfinitySection':undefined);
      const f=forms?.[hasW===0?1:0];
      const terms=v.coefficients?.length===10?v.coefficients.flatMap((c,i)=>quadPowers[i].length&&!zero(c)?
        [{powers:quadPowers[i],coefficient:number(c),exact:repr(c)}]:[]):f?.terms.filter(t=>!t.powers[3]).map(t=>({powers:t.powers,coefficient:number(t.coefficient),exact:repr(t.coefficient)}));
      if(terms?.length)row.terms=terms;
      if(terms?.length&&terms.every(t=>Number.isFinite(t.coefficient))){
        if((f?.degree??2)>24)row.reason='次数超过预览范围';
      }else row.reason=terms?.length===0?'包含整个无穷远平面':'无可用实截面预览';
    }else{
      for(const p of infinityDirections(v,kernel)){
        const row=add('curves','point','InfinityPoint',p.index);
        row.multiplicity=p.multiplicity;row.suffix=String(p.index);coordinates(row,p.coordinates);
      }
    }
  }
  return rows;
}

// Standard charts are permutations. Preserve exact coefficients even for
// conjugate components that have no real drawing to sample.
export function sectionEquation(item:Item,chart?:Settings['chart'],affine=false){
  const symbols=chart?'uvt':'xyz',start=chart?charts.indexOf(chart):0;
  const terms=item.terms?.map(({powers,exact},index)=>{
    let monomial='';
    for(let i=0;i<(affine?2:3);i++){
      const power=powers[(i+start)%3];
      if(power)monomial+=symbols[i]+(power===1?'':power===2?'²':power===3?'³':'^'+power);
    }
    const simple=/^-?\d+(?:\/\d+)?$/.test(exact);
    const negative=simple&&exact.startsWith('-');
    const magnitude=negative?exact.slice(1):exact;
    const factor=monomial&&magnitude==='1'?'':simple?magnitude:'('+magnitude+')';
    return (index?(negative?' - ':' + '):negative?'-':'')+factor+monomial;
  });
  return terms?.length?terms.join('')+' = 0':'w = 0';
}
