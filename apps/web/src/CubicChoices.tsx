import type {ReactNode} from 'react';
import type {TwistedCubicValue} from '@projective3d/contracts';
import {cubicTypeName,directionLimit,directions} from '@projective3d/basic/twisted-cubic';
import {Icon} from './Icon';
import {ToolHeader} from './ToolWindow';

export function CubicChoices({cubic,tool,onChoose,onCancel,headerAction}:{
  headerAction?:ReactNode;
  cubic:TwistedCubicValue; tool:'CubicIdealPoint'|'Asymptote';
  onChoose:(indices:number[])=>void; onCancel:()=>void;
}){
  const lines=tool==='Asymptote';
  const limit=directionLimit(cubic);
  const choices=limit?[]:directions(cubic).map((d,i)=>({...d,index:i+1})).filter(d=>!lines||d.multiplicity===1);
  return <div className="tool-window tool-parameters cubic-choices">
    <ToolHeader tool={lines?'Asymptote':'IdealPoint'} kind={lines?'twistedCubic':'projective'} title={lines?'渐近线':'无穷远点'}
      close={onCancel} closeLabel="取消作图">{headerAction}</ToolHeader>
    <div className="tool-window-body">
      <div className="cubic-type">{cubicTypeName(cubic)}</div>
      {!choices.length&&cubic.affineType&&<div>{limit??'重无穷远点处没有仿射渐近线'}</div>}
      {choices.map(({index,real,multiplicity})=><button className="menu-item" key={index} onClick={()=>onChoose([index])}>
        <Icon name="right"/>第 {index} {lines?'条':'个'}{real?'实':'非实'}{lines?'渐近线':'无穷远点'}{multiplicity>1?' (重数为 '+multiplicity+')':''}
      </button>)}
    </div>
    {choices.length>1&&<footer><button className="accent" onClick={()=>onChoose(choices.map(d=>d.index))}>全部创建</button></footer>}
  </div>;
}
