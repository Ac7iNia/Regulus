import type {ConstructionDefinition} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import type {IdealMarker} from '@projective3d/render';
import {sameLibrary} from '@projective3d/library';
import {PROJECTIVE_IMPORT} from '@projective3d/basic/projective';
import {acceptsInput,type ToolDraft} from './personalSelection.ts';

export function idealMarkerMode(draft:ToolDraft){
  if(draft.tool==='IdealPoint')return 'construct';
  if(draft.tool==='Point')return 'input';
  return acceptsInput(draft,'point')?'input':'select';
}

export function isCarrierPoint(d:ConstructionDefinition){
  return d.tool.name==='IdealPoint'&&sameLibrary(d.tool,PROJECTIVE_IMPORT);
}

// Keep distinct dependencies even for coincident directions on parallel lines.
export function idealMarkers(state:SessionState,names:ReadonlyMap<string,string>,staged:readonly ConstructionDefinition[],
  selected:string|null,mode:'select'|'construct'|'input',picked:readonly string[]):IdealMarker[]{
  const sources=new Map(state.definitions.filter(d=>d.kind==='line'||d.kind==='segment').map(d=>[d.id,d]));
  const points=new Map<string,ConstructionDefinition[]>();
  for(const d of [...state.definitions,...staged]){
    if(!isCarrierPoint(d))continue;
    const id=d.inputs[0],list=points.get(id)??[];
    list.push(d);points.set(id,list);
  }
  const markers:IdealMarker[]=[];
  for(const edge of state.snapshot.segments){
    const source=sources.get(edge.id);
    if(!source)continue;
    const existing=points.get(edge.id);
    if(!existing){
      if(mode==='select'&&selected!==edge.id)continue;
      const name=names.get(edge.id)??source.name;
      markers.push({edge,name,labelVisible:true,title:(mode==='input'?'使用':'创建')+' '+name+' 的无穷远点'});
      continue;
    }
    for(const d of existing){
      if(d.appearance?.visible===false)continue;
      const result=state.results.get(d.id);
      if(!staged.includes(d)&&(result?.status!=='valid'||result.displayReason!=='at-infinity'))continue;
      const name=names.get(d.id)??d.name;
      markers.push({edge,name,pointId:d.id,labelFontSize:d.appearance?.labelFontSize??state.defaultStyles?.point?.labelFontSize,labelVisible:d.appearance?.labelVisible??state.defaultStyles?.point?.labelVisible??true,
        title:'选择无穷远点 '+name+' ('+(names.get(edge.id)??source.name)+')'});
    }
  }
  // Selection wins the available edge space when projections coincide.
  const priority=(m:IdealMarker)=>m.pointId&&(m.pointId===selected||picked.includes(m.pointId))?0:
    m.edge.id===selected?1:m.pointId?2:3;
  return markers.sort((a,b)=>priority(a)-priority(b));
}
