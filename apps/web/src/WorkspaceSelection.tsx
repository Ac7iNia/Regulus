import {createContext,useMemo,type ReactNode} from 'react';
import type {ConstructionDefinition,DisplayVector3} from '@projective3d/contracts';
import {inheritedStyleFor,type SessionState} from '@projective3d/document';
import {findMembers,styleFamily,type ApplySelectionStyle} from './memberStyles';
import {SelectionStyleControls} from './PartStyles';
import {SelectionActions,labelVisible} from './SelectionToolbar';
import {hasDrawing} from './selectionIds';

export const CardSelection=createContext<{ids:readonly string[];extend(id:string):void;multiple:boolean;references?:boolean}|null>(null);

export function WorkspaceSelection({includesTexts,state,ids,byId,chart,frameCenter,apply,locked,lock,show,onDelete,disabled=false,children}:{
  state:Pick<SessionState,'defaultStyles'>;ids:readonly string[];byId:ReadonlyMap<string,ConstructionDefinition>;
  includesTexts?:boolean;chart?:boolean;frameCenter?:DisplayVector3;apply:ApplySelectionStyle;
  locked:boolean;lock?():void;show?():void;onDelete?():void;disabled?:boolean;children?:ReactNode;
}){
  const members=useMemo(()=>findMembers(ids,byId).filter(d=>styleFamily(d.kind)),[ids,byId]);
  const labels=useMemo(()=>{
    const targets=members.filter(d=>hasDrawing(d.kind));
    if(!targets.length)return;
    const visible=targets.filter(d=>labelVisible(d,chart&&(d.kind==='line'||d.kind==='segment')
      ?{labelVisible:true}:inheritedStyleFor(state.defaultStyles,d,byId))).length;
    return {ids:targets.map(d=>d.id),pressed:visible>0&&visible<targets.length?'mixed' as const:visible>0};
  },[members,chart,state.defaultStyles,byId]);
  return <SelectionActions multiple deleteName={includesTexts?'所选对象和页面文本':undefined} locked={locked} onLock={lock} onIsolate={show} onDelete={onDelete} disabled={disabled}
    labels={labels?.pressed} toggleLabels={()=>{if(labels)apply(labels.ids,{labelVisible:!labels.pressed});}}
    styles={members.length?()=><SelectionStyleControls members={members} defaults={state.defaultStyles} byId={byId}
      disabled={disabled} apply={apply} frameCenter={frameCenter}/>:undefined}>
    {children}
  </SelectionActions>;
}
