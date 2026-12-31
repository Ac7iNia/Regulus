import {useState} from 'react';
import type {ConstructionDefinition} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {MapObjectPicker} from './MapObjectPicker';
import {ToolSelect} from './ToolSelect';
import {ToolWindow} from './ToolWindow';
import {originals,planeProjectionDefinitions,projectionModes,projectionRecipe,type ProjectionFields,type ProjectionMode} from './planeProjectionInputs';
import './planeProjection.css';

type Props={
  id:string;state:SessionState;selected:string|null;names:ReadonlyMap<string,string>;
  anchor:HTMLButtonElement;close():void;
  create(definitions:readonly ConstructionDefinition[]):void;
};
const label='投影与射影对应';
const methods=Object.entries(projectionModes).map(([value,label])=>({value,label}));

export function PlaneProjectionTools({id,state,selected,names,create,anchor,close}:Props){
  const [mode,setMode]=useState<ProjectionMode>('orthogonal');
  const [fields,setFields]=useState<ProjectionFields>(()=>{
    const current=state.definitions.find(d=>d.id===selected&&!d.internal);
    return {target:id,object:current&&originals.includes(current.kind)?current.id:'',
      map:current?.kind==='projectiveMap'?current.id:''};
  });
  const [error,setError]=useState('');
  const slots=projectionRecipe(mode).slots.map(({key,label,kinds})=>{
    const choices=state.definitions.filter(d=>!d.internal&&kinds.includes(d.kind));
    return {key,label,choices,value:choices.find(d=>d.id===fields[key])?.id??''};
  });
  const pairs=mode==='points'||mode==='lines';
  function dismiss(){
    close();
    anchor.focus({preventScroll:true});
  }
  function changeMode(next:ProjectionMode){
    if(next===mode)return;
    if(next==='preimage'&&!fields.source&&fields.target===id)setFields({...fields,source:id,target:''});
    if(mode==='preimage'&&!fields.target&&fields.source===id)setFields({...fields,target:id,source:''});
    setMode(next);setError('');
  }
  function submit(){
    try{
      create(planeProjectionDefinitions(mode,fields,state.definitions,state.frameId));
      dismiss();
    }catch(reason){setError(reason instanceof Error?reason.message:'无法创建投影');}
  }
  function field({key,label,choices,value}:typeof slots[number]){
    return <div key={key} className="map-field">{label}
      <MapObjectPicker label={label} names={names} choices={choices} value={value}
        change={value=>{setFields({...fields,[key]:value});setError('');}}/>
    </div>;
  }
  return <ToolWindow title={label} kind="projective" tool="MapCreate" className="plane-projection" close={dismiss}>
    <div className="map-body">
      <div className="map-field">作法<ToolSelect label="投影与对应作法" value={mode} options={methods}
        change={value=>changeMode(value as ProjectionMode)}/></div>
      {pairs?<div className="plane-pair-fields">
        {slots.slice(0,2).map(field)}
        {slots.slice(2,6).map((slot,i)=>[field(slot),field(slots[i+6])])}
      </div>:slots.map(field)}
      {error&&<div role="alert">{error}</div>}
    </div>
    <footer>
      <button type="button" className="subtle" onClick={dismiss}>取消</button>
      <button type="submit" className="accent" disabled={state.pending||!slots.every(s=>s.value)} onClick={submit}>创建</button>
    </footer>
  </ToolWindow>;
}
