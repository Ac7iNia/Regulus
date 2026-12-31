import type {ConstructionDefinition as Definition,GeometryValue,KernelPort,ToolSpecification} from '@projective3d/contracts';
import {affineWeight,checkedConstruction,compute,displayVertices,numeric,numericParameter,numericPaths,output} from '@projective3d/library';
import {NumericCheck,scaleOf,trusted,sub,norm,dot,unit as normalize} from './numeric-vector.ts';
import {numberOf,quantities,scalarOf} from './quantities.ts';
import {binary,unary,type Range} from './real-map.ts';

// A missing box marks a domain gap. An empty box is a continuous path
// without coordinate bounds, suitable for an affine post-composition only.
export type Box=Range[];
export const fixed=(x:number):Range=>[x,x];
export const finite=(r:Range)=>r.every(Number.isFinite);
export const sum=(xs:Box)=>xs.reduce((a,b)=>binary('+',a,b));
export function mix(a:Box,b:Box,t:Range){
  if(!a.length||!b.length)return [];
  return a.map((x,i)=>binary('+',x,binary('*',t,binary('-',b[i],x))));
}
export function dehomogenize(xyz:Box,frame?:number[][]){
  const w=affineWeight(frame?'tetrahedron':'world',xyz,values=>sum([...values]));
  if(!finite(w)||w[0]<=0&&w[1]>=0)return;
  return [0,1,2].map(i=>binary('/',frame?sum(xyz.map((x,j)=>binary('*',x,fixed(frame[j][i])))):xyz[i],w));
}
type Motion={
  parameter:NonNullable<GeometryValue['tracedCurve']>['parameter'];
  box(t:Range):Box|undefined;
  exact?:(i:number,n:number)=>GeometryValue|undefined;
  checked?:(box:Box)=>GeometryValue|undefined;
};

export function valueOf(r:ReturnType<ToolSpecification['evaluate']>){
  if(r.status!=='valid')throw new Error(r.reason);
  return r.value;
}

export function lineBasis(d:Definition,line:GeometryValue,tool:ToolSpecification,kernel:KernelPort){
  const at=(s:string)=>tool.evaluate({...d,inputs:[d.inputs[0]],parameters:{scalars:[s],realChart:d.parameters.realChart}},[line],kernel);
  const points=['0','1'].map(s=>{
    const point=at(s);
    if(point.status!=='valid'||!point.display?.length)throw new Error('路径点需要可用的有限实仿射基');
    return point.display[0].map(fixed);
  });
  return {points,at};
}

// A coordinate such as x(X) may occur in a denominator downstream of
// the moving point. Bound it on the entire interval, including in a
// tetrahedral chart, using the carrier's functions or original polynomials.
function coordinateBounds(source:GeometryValue,path:NonNullable<ReturnType<typeof numericParameter>>,kernel:KernelPort){
  const known=numericPaths.get(source)?.curveRange;
  if(known)return known;
  const map=source.parameterMap;
  const terms=path.components??map?.polynomials;
  if(!terms||terms.length!==4)return;
  const frame=!path.components&&map?.frame?displayVertices(map.frame,kernel):undefined;
  const polynomials=terms.map(poly=>poly.map(t=>({power:t.powers[0],k:fixed(numeric(t.coefficient))})));
  return (l:number,r:number)=>{
    const xyz=polynomials.map(poly=>poly.reduce((acc,{power,k})=>{
      const a=l**power,b=r**power;
      const lower=power&&power%2===0&&l<=0&&r>=0?0:Math.min(a,b);
      return binary('+',acc,binary('*',k,[lower,Math.max(a,b)]));
    },fixed(0)));
    return dehomogenize(xyz,frame)??[];
  };
}

