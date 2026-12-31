import type {GeometryValue,SphereFamilyData} from '@projective3d/contracts';
import {dimension} from '@projective3d/basic/lie';
import {lieElement} from '@projective3d/document';
import {Formula} from './Formula';
import {PropRow} from './PropertyPrimitives';
import {objectTypeNames,sphereFamilyType} from './objectTypes';

function Carrier({row,precision}:{row:readonly number[];precision:number}){
  const carrier=lieElement(row);
  if(!carrier||carrier.kind==='infinity')return null;
  const sphere=carrier.kind==='sphere';
  const position=sphere?carrier.center:carrier.normal,parameter=sphere?carrier.radius:carrier.offset;
  const format=(v:number)=>Number(v.toPrecision(precision));
  return <>
    <PropRow label={sphere?'球心':'单位法向量'} math>
      <Formula>{'\\approx ('+position.map(format).join(', ')+')'}</Formula>
    </PropRow>
    <PropRow label={sphere?'有向半径':'有向距离'} math>
      <Formula>{(sphere?'r':'h')+' \\approx '+format(parameter)}</Formula>
    </PropRow>
  </>;
}

function Family({family:f,envelope}:{family:SphereFamilyData;envelope:boolean}){
  const [positive,negative,zero]=f.signature;
  const count=f.solutions?.length;
  const dim=dimension(f);
  const realType=positive&&negative?(zero?'退化不定':'不定'):positive?(zero?'半正定':'正定'):negative?(zero?'半负定':'负定'):'零型';
  return <>
    {envelope&&<PropRow label="母球族">{objectTypeNames[sphereFamilyType(f)]}</PropRow>}
    {!f.unions&&<>
      <PropRow label="子空间秩" math><Formula>{String(f.basis.length)}</Formula></PropRow>
      <PropRow label="二次型秩" math><Formula>{String(positive+negative)}</Formula></PropRow>
      <PropRow label="实型">{realType}</PropRow>
      <PropRow label="惯性指数" math><Formula>{'('+f.signature.join(', ')+')'}</Formula></PropRow>
    </>}
    {dim>0&&<>
      <PropRow label="可用参数"><Formula>{dim===1?'t':Array.from({length:dim},(_,i)=>'t_'+(i+1)).join(', ')}</Formula> (弧度)</PropRow>
      {positive===1&&negative===1&&<PropRow label="分支号"><Formula>1, 2</Formula> (默认 1)</PropRow>}
    </>}
    {f.type==='finite'&&count!==undefined&&count>0&&<PropRow label="成员序号">
      <Formula>{Array.from({length:count},(_,i)=>i+1).join(', ')}</Formula>
    </PropRow>}
  </>;
}

export function SphereProperties({value,precision}:{value:GeometryValue;precision:number}){
  if(value.kind==='lieSphere'&&value.lieSphere)return <Carrier row={value.lieSphere} precision={precision}/>;
  if(value.sphereFamily)return <Family family={value.sphereFamily} envelope={value.kind==='surface'}/>;
  return null;
}
