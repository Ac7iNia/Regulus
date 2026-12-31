import type {GeometryValue} from '@projective3d/contracts';
import {Formula} from './Formula';
import {formula} from './SectionDetails';
import {MathBlock,PropDrawer} from './PropertyPrimitives';

export function CommonFactors({value}:{value?:GeometryValue}){
  const part=value?.system??(value?.split?.status==='shared'?value.split:undefined);
  const split=part?.planeFactors;
  if(!split||part?.common?.degree===1)return null;
  if(split.warning)return <div className="object-state">{split.warning}</div>;
  if(!split.planes.length)return null;
  return <PropDrawer name="detail:common-factors" title="公共平面分解" meta={split.planes.length+' 个平面'}>
    {split.planes.map(({equation,multiplicity},i)=><MathBlock key={i} compact
      label={'平面 '+(i+1)} meta={multiplicity>1?<>重数 <Formula>{String(multiplicity)}</Formula></>:undefined}>
      <Formula>{formula(equation.terms,'xyzw')+' = 0'}</Formula>
    </MathBlock>)}
    {split.remainder.degree>0&&<MathBlock compact label="剩余公共曲面">
      <Formula>{formula(split.remainder.terms,'xyzw')+' = 0'}</Formula>
    </MathBlock>}
  </PropDrawer>;
}
