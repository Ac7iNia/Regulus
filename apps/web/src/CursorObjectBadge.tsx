import {memo,useLayoutEffect,useRef,useState} from 'react';
import {objectColors} from '@projective3d/basic';
import {inheritedStyleFor,type SessionState} from '@projective3d/document';
import {graphiteInk,type ViewportInteraction} from '@projective3d/render';
import {objectGlyphType as objectType} from './objectTypes';
import {ObjectGlyph} from './ObjectGlyph';

export type HoverTargets=Map<string,NonNullable<ViewportInteraction['onHoverTarget']>>;
const Glyph=memo(ObjectGlyph);

export function CursorObjectBadge({pane,targets,state,dark,byId}:{
  pane:string;targets:HoverTargets;state:SessionState;dark:boolean;
  byId:ReadonlyMap<string,SessionState['definitions'][number]>
}){
  const node=useRef<HTMLSpanElement>(null);
  const [id,show]=useState<string>();
  useLayoutEffect(()=>{
    let last:string|undefined;
    targets.set(pane,hit=>{
      // The viewport content is a size container. Keep the entire glyph
      // inside it without reading layout on every pointer movement.
      if(hit&&node.current)node.current.style.transform=
        `translate3d(min(${hit.x+14}px, 100cqw - 15px),min(${hit.y+6}px, 100cqh - var(--view-head) - 15px),0)`;
      if(last!==hit?.id){last=hit?.id;show(last);}
    });
    return()=>{targets.delete(pane);};
  },[targets,pane]);
  const def=id?byId.get(id):undefined;
  const color=def&&(def.appearance?.color??inheritedStyleFor(state.defaultStyles,def,byId)?.color??objectColors[def.kind]);
  return <span aria-hidden="true" ref={node} className="cursor-object-badge"
    style={{position:'absolute',pointerEvents:'none',left:0,top:'var(--view-head)',zIndex:8,lineHeight:0}}>
    {def&&color&&<Glyph kind={objectType(def,state.results.get(def.id))} color={dark?graphiteInk(color):color}/>}
  </span>;
}
