import type {ConstructionDefinition} from '@projective3d/contracts';
import {Formula} from './Formula';
import {MathBlock} from './PropertyPrimitives';
import {originalPlaneFrame,planeModeNames} from './planeLocalPoints';

// Read the original slots, even when the owner has a different view frame
// now or an upstream point is temporarily undefined.
export function LocalPointBinding({point,names}:{point:ConstructionDefinition;names:ReadonlyMap<string,string>}){
  const frame=originalPlaneFrame(point);
  if(!frame)return null;
  const [carrier,...basis]=point.inputs.map(id=>names.get(id)??'?');
  const cartesian=frame.mode==='cartesian';
  const values=point.parameters.scalars!.slice(cartesian?3:1);
  return <div role="group" aria-label="局部点定义">
    <MathBlock compact label={planeModeNames[frame.mode]} meta={carrier+' / '+basis.join(', ')}>
      <Formula>{'('+values.join(values.length===2?', ':' : ')+')'}</Formula>
    </MathBlock>
    {cartesian&&<div className="property-row"><span>单位长度</span><Formula>{frame.unit}</Formula>
      <span>{frame.orientation===1?'第二轴正向':'第二轴反向'}</span></div>}
  </div>;
}
