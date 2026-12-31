import {useState} from 'react';
import {nativePartKey,partKey,sharedTopology,type ConstructionDefinition as Def} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {pentahedronCells,sameRing} from '@projective3d/basic';

type FaceTool='FaceTriangle'|'FacePolygon'|'PentahedronRegion';
interface Props {
  d:Def;
  state:SessionState;
  disabled:boolean;
  select(id:string):void;
  create(tool:FaceTool,owner:Def,scalars:string[],indices?:number[]):void;
}

export function FaceRegionActions({d,state,disabled,select,create}:Props){
  const [selected,setSelected]=useState(1),[cell,setCell]=useState(0);
  const faceKey=d.kind==='plane'?partKey(d):undefined;
  const defs=state.definitions;
  const owner=faceKey?defs.find(p=>p.id===d.inputs[0]):d;
  if(!owner||owner.internal||!['tetrahedron','pentahedron'].includes(owner.kind))return null;
  if(!faceKey&&owner.kind==='tetrahedron')return null;
  const r=state.results.get(owner.id);
  if(r?.status!=='valid'||r.value.approximate)return null;
  const complete=owner.kind==='pentahedron',data=r.value.pentahedron;
  const face=faceKey?Number(faceKey.slice(1)):selected;
  const cells=data?pentahedronCells(data,face):[];
  const current=cell<cells.length?cell:0;
  const index=sharedTopology(defs);
  const names=new Map(defs.filter(p=>p.inputs[0]===owner.id).map(p=>[nativePartKey(p),p.name]));
  const member=(key:string)=>names.get(key)??index.part(owner,key)?.name??owner.name+'.'+key;
  function useFace(tool:FaceTool){
    if(!owner)return;
    const ring=complete?cells[current]:undefined;
    if(complete&&!ring)return;
    const found=!complete&&index.part(owner,'f'+face+(tool==='FaceTriangle'?'.triangle':'.polygon'))||
      defs.find(p=>p.tool.name===tool&&p.inputs[0]===owner.id&&p.parameters.scalars?.[0]===String(face)&&
        (!ring||(p.parameters.indices?sameRing(ring,p.parameters.indices):p.parameters.scalars[1]===String(current+1))));
    if(found)select(found.id);
    else create(tool,owner,complete?[String(face),String(current+1)]:[String(face)],ring);
  }
  return <div className="face-regions">
    {!faceKey&&<label className="field-label">选取面<select aria-label="选取面" value={face}
      onChange={e=>{setSelected(Number(e.target.value));setCell(0);}}>
      {Array.from({length:complete?5:4},(_,i)=><option key={i} value={i+1}>{member('f'+(i+1))}</option>)}
    </select></label>}
    {complete&&<label className="field-label">有界区域<select aria-label="有界区域" value={current}
      disabled={!cells.length} onChange={e=>setCell(Number(e.target.value))}>
      {!cells.length&&<option value={0}>无有界区域</option>}
      {cells.map((ring,i)=><option key={i} value={i}>{ring.map(k=>member('v'+(k+1))).join(' - ')}</option>)}
    </select></label>}
    <div>
      {!complete&&<button type="button" disabled={disabled}
        onClick={()=>useFace('FaceTriangle')}>作为三角形</button>}
      <button type="button" disabled={disabled||complete&&!cells.length}
        onClick={()=>useFace(complete?'PentahedronRegion':'FacePolygon')}>作为多边形</button>
    </div>
  </div>;
}
