import type {ConstructionDefinition,DisplayVector3 as Vec} from '@projective3d/contracts';
import type {IncrementalEvaluator} from '@projective3d/document';
import {basicReference,toolCandidates} from '@projective3d/basic';
import {along,cross,unit} from './guideGeometry.ts';

type Job={tool:string;ids:string[]};
type Stroke={a:Vec;b:Vec;extent?:'line'};
const sections=toolCandidates('AutoIntersectCurve').filter(t=>
  t.inputs.length===2&&(t.kind==='line'||t.kind==='circle'||t.kind==='curve'));
const byPair=new Map(sections.map(t=>[t.inputs.join('/'),t.id]));
const maxSegments=4096;

export function sectionJob(a:ConstructionDefinition,b:ConstructionDefinition):Job|undefined{
  if(a.id===b.id)return;
  const tool=byPair.get(a.kind+'/'+b.kind);
  if(tool)return {tool,ids:a.kind===b.kind?[a.id,b.id].sort():[a.id,b.id]};
  const reverse=byPair.get(b.kind+'/'+a.kind);
  if(reverse)return {tool:reverse,ids:[b.id,a.id]};
}

// The worker returns only display strokes. Committing the selected job
// reconstructs the ordinary definition from its two original carriers.
export function sampleSection(revision:number,{tool,ids}:Job,engine:IncrementalEvaluator):Stroke[]|undefined{
  const spec=sections.find(t=>t.id===tool);
  if(!spec)return;
  const result=engine.previewSection(revision,{tool:basicReference(tool),inputs:ids,kind:spec.kind,id:'',name:'',parameters:{}});
  if(!result)return;
  const {display,circle,sampledMap,residualLine}=result;
  const strokes:Stroke[]=[];
  function add(a:Vec,b:Vec,extent?:'line'){
    if(a.every(Number.isFinite)&&b.every(Number.isFinite)&&a.some((x,i)=>x!==b[i]))
      strokes.push(extent?{a,b,extent}:{a,b});
  }
  if(spec.kind==='line'&&display.length===2)add(display[0],display[1],'line');
  else if(circle){
    const {center,normal,radius}=circle,n=unit(normal);
    if(!n||!(radius>0&&Number.isFinite(radius)))return;
    const u=unit(cross(Math.abs(n[2])>.9?[1,0,0]:[0,0,1],n));
    if(!u)return;
    const v=cross(n,u),count=384;
    const first=along(center,u,radius);
    let previous=first;
    for(let i=1;i<=count;i++){
      const t=i*2*Math.PI/count;
      const next=i===count?first:along(center,u,radius*Math.cos(t),v,radius*Math.sin(t));
      add(previous,next);
      previous=next;
    }
  }else if(residualLine)add(...residualLine);
  else if(sampledMap){
    const {indices,vertices}=sampledMap;
    // Preserve explicit pairs, including branch breaks and holes. Never
    // decimate by connecting unrelated vertices to fit a transfer budget.
    if(indices.length>2*maxSegments)return;
    const point=(i:number):Vec=>[vertices[3*i],vertices[3*i+1],vertices[3*i+2]];
    for(let i=0;i+1<indices.length;i+=2)add(point(indices[i]),point(indices[i+1]));
  }
  if(strokes.length)return strokes;
}