export function motion(d:Definition,source:GeometryValue,tool:ToolSpecification,kernel:KernelPort):Motion{
  if(d.tool.name==='Slider'){
    // Interpolate only between positions reachable by this slider. The
    // document's integer tick and the order of the original inputs stay put.
    if(!source.slider)throw new Error('滑动条范围无效');
    const read=(tick:number)=>scalarOf(valueOf(tool.evaluate({...d,parameters:{...d.parameters,tick}},[],kernel)));
    const lo=read(0),hi=read(source.slider.ticks),a=numberOf(lo),b=numberOf(hi);
    if(!(a<b))throw new Error('滑动条范围超出预览精度');
    const q=quantities(kernel,[]),delta=q.binary('-',hi,lo);
    return {parameter:'slider',box:t=>[t.map(x=>x===1?b:a+(b-a)*x) as [number,number]],
      exact(i,n){
        const scalar=q.binary('+',lo,q.binary('*',delta,q.evalNode({op:'literal',text:i+'/'+n})));
        return {kind:'scalar',points:[],scalar,approximate:!scalar.exact};
      }};
  }
  if(d.tool.name==='PointOnLine'){
    const {points:[a,b],at}=lineBasis(d,source,tool,kernel);
    const parameter=source.extent??'line';
    // Compactify an unbounded affine parameter. Neither open endpoint
    // produces an artificial point or a segment through infinity.
    const ratio=(i:number,n:number)=>{
      const u=parameter==='line'?2*i-n:i;
      return [u,parameter==='segment'?n:n-Math.abs(u)];
    };
    return {parameter,box:t=>{
      const [l,r]=t.map(x=>{const [p,q]=ratio(x,1);return p/q;});
      return Number.isFinite(l)&&Number.isFinite(r)?mix(a,b,[l,r]):undefined;
    },exact(i,n){
      const [p,q]=ratio(i,n);
      if(!q)return;
      // A rational parameter does not make a numeric line exact. As in
      // the document evaluator, add the carrier's uncertainty exactly once.
      const point=checkedConstruction(at(p+'/'+q),[source]);
      if(point.status==='valid')return point.value;
    }};
  }
  if(d.tool.name==='PointOnCircle'){
    const result=output(kernel,source);
    if(result.status!=='valid'||!result.circle)throw new Error('需要有限实圆');
    const {center,normal,radius}=result.circle;
    const unit=(v:number[])=>v.map(x=>x/Math.hypot(...v));
    const cross=(a:number[],b:number[])=>a.map((_,i)=>a[(i+1)%3]*b[(i+2)%3]-a[(i+2)%3]*b[(i+1)%3]);
    const n=unit([...normal]),k=n.map(Math.abs).indexOf(Math.min(...n.map(Math.abs)));
    const e=unit(cross(n,[0,1,2].map(i=>Number(i===k)))),f=cross(n,e);
    return {parameter:'circle',checked:box=>{
      if(!trusted(source)||!(radius>0)||box.length!==3||box.some(([a,b])=>a!==b))return;
      const p:[number,number,number]=[box[0][0],box[1][0],box[2][0]],delta=sub(p,center);
      const check=new NumericCheck([source]);
      check.amplify(Math.max(scaleOf(center,p)/radius,radius/scaleOf(p)));
      check.measure(norm(delta)/radius-1,dot(delta,normalize(normal))/radius);
      const result=checkedConstruction(check.finish({status:'valid',display:[p],value:{
        kind:'point',points:[],previewPoint:p,approximate:true,previewCarrierId:d.inputs[0],
      }},true),[source]);
      return result.status==='valid'?result.value:undefined;
    },box:t=>{
      const angle=binary('*',fixed(2*Math.PI),t[0]===1?fixed(0):t);
      const c=unary('cos',angle),s=unary('sin',angle);
      return center.map((x,i)=>sum([fixed(x),binary('*',fixed(radius*e[i]),c),binary('*',fixed(radius*f[i]),s)]));
    }};
  }
  if(d.tool.name==='CubicPoint'||d.tool.name==='CubicPointPair'){
    const {cubic,parameterMap}=source;
    if(!cubic||!parameterMap)throw new Error('扭三次曲线的轨迹需要实有理参数化');
    // [1:t] from -1 to 1 and [s:1] from 1 to -1 cover RP¹ once. Both
    // charts use their own exact denominator, including repeated poles.
    const reversed=parameterMap.polynomials.map(poly=>poly.map(t=>({
      coefficient:t.coefficient,powers:[3-t.powers[0],0] as const,
    })));
    const charts=[parameterMap.polynomials,reversed].map(polynomials=>{
      const value={...source,parameterMap:{...parameterMap,polynomials}};
      const path=numericParameter(value,kernel)!;
      return {path,bounds:coordinateBounds(value,path,kernel)!};
    });
    return {parameter:'curve',box:([a,b])=>{
      if(a<.5&&b>.5)return;
      const reverse=a>=.5,{path,bounds}=charts[reverse?1:0];
      const l=reverse?3-4*b:4*a-1,r=reverse?3-4*a:4*b-1;
      if(path.continuous&&!path.continuous([l],[r]))return;
      return l===r?path.map(l,0).map(fixed):bounds(l,r);
    },exact(i,n){
      const scalars=(2*i>=n?[3*n-4*i,n]:[n,4*i-n]).map(String);
      return compute(kernel,{protocolVersion:1,op:'construct',tool:'CubicPoint',coefficients:cubic.entries,scalars}) as GeometryValue;
    }};
  }
  if(d.tool.name==='PointOnCurve'){
    const path=numericParameter(source,kernel);
    if(!path||path.ranges.length!==2||source.tracedCurve)throw new Error('此附着点需要有实参数区间的单参数曲线');
    const [a,b]=path.ranges;
    const bounds=coordinateBounds(source,path,kernel);
    const parameter=(t:number)=>t===1?b:a+t*(b-a);
    return {parameter:'curve',box:([l,r])=>{
      const u=parameter(l),v=parameter(r);
      if(path.continuous&&!path.continuous([u],[v]))return;
      return l===r?path.map(u,0).map(fixed):bounds?.(u,v)??[];
    }};
  }
  throw new Error('请选择上游滑动条或单参数附着点');
}
