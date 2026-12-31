import {Fragment} from 'react';
import {Formula} from './Formula';

// A progress counter such as 1/2 is ordinary UI text. Only names taken
// from this construction are mathematical symbols.
export function ConstructionHint({text,inputs}:{text:string;inputs:readonly {name:string}[]}){
  if(!inputs.length)return <>{text}</>;
  const names=inputs.map(o=>o.name).join(', ');
  for(const prefix of ['已选择起点 ','已选择 ']){
    const index=text.indexOf(prefix+names+', ');
    if(index<0)continue;
    const start=index+prefix.length;
    return <>{text.slice(0,start)}{inputs.map(({name},i)=>
      <Fragment key={i}>{i>0?', ':''}<Formula>{name}</Formula></Fragment>)}
      {text.slice(start+names.length)}</>;
  }
  return <>{text}</>;
}
