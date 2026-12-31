import type {ConstructionDefinition as Definition,GeometryValue,KernelPort,ToolSpecification} from '@projective3d/contracts';
import {checkedFrame,compute,displayVertices,geometryRequest,output} from '@projective3d/library';
import {compile,complexFormula} from './expressions.ts';
import {hasFrameSlots,resolveFrameSlots} from './frame-values.ts';
import {binary,compileNode,unary,type Range} from './real-map.ts';
import {numberOf,quantities,scalarOf} from './quantities.ts';
import {dehomogenize,finite,fixed,lineBasis,mix,sum,type Box} from './locus-motion.ts';

// Interval guards decide which pairs of evaluated samples may be joined.
// They never substitute for the registered tools' domain and unit checks.
export type Cell={moving:boolean;box:Box;value?:GeometryValue};
type Guard=()=>Box|undefined;
const zero=fixed(0);
const missing:Range=[NaN,NaN];
const containsZero=([a,b]:Range)=>a<=0&&b>=0;
const scale=(v:Box,k:Range)=>v.map(x=>binary('*',x,k));
const combine=(a:Box,b:Box,op:string)=>a.length&&b.length?a.map((x,i)=>binary(op,x,b[i])):[];
const diff=(a:Box,b:Box)=>combine(a,b,'-');
const add=(a:Box,b:Box)=>combine(a,b,'+');
const dot=(a:Box,b:Box)=>sum(combine(a,b,'*'));
const cross=(a:Box,b:Box)=>a.map((_,i)=>{
  const j=(i+1)%3,k=(i+2)%3;
  return binary('-',binary('*',a[j],b[k]),binary('*',a[k],b[j]));
});
const norm2=(a:Box)=>a.length?sum(a.map(x=>{const [l,r]=unary('abs',x);return [l*l,r*r];})):missing;
const distance=(a:Box,b:Box)=>unary('sqrt',norm2(diff(a,b)));

export function constant(value:GeometryValue,kernel:KernelPort):Cell{
  let box:Box=[];
  if(value.kind==='point'){
    const point=value.previewPoint??(value.coordinates&&displayVertices([value.coordinates],kernel)[0]);
    if(!point)throw new Error('轨迹计算需要有限实点');
    box=point.map(fixed);
  }else if(value.kind==='scalar')box=[fixed(numberOf(scalarOf(value)))];
  else if(value.vector||value.previewVector){
    const q=quantities(kernel,[value]);
    box=[0,1,2].map(axis=>fixed(numberOf(q.evalNode({op:'coordinate',index:0,axis}))));
  }
  return {moving:false,box,value};
}

function expressions(d:Definition,objects:Cell[],refs:Cell[],kernel:KernelPort):Guard{
  let source=d.parameters.expressions??d.parameters.scalars??[];
  if(!source.length)return ()=>[];
  if(source.some(complexFormula))throw new Error('目前仅支持实参数轨迹');
  if(source.some(hasFrameSlots)){
    if(objects.some(c=>c.moving))throw new Error('轨迹中的度量符号需要固定标架');
    const values=refs.map(c=>c.value??{kind:'scalar' as const,points:[]});
    const bound=resolveFrameSlots(kernel,d.tool.name,source,objects.map(c=>c.value!),values);
    source=bound.expressions;
    refs=bound.refs.map(v=>refs[values.indexOf(v)]??constant(v,kernel));
  }
  const q=quantities(kernel,[]);
  const list=compile(d.tool.name,source).trees.map(node=>compileNode(node,q.evalNode,e=>{
    if(e.op==='input')return ()=>refs[e.index].box[0]??missing;
    if(e.op==='coordinate')return ()=>refs[e.index].box[e.axis]??missing;
    if(e.op==='distance')return ()=>distance(refs[e.a].box,refs[e.b].box);
  }));
  return ()=>list.map(f=>f(zero,zero));
}

function within(t:Range,extent:GeometryValue['extent']){
  return finite(t)&&(extent!=='segment'||t[1]<=1)&&(extent!=='ray'&&extent!=='segment'||t[0]>=0);
}

