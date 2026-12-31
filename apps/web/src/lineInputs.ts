import type {ConstructionDefinition as Definition,ObjectKind} from '@projective3d/contracts';
import {orderedInputs} from '@projective3d/basic';
import {lineGeometryAliases,lineGeometryTools} from '@projective3d/basic/line-geometry';
import {objectType,type ObjectResults} from './objectTypes.ts';

export function lineVariants(id:string){
  if(id==='@LineSeries')return lineGeometryTools.filter(t=>t.id==='LineSpan'||t.id==='OppositeRegulus');
  const command=lineGeometryTools.find(t=>t.id===id)!.command;
  const alias=id==='LinePencil'?'LineFamily':id;
  return lineGeometryTools.filter(t=>!['FirstMember','FirstAxis'].includes(t.id)&&(
    t.command===command||lineGeometryAliases[t.id]===alias||
    id==='LineComplex'&&t.command==='BaryLineComplex'||
    id==='OppositeRegulus'&&['QuadricRegulus','SphereRegulus'].includes(t.id)||
    id==='KleinSection'&&t.command==='BaryKleinSection'));
}

type Input=Pick<Definition,'id'|'kind'>;
const transversalHints=['选取 1 至 5 条载线求公共截线, 或选两个直线族取交集.','取与这条轴线相交的所有直线.',
  '两条异面直线确定线性线汇.','三条两两异面直线的公共截线构成 Regulus.','求四条直线的公共截线, 保留重数和非实解.','求五条直线的公共截线.'];

export function complexSelection(current:string,inputs:readonly (Input|undefined)[],item:Definition,results:ObjectResults,frameId?:string){
  const line=item.kind==='line'||item.kind==='segment';
  if(line&&current==='SpecialComplex'&&inputs[0])return {id:'ComplexThrough',picks:[inputs[0].id,item.id]};
  if(inputs.some(d=>d&&d.kind!=='tetrahedron'))return;
  if(line)return {id:'SpecialComplex',picks:[item.id]};
  if(item.kind==='curve'&&objectType(item,results.get(item.id))==='twistedCubic')return {id:'AssociatedComplex',picks:[item.id]};
  if(item.kind==='matrix')return frameId?{id:'BaryComplexMatrix',picks:[frameId,item.id]}:{id:'ComplexMatrix',picks:[item.id]};
}

// A point, plane or line can be complete in itself and still admit another
// selection. Use the command signatures for both acceptance and completion.
export function familyInputs(id:string,inputs:readonly Input[]){
  const options=lineVariants(id);
  const kinds=new Set<ObjectKind>(['segment',...options.flatMap(t=>t.inputs)]);
  const tool=options.find(t=>orderedInputs(t,inputs));
  const more=options.some(t=>t.inputs.length>inputs.length&&orderedInputs(t,inputs,true));
  const slots=Array.from({length:inputs.length+Number(more)},(_,i)=>{
    const others=inputs.filter((_,j)=>i!==j);
    const allowed=new Set([...kinds].filter(kind=>options.some(t=>orderedInputs(t,[...others,{kind,id:''}],true))));
    return (candidate:Input)=>allowed.has(candidate.kind)&&others.every(d=>d.id!==candidate.id);
  });
  let prompt=transversalHints[inputs.length];
  if(id==='LinePencil'){
    if(!inputs.length)prompt='选点作点星, 选平面或三角形作线场. 选点和所在平面或两条相交直线作直线束.';
    else if(!tool)prompt='请选择另一条相交直线.';
    else if(tool.id==='LineStar')prompt='取过此点的全部直线, 也可再选所在平面作直线束.';
    else if(more)prompt='取此平面内的全部直线, 也可再选平面内一点作直线束.';
    else prompt=tool.description??tool.label;
  }else if(id==='@LineSeries'){
    prompt=!inputs.length?'选择三条两两异面的直线, 或选择已有的 Regulus':
      tool?.id==='OppositeRegulus'?'创建同一二次曲面上的另一组 Regulus':tool?'创建包含所选直线的 Regulus':'选择直线 '+(inputs.length+1);
  }else if(id==='LineSpan'){
    prompt=tool&&!more?'创建所选对象张成的直线族':tool?'已选 '+inputs.length+' 条直线, 可继续选择':
      inputs.length?'选择直线或直线族':'选择 2 至 5 条直线, 两个直线族或一线一族';
  }else if(id==='Transversals'){
    if(inputs[0]?.kind==='lineFamily')prompt=tool?'联立两个直线族的全部约束.':'请再选一个直线族.';
  }else if(id==='LineCongruence'){
    prompt=!inputs.length?'选择两条准线或两个线性线丛':inputs[0].kind==='lineFamily'?'选择第二个线性线丛':'选择第二条准线';
  }else if(id==='Regulus'||id==='OppositeRegulus'){
    prompt=!inputs.length?(id==='Regulus'?'选择三条准线, 或二次曲面和其上一条直线':'选择 Regulus, 或二次曲面和其上一条直线'):
      inputs.some(d=>d.kind==='quadric'||d.kind==='sphere')?'选择曲面上的直线':
      id==='OppositeRegulus'?'选择所在二次曲面':inputs.length===1?'选择第二条准线或所在二次曲面':'选择第三条准线';
  }else prompt=tool?.description??options[0].label;
  return {tool,slots,prompt,more,ordered:tool&&orderedInputs(tool,inputs)};
}
