import type {ConstructionDefinition,ConstructionResult,DisplayVector3 as Vec,GeometryValue,KernelPort,NumericCertificate,ScalarValue} from '@projective3d/contracts';
import {checkedConstruction,output,represented} from '@projective3d/library';
import {DomainError,numberOf,quantities} from './quantities.ts';
import type {Expr} from './expressions.ts';
import {knownZeros,structuralZeros} from './numeric-map-horizon.ts';
import {NumericCheck,add,bounded,cross,dot,norm,scaleOf,shapeCondition,sub,trusted,uncertain,unit} from './numeric-vector.ts';

type Row=readonly number[];
type Matrix=readonly Row[];
type H=NonNullable<GeometryValue['previewHomogeneous']>;
type L=NonNullable<GeometryValue['previewPlucker']>;
type Frame=GeometryValue['previewFrame'];
const zero:Vec=[0,0,0];
export const pairs=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]] as const;
export const projectiveCoordinates=(name:string)=>
  /^(?:HomogeneousPoint|HomogeneousPlane|PluckerLine|QuadricForm|Bary(?:Point|Plane|Line|Quadric|Vector)(?:Points)?)$/.test(name);
const max=(r:Row)=>Math.max(...r.map(Math.abs));
export const product=(p:Row,q:Row)=>p.reduce((s,x,i)=>s+x*q[i],0);
export const transpose=(m:Matrix)=>m[0].map((_,j)=>m.map(r=>r[j]));
export const apply=(m:Matrix,p:Row)=>m.map(r=>product(r,p));
export const multiply=(a:Matrix,b:Matrix)=>{
  const columns=transpose(b);
  return a.map(r=>apply(columns,r));
};
const lift=(p:Vec):H=>[...p,1];
const xyz=(p:Row):Vec=>[p[0],p[1],p[2]];
export const wedge=(p:Row,q:Row)=>pairs.map(([i,j])=>p[i]*q[j]-p[j]*q[i]);
export function transformLine(m:Matrix,l:Row){
  return pairs.map(([i,j])=>product(wedge(m[i],m[j]),l));
}
export function quadraticForm(c:Row){
  const q=c.slice(0,4).map((v,i)=>c.slice(0,4).map((_,j)=>i===j?v:0));
  pairs.forEach(([i,j],k)=>q[i][j]=q[j][i]=c[4+k]/2);
  return q;
}
export const coefficients=(m:Matrix)=>[...m.map((r,i)=>r[i]),...pairs.map(([i,j])=>m[i][j]+m[j][i])];

// A deterministic signed pivot fixes the representative, not projective
// equality. In particular a tiny nonzero affine weight is never rounded to 0.
export function normalize(a:Row){
  const s=max(a);
  if(!(s>0&&Number.isFinite(s)))return uncertain();
  const pivot=a.find(x=>Math.abs(x)===s)!;
  return a.map(x=>x===0?0:x/pivot);
}
function planePatch(h:H){
  const u=xyz(h),n=unit(u),p=add(zero,n,-h[3]/norm(u));
  const a=unit(cross(n,Math.abs(n[0])<.75?[1,0,0]:[0,1,0]));
  return [p,add(p,a),add(p,cross(n,a))];
}
export function klein(p:Row){return p[0]*p[5]-p[1]*p[4]+p[2]*p[3];}
function linePatch(p:L){
  const d:Vec=[-p[2],-p[4],-p[5]],m:Vec=[p[3],-p[1],p[0]];
  const a=add(zero,cross(d,m),1/dot(d,d));
  return [a,add(a,unit(d))];
}

