import type {ConstructionDefinition,ConstructionResult,ExactComplexInput as Z,GeometryValue as Value,
  HomogeneousInput as H,KernelPort,LibraryImport,ObjectKind,ToolSpecification} from '@projective3d/contracts';
import {compute,geometryRequest,implicitPreview,output,surfaceResolution,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {lineImage} from '../tetrahedron/isogonal-line.ts';
import {planeImage,resampleIsogonal} from '../tetrahedron/isogonal-plane.ts';
import {InvalidRange,Ranges,requireRange,zero,type V} from './ranges-math.ts';
import {implicitTransform,invariantForm,parametricTransform,sampleTransform} from './cremona-equations.ts';

type MapData=NonNullable<Value['cremona']>;
const asH=(a:V):H=>[a[0],a[1],a[2],a[3]];
function normalize(k:Ranges,frame:readonly H[]){
  return frame.map(x=>{
    requireRange(!zero(x[3]),'Cremona 重心标架要求有限顶点');
    return asH(k.scale(k.inverse(x[3]),x));
  });
}

// Old Isoconjugation objects use affine columns even if a stored vertex
// has a nonunit homogeneous representative. Keep the original frame in J.
export function cremonaData(value:Value,kernel:KernelPort):MapData{
  if(value.cremona)return value.cremona;
  const iso=value.isoconjugation;
  requireRange(iso,'请选择 Cremona 变换或四面体等度共轭');
  return {frame:normalize(new Ranges(kernel),iso.frame),weights:iso.pole};
}

function space(k:Ranges,values:readonly Value[],isogonal:boolean):Value{
  if(values[0].isoconjugation)return {...values[0],cremona:cremonaData(values[0],k.kernel)};
  const frame=values[0].points;
  const fixedPoint=(values[1]??compute(k.kernel,geometryRequest(isogonal?'Incenter':'Centroid',[values[0]])) as Value).coordinates!;
  const {pole}=compute(k.kernel,{protocolVersion:1,op:'construct',tool:'Isoconjugation',points:[...frame,fixedPoint]}) as {pole:H};
  return {kind:'isoconjugation',points:[],isoconjugation:{frame,fixedPoint,pole},
    cremona:{frame:normalize(k,frame),weights:pole}};
}

function local(k:Ranges,frame:readonly H[],x:V):Z[]{
  try{return k.coordinates(frame,x);}
  catch(e){
    if(e instanceof InvalidRange)throw new InvalidRange('元素须在所选三角形的载面内');
    throw e;
  }
}

function weightVector(m:Value){
  const rows=m.matrix?.entries;
  requireRange(rows&&!m.matrix?.dimension&&(rows.length===1&&rows[0].length===3||
    rows.length===3&&rows.every(row=>row.length===1)),'权重须为无量纲三元行或列');
  return rows.flat();
}
function planar(k:Ranges,[triangle,fixed]:readonly Value[],isogonal:boolean):Value{
  const frame=normalize(k,triangle.points);
  const weights:V=fixed?.kind==='matrix'?weightVector(fixed):fixed?local(k,frame,fixed.coordinates!).map(x=>k.mul(x,x)):frame.map((_,i)=>{
    if(!isogonal)return '1';
    const v=k.plus(frame[(i+1)%3],k.scale('-1',frame[(i+2)%3]));
    return k.dot(v,v);
  });
  requireRange(weights.every(x=>!zero(x)),fixed?.matrix?'三个权重均须非零':'不动点不能位于三角形边的载线上');
  // The displayed diagonal matrix acts on the three quadratic monomials
  // (yz, zx, xy). Anchor metadata distinguishes it from a linear map.
  return {kind:'matrix',points:[],matrix:{entries:weights.map((z,i)=>weights.map((_,j)=>i===j?z:'0')),dimension:0},
    cremona:{frame,weights}};
}

// The inverse rational formula at a target on a single coordinate face
// does not give a preimage. The image outside the torus consists solely
// of vertices, each reached by a whole punctured exceptional divisor.
function preimage(k:Ranges,map:Value,x:Value){
  const c=cremonaData(map,k.kernel);
  const zeros=local(k,c.frame,x.coordinates!).filter(zero).length;
  requireRange(!zeros,zeros===c.frame.length-1?'顶点有整族原像, 请提取相对的例外边或面':'该点仅在像闭包内, 没有实际原像');
  return pointImage(k,c,x,true);
}

function pointImage(k:Ranges,c:MapData,x:Value,strict:boolean):ConstructionResult{
  const p=local(k,c.frame,x.coordinates!);
  const zeros=p.filter(zero).length;
  requireRange(zeros<2,'Cremona 基点或基线上没有像');
  requireRange(!strict||!zeros,'严格变换只在同构开集上取像');
  const q=c.weights.map((w,i)=>p.reduce<Z>((a,b,j)=>j===i?a:k.mul(a,b),w));
  const y=q.reduce<V>((a,w,i)=>k.plus(a,k.scale(w,c.frame[i])),['0','0','0','0']);
  return output(k.kernel,k.value('point',y));
}

function transform(d:ConstructionDefinition,k:Ranges,map:Value,x:Value,strict:boolean):ConstructionResult{
  const c=cremonaData(map,k.kernel),iso=map.isoconjugation;
  if(x.kind==='point')return pointImage(k,c,x,strict);
  if(iso){
    const frame=[...iso.frame,iso.fixedPoint];
    if(x.kind==='line')return lineImage(d,frame,[x.points[0],x.points[1]],k.kernel);
    if(x.kind==='plane')return planeImage(d,frame,x.coordinates!,k.kernel);
  }
  if(x.parameterMap||x.cubic)return parametricTransform(d,k,c,x);
  return implicitTransform(d,k,c,x,strict);
}

const resample:NonNullable<ToolSpecification['resample']>=(d,v,k)=>{
  if(v.parameterMap)return sampleTransform(d,v,k);
  if(v.isogonalSurface)return resampleIsogonal(d,v,k);
  if(v.equations&&v.equations.length<=2)return implicitPreview(v,surfaceResolution(d,36),d.appearance?.bounds,k);
  return {status:'valid',value:v,display:null,displayReason:'该曲线只能通过原构造求值'};
};
const data=(value:Value):ConstructionResult=>({status:'valid',value,display:[]});

export function cremonaTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(id:string,command:string,label:string,kind:ObjectKind,inputs:ObjectKind[],description:string,
    run:(d:ConstructionDefinition,k:Ranges,v:readonly Value[])=>ConstructionResult){
    tools.push({library,id,command,label,kind,inputs,description,group:'command',
      resample:metadataOnly||!['surface','curve'].includes(kind)||inputs[1]==='line'&&inputs[0]==='isoconjugation'?undefined:resample,
      evaluate:metadataOnly?undefined:(d,v,kernel)=>{
        if(d.parameters.scalars?.length)return {status:'invalid',reason:'此构造不接受额外参数'};
        try{return run(d,new Ranges(kernel),v);}
        catch(e){
          if(e instanceof InvalidRange)return {status:'invalid',reason:e.reason};
          if(e instanceof Error)return {status:'unsupported',reason:e.message};
          throw e;
        }
      }});
  }
  add('CremonaExisting','Cremona','等度共轭的 Cremona 变换','isoconjugation',['isoconjugation'],
    '选择已有四面体等度共轭.',(_,k,v)=>data(space(k,v,false)));
  add('CremonaTriangleWeights','Cremona','三权重平面 Cremona 变换','matrix',['triangle','matrix'],
    '选择三角形及三个非零权重组成的行或列.',(_,k,v)=>data(planar(k,v,false)));
  for(const planarMap of [false,true]){
    const anchor=planarMap?'triangle':'tetrahedron',kind=planarMap?'matrix':'isoconjugation';
    const carrier=planarMap?'三角形':'四面体',suffix=planarMap?'Triangle':'Tetrahedron';
    const make=planarMap?planar:space;
    add('Cremona'+suffix,'Cremona',carrier+'标准 Cremona 变换',kind,[anchor],
      '选择'+carrier+(planarMap?', 取等积共轭.':', 取等截共轭.'),(_,k,v)=>data(make(k,v,false)));
    add(planarMap?'CremonaTriangleFixed':'CremonaFixed','Cremona',carrier+'等度共轭',kind,[anchor,'point'],
      '选择'+carrier+'和不动点.',(_,k,v)=>data(make(k,v,false)));
    add('IsogonalCremona'+suffix,'IsogonalCremona',carrier+'等角共轭',kind,[anchor],
      '选择'+carrier+', 按度量确定等角共轭.',(_,k,v)=>data(make(k,v,true)));
    add('CremonaPreimage'+suffix,'CremonaPreimage','Cremona 点原像','point',[kind,'point'],
      '求实际唯一原像. 例外位置分别报告无原像或非唯一.',(_,k,[m,x])=>preimage(k,m,x));
    const forms:ObjectKind[]=planarMap?['point','line','circle','curve']:['point','plane','quadric','sphere','surface'];
    for(const target of forms)add('IsCremonaInvariant'+suffix+target,'IsCremonaInvariant','共轭不变判定','scalar',
      [kind,target],'检查点是否固定, 或严格变换后的方程是否与原方程成比例.',(_,k,[m,x])=>{
        const c=cremonaData(m,k.kernel);
        let invariant:boolean;
        if(x.kind==='point'){
          const y=pointImage(k,c,x,false);
          if(y.status!=='valid')return y;
          invariant=k.same(x.coordinates!,y.value.coordinates!);
        }else invariant=invariantForm(k,c,x);
        return data({kind:'scalar',points:[],scalar:{exact:invariant?'1':'0',dimension:0,approximation:Number(invariant)}});
      });
    for(const command of ['CremonaImage','StrictTransform','ImageClosure']){
      const label=command==='StrictTransform'?'严格变换':command==='ImageClosure'?'像闭包':'Cremona 求像';
      const targets:ObjectKind[]=planarMap?['point','line','circle','curve']:
        ['point','line','circle','curve','plane','sphere','quadric','surface'];
      for(const target of targets){
        const output=target==='point'?'point':['line','circle','curve'].includes(target)?'curve':'surface';
        const id=command+(planarMap?'Plane':'Space')+target[0].toUpperCase()+target.slice(1);
        add(id,command,label,output,[kind,target],'选择'+carrier+'的 Cremona 变换及其作用对象.',
          (d,k,[m,x])=>transform(d,k,m,x,command==='StrictTransform'));
      }
    }
  }
  return tools;
}
