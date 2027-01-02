import type {GeometryValue as V,KernelPort,LibraryImport} from '@projective3d/contracts';
import {checkedFrame,compute,guarded,output,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {canonicalIndices,ordinal} from './deep-indices.ts';
import {field,requireThat,zero} from './quartics-field.ts';

const pairs=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];
type Directions={face:V[];edge:V[];diagonal:V[];normal:V[]};
const cache=new WeakMap<V,Directions>();

export function tetraDirections(v:V,kernel:KernelPort):Directions{
  requireThat(v.kind==='tetrahedron'&&v.points.length===4,'需要四面体');
  if(v.approximate||v.precision&&v.precision.tier!=='exact')throw new Error('四面体方向需要精确顶点');
  const previous=cache.get(v);
  if(previous)return previous;
  const vertices=checkedFrame([v],kernel),k=field(kernel);
  // Vertices may have different homogeneous weights. Intersect their
  // carrier with the world horizon instead of subtracting representatives.
  const edge=pairs.map(([i,j])=>k.call('IdealPoint',[{kind:'line',points:[vertices[i],vertices[j]]}]));
  function join(a:V,b:V):V{
    const points=[a.coordinates!,b.coordinates!] as const;
    const {plucker}=compute(kernel,{protocolVersion:1,op:'line',line:points}) as Pick<V,'plucker'>;
    return {kind:'line',extent:'line',points,plucker};
  }
  // The three edges excluding vertex i lie in its opposite face.
  // Complementary pairs occupy reversed positions in the edge list.
  const face=vertices.map((_,i)=>{
    const [a,b]=edge.filter((_,j)=>!pairs[j].includes(i));
    return join(a,b);
  });
  const diagonal=[0,1,2].map(i=>join(edge[i],edge[5-i]));
  const absolute=k.call('AbsoluteConic',[]);
  const normal=face.map(l=>k.call('Pole',[l,absolute]));
  const result={face,edge,diagonal,normal};
  cache.set(v,result);
  return result;
}

export function infinityTetraTools(library:LibraryImport):ExtensionTool[]{
  const specs=[
    ['TetraDirectionFace','四面体面方向线','line','face',4,'按所对顶点编号 1 至 4.'],
    ['TetraDirectionEdge','四面体棱方向点','point','edge',6,'按 12, 13, 14, 23, 24, 34 顺序编号 1 至 6.'],
    ['TetraDirectionDiagonal','对棱方向点连线','line','diagonal',3,'按 12 与 34, 13 与 24, 14 与 23 顺序编号 1 至 3.'],
    ['TetraDirectionNormal','四面体面法向点','point','normal',4,'按所对顶点编号 1 至 4.']
  ] as const;
  const tools=specs.map(([command,label,kind,key,count,description]):ExtensionTool=>({
    command,id:command,library,group:'command',inputs:['tetrahedron'],label,kind,description,
    fields:['序号'],defaults:['1'],scalars:1,
    evaluate:metadataOnly?undefined:guarded((d,[v],kernel)=>{
      try{
        const args=canonicalIndices(kernel,d.parameters.scalars??[]);
        requireThat(args.length===1,'需要一个序号');
        const index=ordinal(args[0],count)-1;
        return output(kernel,tetraDirections(v,kernel)[key][index]);
      }catch(e){
        if(!(e instanceof Error))throw e;
        return {status:e instanceof RangeError?'invalid':'unsupported',reason:e.message};
      }
    })
  }));
  tools.push({id:'VectorDirection',command:'VectorDirection',library,group:'command',inputs:['vector'],kind:'point',
    label:'向量方向点',description:'取非零向量的无穷远点.',
    evaluate:metadataOnly?undefined:guarded((_,[v],kernel)=>{
      const a=v.vector?.components;
      if(a?.length!==3)return {status:'invalid',reason:'需要三维向量'};
      if(a.every(zero))return {status:'invalid',reason:'零向量没有方向'};
      return output(kernel,field(kernel).call('HomogeneousPoint',[],[...a,'0']));
    })
  });
  return tools;
}
