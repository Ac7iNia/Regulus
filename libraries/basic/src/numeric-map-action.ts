import type {ConstructionDefinition,ConstructionResult,GeometryValue,KernelPort} from '@projective3d/contracts';
import {geometryRequest,numericCertificate,output} from '@projective3d/library';
import {NumericCheck,trusted,uncertain} from './numeric-vector.ts';
import {affineFrame,apply,coefficients,coordinateResult,multiply,normalize,pairs,pointCoordinates,projectiveValue,transformLine,transpose,wedge} from './numeric-projective.ts';
import {quantities} from './quantities.ts';
import {checkedInverse,form,matrixNorm,projectiveInput} from './numeric-polarity.ts';
import {action,canonical,canonicalMatrix,formMatrix,numericMatrix,pullback,readMatrix,type Matrix,type Row} from './numeric-map-matrix.ts';
import {conicImage} from './numeric-map-conic.ts';
import {affineMaps,exactZero,isAffine,knownZeros} from './numeric-map-horizon.ts';

export const mapTool=(name:string)=>/^(?:Bary)?(?:(?:MapImage|MapStrictImage|MapPreimage|Transform)(?:Point|Line|Plane|Sphere|Quadric|Circle|Curve)|ProjectiveMap(?:Lists|Pairs)?|MapMatrix|ProjectiveFrame(?:Lists)?|Projectivity(?:Lists)?|(?:Point|Plane|Quadric|Line)FromMatrix|Plucker)(?:Points)?$/.test(name)
  ||/^(?:InverseMap|ComposeMaps|BaryProjectiveFramePointsLists|BaryProjectivityPointsLists)$/.test(name);

export function mapInputs(name:string,values:readonly GeometryValue[],kernel:KernelPort,check:NumericCheck){
  if(!values.every(trusted))return uncertain();
  const n=name.startsWith('Bary')?(values[0].kind==='tetrahedron'?1:4):0;
  const chart=n?affineFrame(values.slice(0,n),kernel,check):undefined;
  return {chart,objects:values.slice(n)};
}
type Chart=ReturnType<typeof affineFrame>|undefined;
export function worldAction(v:GeometryValue,chart:Chart,kernel:KernelPort,check:NumericCheck,inverse=false){
  const m=readMatrix(v,kernel,true);
  if(inverse){
    const h=action(m,check);
    check.amplify(h.condition);
    return action(h.inv,check);
  }
  if(!chart)return action(m,check);
  const local=action(m,check);
  const world=multiply(chart.toWorld,multiply(local.world,chart.inverse));
  check.amplify(matrixNorm(chart.toWorld)*local.gain*matrixNorm(chart.inverse)/matrixNorm(world));
  return action(world,check);
}

function exactMatrixInFrame(d:ConstructionDefinition,values:readonly GeometryValue[],kernel:KernelPort){
  // The local entries are still exact even if the embedding is not.
  // Validate skew/symmetric structure and the Klein relation before a
  // single conversion to doubles, then use the common chart checks.
  const op=d.tool.name.replace(/^Bary/,'').replace(/Points$/,'');
  const r=kernel.evaluate(geometryRequest(op,[values.at(-1)!]));
  if(r.status!=='exact')return uncertain();
  const v=r.value as GeometryValue,row=v.coordinates??v.plucker??v.coefficients;
  if(!row)return uncertain();
  const q=quantities(kernel,[]);
  const args=row.map(z=>{
    if(typeof z!=='string'&&z[1]!=='0')return uncertain();
    return q.evalNode({op:'literal',text:typeof z==='string'?z:z[0]});
  });
  return coordinateResult(d,values.slice(0,-1),args,[],kernel,numericCertificate('f64',0,0),[]);
}

