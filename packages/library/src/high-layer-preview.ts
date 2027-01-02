import type {DisplayVector3,Equation,PlaneSection,SampledMap} from '@projective3d/contracts';
import {boxRadius,displayPosition} from './affine-trace.ts';
import {planeProjection,worldEquation} from './common-surface.ts';
import {ellipsoidCap} from './ellipsoid-cap.ts';
import {thinEllipsoid} from './ellipsoid-preview.ts';
import {checkEllipsoidMesh} from './ellipsoid-precision.ts';
import {equationMemo} from './equation-revision.ts';
import {isAlgebraicEquation} from './equations.ts';
import {localPowerPreview} from './local-power-chart.ts';
import {localPowerForm,type PowerForm} from './local-power-form.ts';
import {obliqueShells} from './oblique-shells.ts';
import {coefficient,numeric,plus,times,type Rational as Q} from './polynomial.ts';
import {offsetShells} from './offset-power-shells.ts';
import {perturbedPowerPreview} from './power-perturbation.ts';
import type {Projection} from './power-preview.ts';
import {centralQuadric,ellipsoidChart,type CentralQuadric} from './quadric-chart.ts';
import {compare,difference,divide,encode,negate,zero} from './roots.ts';
import {surfaceProduct} from './surface-product.ts';
import {highComposition,layerLevels,surfaceSupport} from './surface-support.ts';

type Section={projection:Projection;plane:Equation};
const certified={status:'verified' as const,unresolved:0};
const numberOf=(x:Q)=>numeric(encode(x));
const absolute=(q:Q)=>q[0]<0n?negate(q):q;
function tooClose(count:number,section:Section|undefined,point:boolean){
  const unit=point?'个实分量':section?'条实截线':'层实曲面';
  return new Error('已确认 '+count+' '+unit+', 间距超出显示精度');
}

function join(meshes:SampledMap[],curve:boolean):SampledMap{
  if(!meshes.length)throw new Error('当前仿射片内没有实分量');
  const vertices:number[]=[],indices:number[]=[],normals:number[]=[],isolated:DisplayVector3[]=[];
  const parts:{start:number;count:number}[]=[];
  for(const mesh of meshes){
    const offset=vertices.length/3;
    for(const part of mesh.parts??[])parts.push({start:indices.length+part.start,count:part.count});
    for(const x of mesh.vertices)vertices.push(x);
    for(const x of mesh.normals)normals.push(x);
    for(const k of mesh.indices)indices.push(k+offset);
    if(mesh.isolated)isolated.push(...mesh.isolated);
  }
  const unresolved=meshes.reduce((s,m)=>s+(m.coverage?.unresolved??0),0);
  const coverage:SampledMap['coverage']=unresolved?{status:'partial',unresolved,reason:'部分边界片段未分离'}:
    meshes.every(m=>m.coverage?.status==='verified')?certified:{status:'unverified',unresolved:0};
  return {vertices,normals,indices,coverage,...curve&&{parts},...isolated.length&&{isolated},
    ...(meshes.length>1||meshes.some(m=>m.preserveVertexPrecision))&&{preserveVertexPrecision:true as const}};
}

function quadric(q:CentralQuadric,radius:number,n:number,orientation:number):SampledMap|undefined{
  if(!q.constant[0]){
    const r=boxRadius(radius);
    if(q.center.some(x=>compare(absolute(x),r)>0n))return;
    return {vertices:[],indices:[],normals:[],isolated:[displayPosition(q.center)],coverage:certified};
  }
  const chart=ellipsoidChart(q);
  const shell=chart&&thinEllipsoid({...chart,sign:orientation},radius,n,true);
  if(shell){
    checkEllipsoidMesh(q,shell,orientation);
    return {...shell,coverage:certified};
  }
}

const composition=equationMemo(e=>{
  try{return highComposition(e);}catch{return;}
});

