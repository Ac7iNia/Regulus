import {Icon} from './Icon';

export function EmptyScene({onPoint,canPoint,disabled}:{onPoint:()=>void;canPoint:boolean;disabled:boolean}){
  return <div className="empty-scene">
    {canPoint&&<button className="new-point" onClick={onPoint} disabled={disabled}><Icon name="plus" size={17}/>新建点</button>}
  </div>;
}
