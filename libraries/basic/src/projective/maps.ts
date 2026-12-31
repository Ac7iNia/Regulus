import {Linear} from './dynamics-linear.ts';
import {curveAction,withPlaneAction} from './plane-action.ts';
import {metadataOnly} from '../descriptor-mode.ts';
import type {ConstructionResult,GeometryValue,HomogeneousInput,KernelPort,LibraryImport,MatrixValue,ObjectKind,ToolSpecification} from '@projective3d/contracts';
import {compute,geometryRequest,guarded,output,type ExtensionTool} from '@projective3d/library';
import {conjugateMap,conjugateMatrix,conjugateObject} from './semilinear.ts';
import {composePlane,inversePlane,strictPlaneImage} from './map-carriers.ts';

type Value=GeometryValue;
const matrix=(data:MatrixValue):Value=>({kind:'matrix',points:[],matrix:data});
const invalid=(reason:string):ConstructionResult=>({status:'invalid',reason});
const call=(kernel:KernelPort,command:string,inputs:readonly Value[])=>compute(kernel,geometryRequest(command,inputs)) as Value;

// F maps the creating frame to the world. The kernel both certifies
// invertibility and stores F M F^-1 together with its inverse in world coordinates.
function construct(kernel:KernelPort,anchors:readonly Value[],source:Value,conjugate=false,plane?:HomogeneousInput):ConstructionResult{
  if(!source.matrix)return {status:'unsupported',reason:'射影变换需要已求值的精确矩阵'};
  const value=conjugate?conjugateMap(kernel,source.matrix,anchors):call(kernel,anchors.length?'BaryTransformMap':'TransformMap',[...anchors,source]);
  return withPlaneAction({status:'valid',value:plane?{...value,plane}:value,display:[]},kernel);
}