function fromMatrix(kind:GeometryValue['kind'],m:Matrix,chart:Chart,kernel:KernelPort,check:NumericCheck){
  if(kind==='point'||kind==='plane'){
    const a=normalize(m.flat());
    if(a.length!==4||m.length!==1&&m.length!==4)return uncertain();
    const map=chart&&(kind==='point'?chart.toWorld:transpose(chart.inverse));
    return check.finish(output(kernel,projectiveValue(kind,map?apply(map,a):a,check,map?matrixNorm(map):1,undefined,false)));
  }
  const q=formMatrix(m,kind==='line',check);
  if(kind==='line'){
    const l=pairs.map(([i,j])=>q[i][j]);
    const p=chart?transformLine(chart.toWorld,l):l;
    return check.finish(output(kernel,projectiveValue('line',p,check,chart?matrixNorm(chart.toWorld)**2:1,undefined,false)));
  }
  const world=chart?pullback(q,chart.inverse):q;
  return check.finish(output(kernel,projectiveValue('quadric',coefficients(world),check,chart?2*matrixNorm(chart.inverse)**2:2)));
}

function checkBack(a:Row,b:Row,check:NumericCheck){
  if(a.length!==b.length)return uncertain();
  check.measure(...a.map((x,i)=>(x-b[i])/Math.max(1,Math.abs(x))));
}
function image(v:GeometryValue,h:ReturnType<typeof action>,kernel:KernelPort,check:NumericCheck,map:GeometryValue,bary:boolean){
  const {world,inv,gain}=h;
  if(v.kind==='plane'||v.kind==='quadric'||v.kind==='sphere')check.amplify(h.condition);
  if(v.kind==='quadric'||v.kind==='sphere'){
    const q=form(v,kernel,check),m=pullback(q,inv);
    checkBack(coefficients(q),coefficients(pullback(m,world)),check);
    return check.finish(output(kernel,projectiveValue('quadric',coefficients(m),check,2*matrixNorm(q)*matrixNorm(inv)**2)));
  }
  const p=normalize(projectiveInput(v,kernel,check));
  // A finite source can map to the horizon only with a proof that the
  // last covector annihilates it. Rounded entries provide no such proof.
  const row=!bary&&!map.approximate?(map.projectiveMap?.world??map.matrix)?.entries[3]:undefined;
  const zeros=knownZeros(v),affine=isAffine(map,bary,kernel);
  const rowZero=(i:number)=>!!row&&exactZero(row[i]);
  if(v.kind==='line'||v.kind==='segment'){
    const l=transformLine(world,p);
    checkBack(p,transformLine(inv,l),check);
    const ideal=affine&&p[2]===0&&p[4]===0&&p[5]===0||
      !!row&&pairs.every(([i,j],k)=>zeros?.[k]||rowZero(i)&&rowZero(j));
    return check.finish(output(kernel,projectiveValue('line',l,check,2*gain**2,undefined,ideal)));
  }
  const plane=v.kind==='plane',m=plane?transpose(inv):world;
  const x=apply(m,p);
  checkBack(p,apply(plane?transpose(world):inv,x),check);
  const ideal=plane?affine&&p[0]===0&&p[1]===0&&p[2]===0:
    affine&&p[3]===0||!!row&&row.every((x,i)=>exactZero(x)||zeros?.[i]);
  return check.finish(output(kernel,projectiveValue(plane?'plane':'point',x,check,matrixNorm(m),undefined,ideal)));
}

function projectiveFrame(points:Row[],check:NumericCheck){
  if(points.length!==5)return uncertain();
  const basis=transpose(points.slice(0,4));
  const {inv,condition}=checkedInverse(basis,check);
  const weights=apply(inv,points[4]);
  const scaled=basis.map(row=>row.map((x,j)=>x*weights[j]));
  const ratio=Math.max(...weights.map(Math.abs))/Math.min(...weights.map(Math.abs));
  if(!(condition*ratio*check.resolution<1))return uncertain();
  check.amplify(condition*ratio);
  checkBack(points[4],apply(scaled,[1,1,1,1]),check);
  checkedInverse(scaled,check);
  return scaled;
}

