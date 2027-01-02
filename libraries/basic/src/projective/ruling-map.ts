import {scalar} from './dynamics-linear.ts';
import type {GeometryValue as V,KernelPort,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {guarded,output,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {canonicalIndices,ordinal} from './deep-indices.ts';
import {field,matrix,requireThat,zero,type Row} from './quartics-field.ts';
import {pencil,type Pencil} from './quartics-pencil.ts';
import {rulingImage} from './quartics-geometry.ts';

// A coefficient table for the two generators, selected member and family.
// This is a map of the base curve, with no ambient projective action.
type Ruling={p:Pencil;q:V;branch:number};
const known=new WeakMap<V,Ruling>();
function create(p:Pencil,q:V,branch:number){
  p.smooth();
  p.contains(q);
  requireThat(q.rank===4||q.rank===3,'母线对合需要非退化二次曲面或秩三锥面');
  requireThat(q.rank===4||branch===0,'锥面仅有一族母线');
  const value=matrix([p.member(['1','0']).coefficients!,p.member(['0','1']).coefficients!,
    q.coefficients!,[String(branch+1),...Array<string>(9).fill('0')]]);
  known.set(value,{p,q,branch});
  return value;
}

export function fixedRulingMap(kernel:KernelPort,raw:Row):V{
  requireThat(raw.length===40&&raw.slice(31).every(zero),'母线对合的系数格式无效');
  const k=field(kernel);
  const quadric=(i:number)=>k.call('QuadricForm',[],raw.slice(i,i+10));
  return create(pencil(kernel,quadric(0),quadric(10)),quadric(20),ordinal(raw[30],2,'分支')-1);
}

function read(kernel:KernelPort,v:V){
  const cached=known.get(v);
  if(cached)return cached;
  const m=v.matrix;
  requireThat(m?.dimension===0&&m.entries.length===4&&m.entries.every(row=>row.length===10),'需要已定义的母线对合');
  const decoded=known.get(fixedRulingMap(kernel,m.entries.flat()))!;
  known.set(v,decoded);
  return decoded;
}

export function rulingMapTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(id:string,label:string,inputs:ObjectKind[],description:string,run:(k:KernelPort,v:readonly V[],args:Row)=>V,
    construct=false){
    const kind=id==='RulingMapImage'?'point':id==='RulingMapIsInvolution'?'scalar':'matrix';
    tools.push({library,id,command:construct?'RulingInvolution':id,kind,inputs,label,description,group:'command',
      ...construct&&{fields:['分支'],scalars:1,defaults:['1']},
      evaluate:metadataOnly?undefined:guarded((d,v,k)=>{
        try{
          const args=d.parameters.scalars??[];
          requireThat(args.length===Number(construct),'母线对合参数数量不符');
          return output(k,run(k,v,canonicalIndices(k,args)));
        }catch(e){
          if(!(e instanceof Error))throw e;
          return {status:e instanceof RangeError?'invalid':'unsupported',reason:e.message};
        }
      })});
  }
  add('RulingMapSystem','母线对合',['quadricSystem','quadric'],'选择二次曲面束, 束成员和母线族.',
    (k,[s,q],a)=>create(pencil(k,s),q,ordinal(a[0],2,'分支')-1),true);
  for(const pair of [false,true]){
    add(pair?'RulingMapPair':'RulingMapCurve','母线对合',pair?['quadric','quadric','quadric']:['curve','quadric'],
      '选择光滑椭圆四次曲线或确定它的两张二次曲面, 再选束成员和母线族. 锥面仅有第 1 族.',
      (k,v,a)=>create(pencil(k,v[0],pair?v[1]:undefined),v.at(-1)!,ordinal(a[0],2,'分支')-1),true);
  }
  add('RulingMapIsInvolution','判定母线对合',['matrix'],'在光滑基曲线上, 每条母线交换两个交点, 重合时为不动点.',(k,[v])=>{
    read(k,v);
    return scalar(true);
  });
  add('RulingMapImage','母线对合像',['matrix','point'],'沿指定母线族求同一基曲线上的另一交点.',(k,[v,x])=>{
    const {p,q,branch}=read(k,v);
    return rulingImage(p,q,x,branch);
  });
  add('RulingMapInverse','逆母线对合',['matrix'],'同一母线对合是自身的逆.',(k,[v])=>{read(k,v);return v;});
  return tools;
}