export function projectiveValue(kind:'point'|'plane'|'line'|'quadric',raw:Row,check:NumericCheck,
  gain=1,previewFrame?:Frame,allowIdeal=true):GeometryValue{
  if(raw.length!==(kind==='line'?6:kind==='quadric'?10:4))return uncertain();
  const c=normalize(raw),value={kind,points:[],approximate:true,previewFrame};
  gain/=max(raw);
  check.amplify(gain);
  if(kind==='quadric'){
    const entries=quadraticForm(c);
    return {...value,previewQuadric:c,previewMatrix:{rows:4,columns:4,dimension:0,entries}};
  }
  const w=kind==='line'?Math.hypot(c[2],c[4],c[5]):kind==='plane'?norm(xyz(c)):Math.abs(c[3]);
  if(w===0?!allowIdeal:w<=check.resolution*Math.max(gain,1))return uncertain();
  if(w>0)check.amplify(gain/w);
  if(kind==='line'){
    const previewPlucker:L=[c[0],c[1],c[2],c[3],c[4],c[5]];
    check.measure(klein(c));
    const previewBasis=w?linePatch(previewPlucker):undefined;
    if(previewBasis){
      const [p,q]=previewBasis,back=normalize(wedge(lift(p),lift(q)));
      // Compare exterior representatives up to sign, including pivot ties.
      check.measure(...back.map((x,i)=>x*(product(back,c)<0?-1:1)-c[i]));
    }
    return {...value,extent:'line',previewPlucker,previewBasis};
  }
  const previewHomogeneous:H=[c[0],c[1],c[2],c[3]];
  if(kind==='plane'){
    const previewBasis=w?planePatch(previewHomogeneous):undefined;
    if(previewBasis)for(const p of previewBasis)check.measure(product(lift(p),c)/scaleOf(p));
    return {...value,previewHomogeneous,previewBasis};
  }
  const previewPoint=w?add(zero,xyz(c),1/c[3]):undefined;
  if(previewPoint)check.measure(...previewPoint.map((x,i)=>x*c[3]-c[i]));
  return {...value,previewHomogeneous,previewPoint};
}

export function finiteBasis(v:GeometryValue,kernel:KernelPort){
  const r=output(kernel,v);
  if(r.status!=='valid'||!r.display?.length||!r.display.every(bounded))return uncertain();
  return r.display;
}
export function affineFrame(objects:readonly GeometryValue[],kernel:KernelPort,check:NumericCheck){
  const points=objects.flatMap(v=>finiteBasis(v,kernel));
  if(points.length!==4)return uncertain();
  const [a,b,c,d]=points,u=sub(b,a),v=sub(c,a),w=sub(d,a),volume=dot(u,cross(v,w));
  const shape=shapeCondition(points);
  if(!(shape*check.resolution<1&&Math.abs(volume)>0))return uncertain();
  const toWorld=transpose(points.map(lift));
  const rows=[cross(v,w),cross(w,u),cross(u,v)].map(g=>[...g,-dot(g,a)].map(x=>x/volume));
  const inverse=[rows[0].map((_,i)=>(i===3?1:0)-rows.reduce((s,r)=>s+r[i],0)),...rows];
  multiply(inverse,toWorld).forEach((r,i)=>check.measure(...r.map((x,j)=>x-Number(i===j))));
  check.amplify(shape);
  return {toWorld,inverse,shape};
}

