import type {GeometryValue as V,HomogeneousInput,KernelPort,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {compute,conicResult,exactConicForm,output,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {canonicalIndices,ordinal} from './deep-indices.ts';
import {field,matrix,requireThat,transpose,zero,type Row} from './quartics-field.ts';

const infinity:HomogeneousInput=['0','0','0','1'];

// Embed (u:v:t) in the ordinary z=0 plane. Do not divide line endpoints
// by t: a finite directrix may have one ideal basis point in this chart.
function local(v:V,i:number,kernel:KernelPort):V{
  const embed=(p:HomogeneousInput):HomogeneousInput=>{
    requireThat(zero(p[3]),'请选择无穷远平面内的对象');
    return [p[i],p[(i+1)%3],'0',p[(i+2)%3]];
  };
  if(v.kind==='line'){
    const points=v.points.map(embed);
    requireThat(points.some(p=>!zero(p[3])),'准线不能是局部无穷远线');
    return {kind:'line',points};
  }
  const coordinates=embed(v.coordinates!);
  requireThat(!zero(coordinates[3]),'请选择局部有限点');
  const info=compute(kernel,{protocolVersion:1,op:'point',point:coordinates}) as {reality:string};
  requireThat(info.reality==='real','请选择实方向点');
  return {kind:'point',coordinates,points:[coordinates]};
}

function localConic(kernel:KernelPort,tool:string,inputs:readonly V[],i:number){
  const values=inputs.map(v=>local(v,i,kernel));
  if(tool==='CircleCenterPointPlane')values.push({kind:'plane',coordinates:['0','0','1','0'],points:[]});
  const q=field(kernel).call(tool,values).coefficients!;
  // Restrict to z=0 before cyclically permuting (u,v,t) into (x,y,z).
  // The mixed coefficients already contain the factor of two.
  const squares=[q[0],q[1],q[3]],mixed=[q[4],q[8],q[6]];
  const rotate=(row:Row)=>row.slice(3-i).concat(row.slice(0,3-i));
  const [xy,yz,xz]=rotate(mixed);
  const coefficients=[...rotate(squares),'0',xy,xz,'0',yz,'0','0'];
  const {preview,...value}=compute(kernel,{protocolVersion:1,op:'construct',tool:'FixedConic',
    indices:[0,1,2],scalars:[...infinity,...coefficients]}) as V&{preview:number[]|null};
  return conicResult(value,null,0,0);
}

function cone(kernel:KernelPort,[vertex,curve]:readonly V[]){
  const a=vertex.coordinates!;
  requireThat(!zero(a[3]),'锥顶须为有限点');
  const {plane,coefficients}=exactConicForm(curve);
  requireThat(plane.slice(0,3).every(zero)&&!zero(plane[3]),'请选择无穷远平面内的圆锥曲线');
  // Each ray through A has direction A_w X - X_w A. Pull back the
  // restricted form without normalizing A or inverting a singular conic.
  const k=field(kernel),q=k.form(coefficients).slice(0,3).map(row=>row.slice(0,3));
  const offset=k.lin('0',a,'-1',a);
  const m=[0,1,2].map(i=>[...a.slice(0,3).map((_,j)=>i===j?a[3]:'0'),offset[i]]);
  const form=k.product(transpose(m),k.product(q,m));
  return output(kernel,k.call('QuadricFromMatrix',[matrix(form)]));
}

export function infinityConicTools(library:LibraryImport):ExtensionTool[]{
  function tool(command:string,label:string,inputs:ObjectKind[],operation?:string,id=command):ExtensionTool{
    const fields=operation?['标架']:[];
    return {library,command,id,label,inputs,group:'command',kind:operation?'curve':'quadric',
      fields,scalars:fields.length,defaults:operation?['1']:[],
      description:operation?label+'. 标架 1, 2, 3 分别对应 XY, YZ, ZX.':'选择有限锥顶和无穷远平面内的圆锥曲线.',
      evaluate:metadataOnly?undefined:(d,values,kernel)=>{
        try{
          const raw=d.parameters.scalars??[];
          requireThat(raw.length===fields.length,'参数个数不符');
          if(values.some(v=>v.approximate||v.precision&&v.precision.tier!=='exact'))throw new Error('需要精确输入');
          if(!operation)return cone(kernel,values);
          const i=ordinal(canonicalIndices(kernel,raw)[0],3,'标架')-1;
          return localConic(kernel,operation,values,i);
        }catch(e){
          if(!(e instanceof Error))throw e;
          return {status:e instanceof RangeError?'invalid':'unsupported',reason:e.message};
        }
      }};
  }
  return [
    tool('LocalCircle','局部圆(圆心和一点)',['point','point'],'CircleCenterPointPlane'),
    tool('LocalCircle','局部圆(三点)',['point','point','point'],'CircleThreePoints','LocalCircleThree'),
    tool('LocalEllipse','局部椭圆',['point','point','point'],'Ellipse'),
    tool('LocalHyperbola','局部双曲线',['point','point','point'],'Hyperbola'),
    tool('LocalParabola','局部抛物线',['point','line'],'Parabola'),
    tool('DirectionCone','方向锥面',['point','curve'])
  ];
}
