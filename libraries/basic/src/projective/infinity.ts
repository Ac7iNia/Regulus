import {canonicalIndices,ordinal} from './deep-indices.ts';
import type {GeometryValue as V,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {complexLiteral,compute,output,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {field,matrix,requireThat,zero,type Field,type Row} from './quartics-field.ts';

function xyz(p:V){
  requireThat(p.coordinates&&zero(p.coordinates[3]),'请选择无穷远点');
  return p.coordinates.slice(0,3);
}
const point=(k:Field,a:Row)=>k.call('HomogeneousPoint',[],[...a,'0']);
const plane=(k:Field,a:Row)=>k.call('HomogeneousPlane',[],[...a,'0']);
function section(k:Field,p:V){
  requireThat(p.coordinates?.slice(0,3).some(x=>!zero(x)),'无穷远平面没有唯一截线');
  return k.call('IntersectPlanes',[p,k.call('InfinityPlane',[])]);
}
function normal(k:Field,l:V){
  requireThat(l.points.length===2&&l.points.every(p=>zero(p[3])),'请选择无穷远直线');
  return xyz(k.call('Pole',[l,k.call('AbsoluteConic',[])]));
}
export function infinityTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(command:string,label:string,kind:ObjectKind,inputs:ObjectKind[],fields:string[],
    action:(k:Field,v:readonly V[],args:Row)=>V,suffix=''){
    tools.push({library,command,id:command+suffix,group:'command',label,kind,inputs,fields,scalars:fields.length,
      defaults:fields.map((_,i)=>i===0?'1':'0'),description:label,
      evaluate:metadataOnly?undefined:(d,v,kernel)=>{
        try{
          const raw=d.parameters.scalars??[];
          const args=fields[0]==='标架'?canonicalIndices(kernel,raw):raw.map(complexLiteral);
          requireThat(args.length===fields.length,'参数个数不符');
          const value=action(field(kernel),v,args);
          if(value.kind==='line'){
            const [a,b]=value.points;
            compute(kernel,{protocolVersion:1,op:'line',line:[a,b],normalize:false});
            return output(kernel,{...value,extent:'line'});
          }
          return output(kernel,value);
        }catch(e){
          if(!(e instanceof Error))throw e;
          return {status:e instanceof RangeError?'invalid':'unsupported',reason:e.message};
        }
      }});
  }
  add('DirectionPoint','方向点','point',[],['U','V'],(k,_,a)=>point(k,[...a,'1']));
  add('DirectionLine','方向线','line',[],['a','b','c'],(k,_,a)=>section(k,plane(k,a)));
  add('DirectionCoordinates','方向齐次坐标','matrix',['point'],[],(_, [p])=>matrix(xyz(p).map(x=>[x])));
  add('InfinityLine','平面的无穷远线','line',['plane'],[],(k,[p])=>section(k,p));
  add('InfinitySection','直线的方向点','point',['line'],[],(k,v)=>k.call('IdealPoint',[...v]),'Line');
  add('InfinitySection','平面的方向线','line',['plane'],[],(k,[p])=>section(k,p),'Plane');
  add('DirectionJoin','过两个载线方向的直线','line',['line','line'],[],(k,v)=>({
    kind:'line',points:v.map(l=>k.call('IdealPoint',[l]).coordinates!)
  }));
  add('AbsolutePolar','球圆极线','line',['point'],[],(k,[p])=>section(k,plane(k,xyz(p))));
  add('AbsolutePole','球圆极点','point',['line'],[],(k,[l])=>point(k,normal(k,l)));
  for(const kind of ['point','line'] as const){
    add('DirectionAngle','空间方向夹角','scalar',[kind,kind],[],(k,v)=>
      k.call('AnglePlanes',v.map(p=>plane(k,kind==='point'?xyz(p):normal(k,p)))),kind==='point'?'Points':'Lines');
  }
  add('NegativeInverse','球圆负反演','point',['point'],[],(k,[p])=>negative(k,xyz(p),0));
  add('NegativeInverse','球圆负反演','point',['point'],['标架'],(k,[p],a)=>negative(k,xyz(p),chart(a[0])),'Chart');
  add('DirectionNormalPlane','过点作法向平面','plane',['point','point'],[],(k,[p,n])=>{
    const x=p.coordinates!,v=xyz(n);
    requireThat(!zero(x[3]),'请选择有限点');
    return k.call('HomogeneousPlane',[],[...v.map(a=>k.mul(a,x[3])),k.mul('-1',k.apply([v],x.slice(0,3))[0])]);
  });
  add('OrthogonalDirection','公共垂直方向','point',['point','point'],[],(k,v)=>
    k.call('IntersectLines',v.map(p=>section(k,plane(k,xyz(p))))));
  return tools;
}
export function chart(z:Row[number]){
  return ordinal(z,3,'标架')-1;
}
function negative(k:Field,p:Row,i:number){
  const x=p[i],y=p[(i+1)%3],t=p[(i+2)%3];
  const q=k.add(k.mul(x,x),k.mul(y,y));
  requireThat(!zero(t)&&!zero(q),'局部无穷远点, 原点或迷向方向没有有限负反演像');
  const h=[k.mul(x,t),k.mul(y,t),k.mul('-1',q)];
  return point(k,[...h.slice(3-i),...h.slice(0,3-i)]);
}
