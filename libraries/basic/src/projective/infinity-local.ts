import type {GeometryValue as V,HomogeneousInput as H,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {compute,output,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {quantities} from '../quantities.ts';
import {evaluateDynamicScalar} from '../quantity-error.ts';
import {canonicalIndices,ordinal} from './deep-indices.ts';
import {field,requireThat,zero,type Row} from './quartics-field.ts';

// Embed the creation chart in the ordinary z=0 plane. Keep all homogeneous
// coordinates, including those of the points spanning each input line.
export function infinityLocalTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(command:string,label:string,kind:ObjectKind,inputs:ObjectKind[],op=command,extra?:string){
    const fields=[...extra?[extra]:[],'标架'];
    tools.push({id:command+(op==='AngleLines'?'Lines':''),command,label,library,inputs,kind,group:'command',
      fields,defaults:fields.map(()=>'1'),scalars:fields.length,description:label+' (标架 1 XY, 2 YZ, 3 ZX).',
      evaluate:metadataOnly?undefined:(d,values,kernel)=>{
        try{
          const args=canonicalIndices(kernel,d.parameters.scalars??[]);
          requireThat(args.length===fields.length,'参数个数不符');
          const i=ordinal(args.at(-1)!,3,'标架')-1,j=(i+1)%3,h=(i+2)%3,k=field(kernel);
          function to(p:H):H{
            requireThat(zero(p[3]),'请选择无穷远平面上的对象');
            return [p[i],p[j],'0',p[h]];
          }
          function back(p:H):H{
            requireThat(zero(p[2]),'结果不在局部平面');
            const a=[p[0],p[1],p[3]];
            return [a[(3-i)%3],a[(4-i)%3],a[(5-i)%3],'0'];
          }
          const point=(p:H):V=>({kind:'point',coordinates:p,points:[p]});
          const v=values.map((x):V=>x.kind==='point'?point(to(x.coordinates!)):{kind:'line',points:x.points.map(to)});
          const p=(n:number)=>v[n].coordinates!;
          const affine=(a:H)=>{requireThat(!zero(a[3]),'请选择局部有限点');return a.slice(0,2).map(x=>k.div(x,a[3]));};
          const xy=(a:Row)=>point([a[0],a[1],'0','1']);
          const mid=()=>point((compute(kernel,{protocolVersion:1,op:'midpoint',a:p(0),b:p(1)}) as {coordinates:H}).coordinates);
          function build():V{
            if(op==='LocalMidpoint')return mid();
            if(op==='LocalDistance'){
              const {scalar,precision}=evaluateDynamicScalar({op:'distance',a:0,b:1},quantities(kernel,v),v,d.parameters.precisionMode);
              return {kind:'scalar',points:[],scalar,precision,approximate:scalar.exact===undefined};
            }
            if(op==='LocalBisector'){
              const [a,b]=[affine(p(0)),affine(p(1))],m=mid().coordinates!;
              const [x,y]=k.lin('1',a,'-1',b);
              requireThat(!zero(x)||!zero(y),'两点重合');
              return {kind:'line',points:[m,[y,k.mul('-1',x),'0','0']]};
            }
            if(op==='LocalPerpendicular'){
              const [a,b]=v[1].points;
              const [x,y]=k.lin(a[3],b.slice(0,2),k.mul('-1',b[3]),a.slice(0,2));
              requireThat(!zero(x)||!zero(y),'局部无穷远线没有唯一垂线');
              affine(p(0));
              return {kind:'line',points:[p(0),[y,k.mul('-1',x),'0','0']]};
            }
            if(op==='LocalTranslate')return xy(k.lin('1',affine(p(0)),'1',k.lin('1',affine(p(2)),'-1',affine(p(1)))));
            if(op==='LocalReflect'){
              const foot=k.call('Foot',v);
              return xy(k.lin('2',affine(foot.coordinates!),'-1',affine(p(0))));
            }
            if(op==='LocalInvert'||op==='LocalRotate'){
              const o=affine(p(1)),delta=k.lin('1',affine(p(0)),'-1',o);
              if(op==='LocalRotate'){
                // Rational parametrization of SO(2), with tan(theta/2) as parameter.
                const t=args[0],q=k.mul(t,t),r=k.add('1',q),c=k.div(k.sub('1',q),r),s=k.div(k.mul('2',t),r);
                return xy(k.lin('1',o,'1',k.apply([[c,k.mul('-1',s)],[s,c]],delta)));
              }
              const radius=k.lin('1',affine(p(2)),'-1',o),norm=(v:Row)=>k.apply([v],v)[0];
              requireThat(!zero(norm(radius))&&!zero(norm(delta)),'反演半径或距中心距离为零');
              return xy(k.lin('1',o,k.div(norm(radius),norm(delta)),delta));
            }
            return k.call(op,v,extra?[args[0]]:[]);
          }
          const result=build();
          if(kind==='scalar')return {status:'valid',value:result,display:[]};
          return output(kernel,kind==='point'?k.call('HomogeneousPoint',[],back(result.coordinates!)):
            {kind:'line',points:result.points.map(back),extent:'line'});
        }catch(e){
          if(!(e instanceof Error))throw e;
          return {status:e instanceof RangeError?'invalid':'unsupported',reason:e.message};
        }
      }});
  }
  add('LocalMidpoint','局部中点','point',['point','point']);
  add('LocalDistance','局部距离','scalar',['point','point']);
  add('LocalBisector','局部垂直平分线','line',['point','point']);
  add('LocalFoot','局部垂足','point',['point','line'],'Foot');
  add('LocalPerpendicular','局部垂线','line',['point','line']);
  add('LocalParallel','局部平行线','line',['point','line'],'ParallelLine');
  add('LocalAngle','局部角度','scalar',['line','line'],'AngleLines');
  add('LocalAngle','局部三点角','scalar',['point','point','point'],'Angle');
  add('LocalAngleBisector','局部角平分线','line',['point','point','point'],'AngleBisector','分支');
  add('LocalReflect','局部镜像','point',['point','line']);
  add('LocalInvert','局部圆反演','point',['point','point','point']);
  add('LocalRotate','局部旋转','point',['point','point'],'LocalRotate','半角正切');
  add('LocalTranslate','局部平移','point',['point','point','point']);
  return tools;
}