// Signed one-based indices specify a contraction with the chart's affine
// weight. A rounded zero is not evidence of incidence at infinity. Allow
// only exact sums or cancelling copies of the same bound expression.
function coordinateChecks(d:ConstructionDefinition,args:ScalarValue[],kernel:KernelPort,trees:readonly Expr[]){
  const q=quantities(kernel,[]);
  const terms=new Map<number,{key:string;sign:number}>();
  function term(i:number){
    const known=terms.get(i);
    if(known)return known;
    let tree=trees[i],sign=1;
    if(!tree)return;
    while(tree.op==='unary'&&(tree.operator==='+'||tree.operator==='-')){
      if(tree.operator==='-')sign=-sign;
      tree=tree.a;
    }
    const result={key:JSON.stringify(tree),sign};
    terms.set(i,result);
    return result;
  }
  // Group identical unknown factors. A remaining exact constant after
  // cancellation is decisive, even if one of the original slots was f64.
  function relation(products:number[][]){
    const sums=new Map<string,ScalarValue>();
    for(const factors of products){
      if(factors.some(n=>args[Math.abs(n)-1].exact==='0'))continue;
      let coefficient:ScalarValue={exact:'1',dimension:0,approximation:1},sign=1;
      const keys:string[]=[];
      for(const n of factors){
        const i=Math.abs(n)-1,a=args[i];
        sign*=Math.sign(n);
        if(a.exact!==undefined)coefficient=q.binary('*',coefficient,a);
        else{
          const t=term(i);
          if(!t)return;
          keys.push(t.key);
          sign*=t.sign;
        }
      }
      const key=keys.sort().join('\n'),sum=sums.get(key)??{exact:'0',dimension:0,approximation:0};
      sums.set(key,q.binary(sign<0?'-':'+',sum,coefficient));
    }
    for(const [key,value] of sums)if(key&&value.exact!=='0')return;
    return !sums.has('')||sums.get('')!.exact==='0';
  }
  const sum=(...indices:number[])=>relation(indices.map(i=>[i]));
  if(d.kind==='vector'&&sum(1,2,3,4)===false)throw new DomainError('重心向量分量和必须为零');
  if(d.kind==='line'&&relation([[1,6],[-2,5],[3,4]])===false)throw new DomainError('Plücker 坐标不满足 Klein 方程');
  return (...indices:number[])=>sum(...indices)===true;
}

export function coordinateResult(d:ConstructionDefinition,objects:readonly GeometryValue[],args:ScalarValue[],
  refs:readonly GeometryValue[],kernel:KernelPort,local:NumericCertificate|undefined,originalRefs:readonly GeometryValue[],
  trees:readonly Expr[]=[]):ConstructionResult{
  // A feature slot replaces a frame by a scalar. The evaluator only sees
  // the original references, so the excess feature uncertainty stays local.
  const sum=(vs:readonly GeometryValue[])=>vs.reduce((s,v)=>s+(v.precision?.errorBound??0),0);
  if(local)local={...local,errorBound:local.errorBound+Math.max(0,sum(refs)-sum(originalRefs))};
  const inputs=[...objects,...refs],aux:GeometryValue[]=
    local?[{kind:'scalar',points:[],approximate:true,precision:local}]:[];
  const canCertify=!!local&&inputs.every(v=>represented(v)||trusted(v));
  if(!canCertify&&d.kind!=='point')return uncertain();
  const check=new NumericCheck([...inputs,...aux]);
  const zeroSum=coordinateChecks(d,args,kernel,trees);
  const chart=objects.length?affineFrame(objects,kernel,check):undefined;
  const raw=args.map(numberOf),s=max(raw),components=d.kind==='vector'?raw:normalize(raw);
  const previewFrame:Frame={kind:chart?'tetrahedron':'world',ids:d.inputs.slice(0,objects.length),
    components,scale:d.kind==='vector'?1:s,toWorld:chart?.toWorld};
  const finish=(value:GeometryValue)=>{
    const r=output(kernel,value);
    if(!Number.isFinite(check.residual)||r.status!=='valid'||r.display?.some(p=>!bounded(p)))return uncertain();
    return canCertify?checkedConstruction(check.finish(r),aux):r;
  };
  if(d.kind==='vector'){
    if(!chart||raw.length!==4||args.some(v=>v.dimension))throw new DomainError('重心向量需要四个无量纲分量');
    const h=apply(chart.toWorld,raw),v=xyz(h);
    const gain=4*Math.max(1,s)*max(chart.toWorld.flat())/scaleOf(v);
    if(Math.abs(h[3])>4*Math.max(1,s)*check.resolution)throw new DomainError('重心向量分量和必须为零');
    check.measure(h[3]/Math.max(1,s));
    check.amplify(gain);
    return finish({kind:'vector',points:[],approximate:true,previewFrame,previewVector:v,
      previewVectorDimension:1,previewBasis:[zero,v]});
  }
  const kind=d.kind;
  if(kind!=='point'&&kind!=='line'&&kind!=='plane'&&kind!=='quadric')return uncertain();
  let world=components,gain=Math.max(1,1/s);
  if(kind==='line')check.measure(klein(components));
  if(chart){
    const {toWorld,inverse,shape}=chart;
    if(kind==='point'){
      world=apply(toWorld,components);
      gain*=4*max(toWorld.flat());
    }else if(kind==='line'){
      world=transformLine(toWorld,components);
      gain*=12*max(toWorld.flat())**2;
    }else if(kind==='plane'){
      world=apply(transpose(inverse),components);
      gain*=4*shape*max(inverse.flat());
    }else{
      world=coefficients(multiply(transpose(inverse),multiply(quadraticForm(components),inverse)));
      gain*=32*shape*max(inverse.flat())**2;
    }
  }
  const allowIdeal=kind==='point'?(chart?zeroSum(1,2,3,4):zeroSum(4)):
    kind==='plane'?(chart?zeroSum(1,-2)&&zeroSum(1,-3)&&zeroSum(1,-4):zeroSum(1)&&zeroSum(2)&&zeroSum(3)):
    kind==='line'&&(chart?zeroSum(1,2,3)&&zeroSum(-1,4,5)&&zeroSum(-2,-4,6):zeroSum(3)&&zeroSum(5)&&zeroSum(6));
  if(allowIdeal&&chart){
    for(const i of kind==='point'?[3]:kind==='plane'?[0,1,2]:[2,4,5]){
      check.measure(world[i]/max(world));
      world[i]=0;
    }
  }
  const value=projectiveValue(kind,world,check,gain,previewFrame,allowIdeal);
  if(!chart)structuralZeros.set(previewFrame,args.map(x=>x.exact==='0'));
  return finish(value);
}