// A radial gap in the local chart can disappear on a short or skewed
// world axis. Bound the smallest singular value of its linear map by
// the reciprocal Frobenius norm of the inverse (or left inverse).
function separation(vectors:number[][]){
  const scale=Math.max(...vectors.flat().map(Math.abs));
  const [a,b,c]=vectors.map(v=>v.map(x=>x/scale));
  const cross=(x:number[],y:number[])=>[0,1,2].map(i=>x[(i+1)%3]*y[(i+2)%3]-x[(i+2)%3]*y[(i+1)%3]);
  const ab=cross(a,b);
  const altitude=c?Math.abs(ab.reduce((s,x,i)=>s+x*c[i],0))/Math.hypot(...ab,...cross(a,c),...cross(b,c)):
    Math.hypot(...ab)/Math.hypot(...a,...b);
  return {altitude:altitude*scale,scale};
}

// Exact identity F=P(H), H positive definite after translation. Isolate
// the distinct levels of P including the even roots. An exact comparison
// against each isolating interval keeps the multiplicities and signs.
function nested(e:Equation,radius:number,n:number,section?:Section){
  const result=composition(e);
  if(!result)return;
  const {h,p}=result;
  const q=h.degree===2?centralQuadric(section?[section.plane,h]:[h]):undefined;
  const power=h.degree>2?localPowerForm(h,section?.projection):undefined;
  if(!q&&!power||q&&(q.free.length||q.axes.some(a=>a.weight[0]<=0n))||
    power&&(power.tilt||power.exact.powers.some(a=>a.weight[0]<=0n)))return;
  const origin=q?times(q.constant,[1n,2n]):negate(power!.exact.level);
  const center=q?q.center.map(numberOf):power!.center;
  let levels;
  try{levels=layerLevels(p,result.sign,origin);}catch{return;}
  if(!levels||n*n*levels.length>120000)return;
  const vectors=q?ellipsoidChart({...q,constant:[-2n,1n]})?.vectors:
    power!.exact.powers.map(({weight},i)=>power!.exact.inverse.map(v=>numberOf(v[i])/numberOf(weight)**(1/h.degree)));
  if(!vectors)return;
  const {altitude,scale}=separation(vectors);
  let previous=Infinity;
  const meshes:SampledMap[]=[];
  for(const {value:distance,orientation,rounded} of levels.reverse()){
    const extent=numberOf(distance)**(1/h.degree);
    if(!Number.isFinite(extent))throw new Error('分量大小超出显示精度');
    if(previous!==Infinity&&
      !((previous-extent)*altitude>128*Number.EPSILON*Math.max(previous*scale,...center.map(Math.abs))))
      throw tooClose(levels.length,section,levels.some(l=>!l.value[0]));
    previous=extent;
    if(q){
      const mesh=quadric({...q,constant:times(distance,[-2n,1n])},
        rounded?radius*(1-64*Number.EPSILON):radius,n,orientation);
      if(!mesh)return;
      meshes.push(mesh);
    }else{
      const terms=[...h.terms],level=plus(distance,origin);
      if(level[0])terms.push({powers:[0,0,0,h.degree],coefficient:encode(negate(level))});
      const layer=orientation>0?terms:terms.map(t=>({...t,coefficient:encode(negate(coefficient(t.coefficient)))}));
      const mesh=localPowerPreview({degree:h.degree,terms:layer},radius,n,section?.projection,rounded);
      if(!mesh)return;
      meshes.push(mesh);
    }
  }
  return join(meshes,!!section);
}

// A separating slab proves that each closed factor has a constant sign
// on the other. It also excludes an unexamined common singular locus.
function separate(q:CentralQuadric,p:PowerForm){
  const {inverse,powers,level}=p.exact;
  for(const j of [0,1,2]){
    const gap=times(absolute(difference(q.center[j],inverse[j][3])),[1n,2n]);
    const square=q.axes.reduce((s,a)=>plus(s,times(divide(negate(q.constant),a.weight),
      times(a.direction[j],a.direction[j]))),zero);
    if(compare(square,times(gap,gap))>=0n)continue;
    const active=powers.map((_,i)=>i).filter(i=>inverse[j][i][0]);
    if(active.every(k=>{
      const [a,b]=divide(gap,times([BigInt(active.length),1n],absolute(inverse[j][k])));
      const d=BigInt(p.degree);
      if(Math.max(a.toString(2).length,b.toString(2).length)*p.degree>4096)return false;
      return compare([a**d,b**d],divide(level,powers[k].weight))>0n;
    }))return true;
  }
  return false;
}