export function numericalMap(d:ConstructionDefinition,values:readonly GeometryValue[],kernel:KernelPort):ConstructionResult{
  const check=new NumericCheck(values),name=d.tool.name;
  if(d.parameters.scalars?.length)return uncertain();
  if(name.includes('FromMatrix')&&!values.at(-1)?.approximate)
    return exactMatrixInFrame(d,values,kernel);
  const {chart,objects}=mapInputs(name,values,kernel,check);
  const [a,b]=objects;
  if(name.includes('FromMatrix'))return fromMatrix(d.kind,readMatrix(a,kernel),chart,kernel,check);
  if(name.endsWith('Plucker')){
    const l=normalize(projectiveInput(a,kernel,check));
    const p=chart?transformLine(chart.inverse,l):l;
    if(chart){
      check.amplify(matrixNorm(chart.inverse)**2/Math.max(...p.map(Math.abs)));
      checkBack(l,transformLine(chart.toWorld,p),check);
    }
    return numericMatrix(check,canonical(p,check).map(x=>[x]));
  }
  if(name.includes('Transform')||/^Map(?:StrictImage|Image|Preimage)/.test(name)){
    if(a.plane&&!name.startsWith('MapImage'))return {status:'unsupported',reason:'数值输入无法认证对象属于指定载面'};
    const inverse=name.startsWith('MapPreimage');
    const h=worldAction(a,chart,kernel,check,inverse);
    if(b.kind==='circle'||b.kind==='curve'){
      check.amplify(h.condition);
      return conicImage(d,b,h.inv,kernel,check);
    }
    const source=inverse&&a.projectiveMap?{...a,projectiveMap:{...a.projectiveMap,world:a.projectiveMap.inverse}}:a;
    return image(b,h,kernel,check,source,!!chart);
  }
  const result=(m:Matrix,kind:'matrix'|'projectiveMap',affine=false)=>{
    const r=numericMatrix(check,m,kind);
    if(affine&&r.status==='valid')affineMaps.set(r.value.previewMatrix!,kind==='matrix'&&!!chart);
    return r;
  };
  const map=(m:Matrix,affine=false)=>result(action(m,check).world,'projectiveMap',affine);
  const matrix=(m:Matrix,affine=false)=>result(canonicalMatrix(m,check),'matrix',affine);
  const local=(m:Matrix)=>chart?multiply(chart.inverse,multiply(m,chart.toWorld)):m;
  if(name.includes('MapMatrix'))return matrix(local(readMatrix(a,kernel,true)),isAffine(a,false,kernel));
  if(name==='InverseMap'){
    const h=worldAction(a,undefined,kernel,check);
    check.amplify(h.condition);
    return map(h.inv,isAffine(a,false,kernel));
  }
  if(name==='ComposeMaps'){
    if(a.projectiveMap?.conjugate||b.projectiveMap?.conjugate||a.plane||b.plane)
      return {status:'unsupported',reason:'带载面或共轭作用的变换复合需要精确输入'};
    const left=readMatrix(a,kernel,true),right=readMatrix(b,kernel,true),world=multiply(left,right);
    check.amplify(matrixNorm(left)*matrixNorm(right)/matrixNorm(world));
    return map(world,isAffine(a,false,kernel)&&isAffine(b,false,kernel));
  }
  if(a.kind==='matrix')return map(worldAction(a,chart,kernel,check).world,isAffine(a,!!chart,kernel));
  const points=objects.flatMap(v=>{
    if(v.kind==='point')return [v];
    if(v.list?.element!=='point'||v.list.items.length!==5||!v.list.items.every(trusted))return uncertain();
    return [...v.list.items];
  }).map(v=>normalize(pointCoordinates(v,kernel)));
  const source=projectiveFrame(points.slice(0,5),check);
  if(name.includes('ProjectiveFrame'))return matrix(chart?multiply(chart.inverse,source):source);
  const target=projectiveFrame(points.slice(5),check);
  const world=multiply(target,checkedInverse(source,check).inv);
  for(let i=0;i<5;i++)check.measure(...wedge(normalize(apply(world,points[i])),points[i+5]));
  return d.kind==='projectiveMap'?map(world):matrix(local(world));
}
