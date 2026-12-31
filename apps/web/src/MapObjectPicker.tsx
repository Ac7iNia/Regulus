import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import {kindNames} from '@projective3d/basic';
import {ToolSelect,type ToolOption} from './ToolSelect';

type Props={
  label:string;value:string;choices:readonly Definition[];names:ReadonlyMap<string,string>;
  fallback?:'clear'|'manual';change:(id:string)=>void;
};

export function MapObjectPicker({label,value,choices,names,fallback,change}:Props){
  const disabled=!choices.length&&!value;
  const empty=fallback==='manual'?'手动输入':disabled?'无可选对象':'请选择';
  const options:ToolOption[]=choices.map(d=>({value:d.id,label:names.get(d.id)??d.name,formula:true,keywords:d.name+' '+kindNames[d.kind]}));
  if(fallback)options.unshift({value:'',label:value&&fallback==='clear'?'清空':empty});
  return <ToolSelect label={label} value={value} options={options} placeholder={empty} disabled={disabled}
    change={change} pick={id=>choices.some(d=>d.id===id)?()=>change(id):undefined} pickFilled={!!value||fallback==='manual'}/>;
}