function offsetPreview(e:Equation,radius:number,n:number,section?:Section){
  const translated=offsetShells(e,radius,section?.projection.axis);
  if(translated){
    const {layers,limited}=translated;
    if(limited)throw tooClose(layers.length,section,layers.some(l=>l.point));
    const meshes:SampledMap[]=[];
    for(const {equation:form} of layers){
      const q=form.degree===2?centralQuadric(section?[section.plane,form]:[form]):undefined;
      const orientation=q&&q.axes[0].weight[0]<0n?-1:1;
      const mesh=q?quadric(q,radius,n,orientation)??ellipsoidCap(q,radius,n,orientation):
        localPowerPreview(form,radius,n,section?.projection);
      if(!mesh)return;
      meshes.push(mesh);
    }
    // A coincident isolated point may have been removed, leaving a
    // single regular shell. Its contact coordinates still need f64.
    const mesh={...join(meshes,!!section),preserveVertexPrecision:true as const};
    const rays=translated.sameQuadric&&surfaceSupport(e,radius,n)?.rayLayers;
    return rays?{...mesh,rayLayers:rays}:mesh;
  }
  const pair=obliqueShells(e,radius,section?.plane);
  if(pair){
    if(pair.limited)throw tooClose(2,section,false);
    const meshes:SampledMap[]=[];
    for(const {chart,orientation} of pair.layers){
      const mesh=quadric(chart,radius,n,orientation);
      if(!mesh)return;
      meshes.push(mesh);
    }
    return join(meshes,!!section);
  }
}

// Ordinary-degree contours can split the two factors independently
// before ever measuring their separation. Intercept the exact pair
// first, preserving both multiplicities in the unsimplified input.
export function lowLayerPreview(input:Equation,radius:number,n:number,section?:PlaneSection){
  const e=section?.restriction??input;
  if(e.degree<4||e.degree>12||e.degree%2||n>160||e.terms.length>455||isAlgebraicEquation(e))return;
  if(section){
    if(isAlgebraicEquation(section.plane)||section.plane.terms.every(t=>t.powers[3]))return;
    const rows=planeProjection(section.plane),axis=rows.findIndex((r,i)=>!r[i][0]);
    if(axis>=0&&axis<3)return offsetPreview(e,radius,n,{projection:{axis,row:rows[axis]},plane:section.plane});
    return;
  }
  let world;
  try{world=e.frame?worldEquation(e):e;}catch{return;}
  return offsetPreview(world,radius,n);
}

export function highLayerPreview(e:Equation,radius:number,n:number,section?:Section){
  if(e.frame||e.degree<=12||e.degree%2||e.terms.length>512||isAlgebraicEquation(e))return;
  const stack=nested(e,radius,n,section)??offsetPreview(e,radius,n,section);
  if(stack)return stack;
  const factors=surfaceProduct(e);
  if(!factors)return perturbedPowerPreview(e,radius,n,section?.projection);
  const [a,b]=factors,q=centralQuadric(section?[section.plane,a]:[a]),p=localPowerForm(b,section?.projection);
  if(!q||q.free.length||!p||p.tilt||!q.constant[0]||
    q.axes.some(axis=>axis.weight[0]*q.constant[0]>=0n)||!separate(q,p))return;
  const qSign=q.constant[0]<0n?1:-1,pSign=p.exact.powers[0].weight[0]<0n?-1:1;
  const first=quadric(q,radius,n,qSign*pSign);
  if(!first)return;
  const signed=qSign>0?b:{...b,terms:b.terms.map(t=>({...t,coefficient:encode(negate(coefficient(t.coefficient)))}))};
  const second=localPowerPreview(signed,radius,n,section?.projection);
  if(second)return join([first,second],!!section);
}