export function intervalGuard(d:Definition,tool:ToolSpecification,inputs:Cell[],kernel:KernelPort):Guard{
  const name=d.tool.name;
  const objects=inputs.slice(0,tool.inputs.length);
  const [a,b]=objects;
  const parameters=expressions(d,objects,inputs.slice(objects.length),kernel);
  const unsupported=()=>{throw new Error('暂不能检查 '+d.name+' 在轨迹区间内的定义域');};
  switch(name){
    case 'Point':case 'Scalar':case 'VectorComponents':return parameters;
    case 'HomogeneousPoint':case 'BaryPoint':case 'BaryPointPoints':{
      if(objects.some(o=>o.moving))return unsupported();
      const frame=objects.length?displayVertices(checkedFrame(objects.map(c=>c.value!),kernel),kernel):undefined;
      return ()=>dehomogenize(parameters()!,frame);
    }
    case 'Midpoint':return ()=>mix(a.box,b.box,fixed(.5));
    case 'TransformPoint':case 'MapImagePoint':case 'MapStrictImagePoint':case 'MapPreimagePoint':case 'BaryTransformPoint':case 'BaryTransformPointPoints':{
      const source=objects.at(-1)!,fixedInputs=objects.slice(0,-1);
      if(fixedInputs.some(c=>c.moving))return unsupported();
      // Resolve the active map in its creation chart once. The ordinary
      // point tool evaluates each sample, this guard only excludes W = 0.
      const map=a.value!.projectiveMap??(compute(kernel,geometryRequest(
        name==='TransformPoint'?'TransformMap':'BaryTransformMap',fixedInputs.map(c=>c.value!)
      )) as GeometryValue).projectiveMap!;
      // Interval samples are real. Complex conjugation acts trivially on them.
      const rows=(name==='MapPreimagePoint'?map.inverse:map.world).entries.map(row=>row.map(v=>{
        if(typeof v!=='string'&&v[1]!=='0')throw new Error('轨迹需要保持实空间的射影变换');
        const {approximation:x}=compute(kernel,{protocolVersion:1,op:'real',source:typeof v==='string'?v:v[0]}) as {approximation:number|null};
        return x===null?missing:fixed(x);
      }));
      return ()=>source.box.length===3?dehomogenize(rows.map(row=>dot(row,[...source.box,fixed(1)]))):undefined;
    }
    case 'CentralSymmetry':return ()=>mix(a.box,b.box,fixed(2));
    case 'Translate':case 'Add':return ()=>add(a.box,b.box);
    case 'Subtract':return ()=>diff(a.box,b.box);
    case 'Vector':return ()=>diff(b.box,a.box);
    case 'Scale':return ()=>scale(a.box,parameters()![0]);
    case 'Combine':return ()=>{const [x,y]=parameters()!;return add(scale(a.box,x),scale(b.box,y));};
    case 'Distance':return ()=>[distance(a.box,b.box)];
    case 'Length':return ()=>[unary('sqrt',norm2(a.box))];
    case 'Dot':return ()=>a.box.length&&b.box.length?[dot(a.box,b.box)]:undefined;
    case 'Cross':return ()=>a.box.length&&b.box.length?cross(a.box,b.box):undefined;
    case 'Line':case 'Ray':case 'Segment':
      return ()=>diff(a.box,b.box).some(x=>!containsZero(x))?[...a.box,...b.box]:undefined;
    case 'PointOnLine':{
      const basis=!a.moving?lineBasis(d,a.value!,tool,kernel).points:undefined;
      return ()=>{
        const t=parameters()![0];
        if(!within(t,a.value?.extent))return;
        const [p,q]=basis??[a.box.slice(0,3),a.box.slice(3)];
        return mix(p,q,t);
      };
    }
    case 'PointOnPlane':
      if(a.moving)return unsupported();
      return ()=>parameters()!.every(finite)?[]:undefined;
    case 'IntersectLinePlane':{
      if(!a.moving||b.moving)return unsupported();
      const plane=output(kernel,b.value!);
      if(plane.status!=='valid'||plane.display?.length!==3)return unsupported();
      const [o,x,y]=plane.display.map(p=>p.map(fixed)),normal=cross(diff(x,o),diff(y,o));
      return ()=>{
        if(a.box.length!==6)return;
        const p=a.box.slice(0,3),q=a.box.slice(3);
        const t=binary('/',dot(diff(o,p),normal),dot(diff(q,p),normal));
        return within(t,a.value?.extent)?mix(p,q,t):undefined;
      };
    }
    case 'Foot':{
      const basis=b.moving?undefined:output(kernel,b.value!);
      const line=basis?.status==='valid'?basis.display?.flat().map(fixed):undefined;
      return ()=>{
        const l=line??b.box;
        if(l.length!==6||!a.box.length)return;
        const p=l.slice(0,3),u=diff(l.slice(3),p);
        const t=binary('/',dot(diff(a.box,p),u),norm2(u));
        return add(p,scale(u,t));
      };
    }
    case 'Invert':case 'InvertCirclePoint':{
      if(b.moving||!b.value?.center)return unsupported();
      const center=displayVertices([b.value.center],kernel)[0].map(fixed);
      return ()=>diff(a.box,center).some(x=>!containsZero(x))?[]:undefined;
    }
    case 'Mirror':case 'MirrorLinePoint':
    case 'Rotate':case 'RotatePlanePoint':case 'RotateTrianglePoint':
      if(objects.slice(1).some(c=>c.moving))return unsupported();
      return ()=>parameters()!.every(finite)?[]:undefined;
    default:return unsupported();
  }
}