export function isIdealPoint(v:GeometryValue){
  const w=v.coordinates?.[3];
  return v.previewHomogeneous?.[3]===0||w==='0'||Array.isArray(w)&&w[0]==='0'&&w[1]==='0';
}
export function pointCoordinates(v:GeometryValue,kernel:KernelPort){
  if(v.previewHomogeneous)return v.previewHomogeneous;
  const p=v.coordinates;
  if(!v.approximate&&p&&isIdealPoint(v)){
    const r=kernel.evaluate({protocolVersion:1,op:'display-point',point:[p[0],p[1],p[2],'1']});
    if(r.status!=='approximate')return uncertain();
    return normalize([...(r.value as {coordinates:Vec}).coordinates,0]);
  }
  return normalize(lift(finiteBasis(v,kernel)[0]));
}
export function joinPoints(objects:readonly GeometryValue[],kernel:KernelPort){
  const check=new NumericCheck(objects);
  if(!objects.every(trusted))return uncertain();
  const [p,q,r]=objects.map(v=>pointCoordinates(v,kernel));
  const l=wedge(p,q);
  const h=r?apply([[0,l[5],-l[4],l[3]],[-l[5],0,l[2],-l[1]],[l[4],-l[2],0,l[0]],[-l[3],l[1],-l[0],0]],r):l;
  if(r)check.measure(...[p,q,r].map(x=>product(h,x)));
  const value=projectiveValue(r?'plane':'line',h,check,r?6:2,undefined,objects.every(isIdealPoint));
  if(value.previewPlucker){
    const [a,b]=objects.map(knownZeros);
    if(a&&b)structuralZeros.set(value.previewPlucker,pairs.map(([i,j])=>(a[i]||b[j])&&(a[j]||b[i])));
  }
  return check.finish(output(kernel,value));
}