export function projectiveMapTools(library:LibraryImport,worldTools:readonly ExtensionTool[]){
  const tools:ExtensionTool[]=[];
  function add(id:string,command:string,label:string,kind:ObjectKind,inputs:readonly ObjectKind[],description:string,evaluate:ToolSpecification['evaluate']){
    tools.push({library,id,command,label,kind,inputs,description,group:'command',
      evaluate:metadataOnly?undefined:(d,values,kernel)=>d.parameters.scalars?.length?invalid('此构造不接受额外数值参数'):evaluate(d,values,kernel)});
  }
  const points=Array<ObjectKind>(10).fill('point');
  for(const frame of [[],['tetrahedron'],['point','point','point','point']] as const){
    const prefix=frame.length?'Bary':'',suffix=frame.length===4?'Points':'';
    const label=frame.length?'重心标架的':'';
    const op=prefix+'ProjectiveMap';
    add(op+suffix,op,label+'射影变换','projectiveMap',[...frame,'matrix'],
      '用可逆无量纲四阶矩阵建立变换, 标架跟随创建时的输入.',
      (_,values,kernel)=>construct(kernel,values.slice(0,frame.length),values.at(-1)!));
    const semi=prefix+'SemilinearMap';
    add(semi+suffix,semi,label+'共轭半线性变换','projectiveMap',[...frame,'matrix'],
      '先取复共轭, 再作用可逆无量纲四阶矩阵.',
      (_,values,kernel)=>construct(kernel,values.slice(0,frame.length),values.at(-1)!,true));
    for(const lists of [false,true]){
      add(op+(lists?'Lists':'Pairs')+suffix,op,label+'五对点确定的变换'+(lists?' (有序列表)':''),'projectiveMap',
        [...frame,...(lists?['list','list'] as const:points)],'先给出原像五点, 再按对应顺序给出像五点. 每组中任意四点不共面.',
        (_,values,kernel)=>{
          const anchors=values.slice(0,frame.length),groups=values.slice(frame.length);
          if(lists&&groups.some(v=>v.list?.element!=='point'||v.list.items.length!==5))
            return invalid('每个列表须按顺序给出五个点');
          const pairs=lists?groups.flatMap(v=>v.list!.items):groups;
          const local=call(kernel,prefix+'Projectivity',[...anchors,...pairs]);
          return construct(kernel,anchors,local);
        });
    }
    add(prefix+'MapMatrix'+suffix,prefix+'Matrix',label+'射影变换矩阵','matrix',[...frame,'projectiveMap'],
      '在指定标架内导出此变换的归一化矩阵, 不改变它的作用.',
      (_,values,kernel)=>{
        const world=matrix(values.at(-1)!.projectiveMap!.world);
        return output(kernel,frame.length?call(kernel,'BaryTransformCoordinates',[...values.slice(0,-1),world]):world);
      });
  }

  add('InverseMap','Inverse','逆射影变换','projectiveMap',['projectiveMap'],'交换原像与像, 代表矩阵采用世界标架.',
    (_,[h],kernel)=>{
      const {world,inverse,conjugate}=h.projectiveMap!;
      return {status:'valid',value:{kind:'projectiveMap',points:[],...h.plane&&{plane:inversePlane(kernel,h)},
        projectiveMap:{chart:'world',matrix:inverse,world:inverse,inverse:world,...conjugate&&{conjugate}}},display:[]};
    });
  add('ComposeMaps','Compose','复合射影变换','projectiveMap',['projectiveMap','projectiveMap'],
    '先作用右侧变换, 再作用左侧变换. 两者可以使用不同标架.',
    (_,[left,right],kernel)=>{
      const a=left.projectiveMap!,b=right.projectiveMap!;
      // (A,s)(B,t) = (A s(B),st). Conjugating the right factor even
      // when the result is linear is essential for two antilinear inputs.
      const product=call(kernel,'MatrixMultiply',[matrix(a.world),matrix(a.conjugate?conjugateMatrix(kernel,b.world):b.world)]);
      try{return construct(kernel,[],product,a.conjugate!==b.conjugate,composePlane(kernel,left,right));}
      catch(e){
        if(e&&typeof e==='object'&&'status' in e&&e.status==='invalid'&&'reason' in e)return invalid(String(e.reason));
        throw e;
      }
    });

  // Use exactly the same action and sampling paths as Transform(M,X). In
  // particular, a transformed segment denotes the image of its support line.
  for(const t of worldTools){
    if(!t.id.startsWith('Transform'))continue;
    const target=t.inputs[1];
    for(const [id,command] of [['MapImage','Transform'],['MapStrictImage','Image'],['MapPreimage','Preimage']] as const){
      const inverse=command==='Preimage';
      add(id+t.id.slice('Transform'.length),command,(inverse?t.label.replace('射影像','射影原像'):t.label)+' (命名变换)',t.kind,['projectiveMap',target],
        (inverse?'按已命名的变换求原像.':'按已命名的变换求像.')+(command==='Transform'?' 平面对应取空间延拓.':' 平面对应限于指定载面.')+
          (target==='line'?' 线段和射线取整条载线.':''),
        (d,[h,x],kernel)=>{
          if(h.plane&&command!=='Transform'){
            const error=strictPlaneImage(kernel,h,x,inverse);
            if(error)return error;
            if(x.kind==='curve'||x.kind==='circle')h=curveAction(new Linear(kernel),h);
          }
          const m=h.projectiveMap!;
          const values=[matrix(inverse?m.inverse:m.world),m.conjugate?conjugateObject(kernel,x):x];
          if(t.evaluate)return t.evaluate(d,values,kernel);
          const result=call(kernel,t.command,values);
          return output(kernel,result.kind==='line'?{...result,extent:'line'}:result);
        });
    }
  }
  return tools;
}

// A detached map retains its exact normalized world action, not its frame,
// defining point pairs or an approximation of the matrix on screen.
export function fixedProjectiveMap(library:LibraryImport):ToolSpecification{
  return {reference:{package:library.package,version:library.version,name:'FixedProjectiveMap'},
    output:'projectiveMap',inputs:[],guarantee:'exact-supported-field',
    domain:'世界标架中的射影变换',degeneracy:'矩阵须可逆',
    literalFrom:v=>v.projectiveMap?{literal:[...v.projectiveMap.world.entries.flat(),...(v.plane??[]),...(v.projectiveMap.conjugate?['conjugate']:[])]}:undefined,
    evaluate:/* @__PURE__ */ guarded((d,_,kernel)=>{
      const data=d.parameters.literal??[],conjugate=data.at(-1)==='conjugate';
      const raw=conjugate?data.slice(0,-1):data;
      if(raw.length!==16&&raw.length!==20)return invalid('独立射影变换需要 16 个精确矩阵元素和可选的四个载面系数');
      const entries=Array.from({length:4},(_,i)=>raw.slice(4*i,4*i+4));
      const plane=raw.length===20?call(kernel,'PlaneFromMatrix',[matrix({entries:raw.slice(16).map(z=>[z]),dimension:0})]).coordinates:undefined;
      return construct(kernel,[],matrix({entries,dimension:0}),conjugate,plane);
    })};
}
