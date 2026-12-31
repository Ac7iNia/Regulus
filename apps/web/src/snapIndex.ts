import {insideClips,type ConstructionDefinition as Def,type DisplayClipping,type DisplayVector3 as Vec} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {acceptsValue,equationQuadric} from '@projective3d/library';
import type {SnapProbe,ConstructionGuide} from '@projective3d/render';
import type {SnapJob,SnapReply,SnapResult,SnapTask} from './snapEvaluation.ts';
import {preciseSnap} from './preciseSnap.ts';
import {sectionJob} from './snapSection.ts';
import {along,sub,cross,dot} from './guideGeometry.ts';

type Model=Pick<SessionState,'definitions'|'results'|'snapshot'>&{pending?:boolean};
type Source=Def&{clip?:DisplayClipping['clip']};
type Mark=ConstructionGuide['kind'];
export type Target={tool:string;inputs:Def[];position:Vec;branch?:string;kind:Mark;end?:Vec;reference?:Vec;strokes?:SnapResult['strokes'];
  directrix?:{a:Vec;b:Vec};caption?:string};
export const captions:Partial<Record<Mark,string>>={focus:'焦点',vertex:'轴顶点',directrix:'准线',cayley:'Cayley 第八点',
  foot:'垂足',intersection:'交点',center:'中心',midpoint:'中点'};
const mark=(tool:string):Mark=>tool==='CayleyPoint'?'cayley':tool==='ConicDirectrix'?'directrix':
  tool.endsWith('Focus')?'focus':tool.endsWith('Vertex')?'vertex':tool.endsWith('Center')?'center':
  tool.endsWith('Foot')?'foot':tool==='Midpoint'||tool==='PointOnLine'?'midpoint':'intersection';
const isLine=(d:Def)=>d.kind==='line'||d.kind==='segment';
const keyOf=(job:SnapJob)=>JSON.stringify([job.tool,job.ids,job.tool.startsWith('Root_')?undefined:job.branch]);
const noMask=new Set<string>();
const pairTools:Record<string,string>={
  'line-line':'IntersectLines','line-plane':'IntersectLinePlane','line-circle':'IntersectLineCircle',
  'line-sphere':'IntersectLineSphere','line-quadric':'IntersectLineQuadric','line-surface':'IntersectLineSurface',
  'line-curve':'IntersectLineConic','circle-plane':'IntersectCirclePlane','circle-sphere':'IntersectCircleSphere',
  'circle-circle':'IntersectCircles','curve-plane':'IntersectConicPlane'
};
const category=(a:Def)=>isLine(a)?'line':a.kind;
const paired=(a:Def,b:Def)=>isLine(a)&&equationQuadric(b)?'IntersectLineSurface':pairTools[category(a)+'-'+category(b)];
const rootPairs=new Set(['line_surface','curve_line','curve_curve','curve_circle','curve_plane','curve_sphere',
  'curve_quadric','curve_surface','circle_quadric','circle_surface']);

// Built once per visible snapshot. The set of shapes already accounts for
// isolated objects, local hiding, sheet membership and transparent surfaces.
export function snapSources(state:Model,{shapes,passThrough}:Pick<SnapProbe,'shapes'|'passThrough'>){
  const byId=new Map(state.definitions.map(d=>[d.id,d]));
  const visible=new Map<string,Source>();
  const sections=new Map<string,Target[]>();
  const points:Source[]=[],objects:Source[]=[],lines:Source[]=[],planes:Source[]=[];
  const general=new Set<string>(),parametric=new Set<string>();
  const jobs:SnapJob[]=[];
  const source=(id:string,clip?:DisplayClipping['clip'])=>{
    if(visible.has(id)||passThrough.has(id))return;
    const d=byId.get(id),r=state.results.get(id);
    if(state.pending||!d||r?.status!=='valid'||r.value.symbolic||r.value.symbolicComplex)return;
    const v=r.value;
    // ConicLine can also reconstruct an attached tangent's preview from
    // the evaluator. Keep it out of the general point and intersection jobs.
    if(d.kind==='curve'&&!v.absolute&&r.conicLines?.length&&acceptsValue({acceptsPreview:true},v)){
      const part=(d.appearance?.previewPart??0)-1;
      const components=r.sampledMap?.parts?.[part]?r.conicLines.slice(part,part+1):r.conicLines;
      sections.set(id,components.map(({index,basis:[position,end]})=>({
        tool:'ConicLine',kind:'generator',inputs:[d],position,end,branch:String(index),
        caption:(v.approximate?'≈ ':'')+'母线 '+index
      })));
    }
    if(!acceptsValue({acceptsNumeric:true},v))return;
    if(d.kind==='curve'){
      if(v.absolute)return;
      if(!v.conic&&!([1,2].every(n=>v.equations?.some(e=>e.degree===n)))){
        if(!v.cubic&&!v.parameterMap&&!v.equations?.length)return;
        general.add(id);
      }
    }
    if(d.kind==='surface'){
      if(v.parameterMap)parametric.add(id);
      if(v.equations?.length!==1&&!v.parameterMap)return;
      if(v.equations?.[0]?.degree!==2)general.add(id);
    }
    if(!['point','line','segment','plane','sphere','circle','curve','quadric','surface'].includes(d.kind))return;
    const item=clip?{...d,clip}:d;
    visible.set(id,item);
    if(d.kind==='point'){points.push(item);return;}
    objects.push(item);
    if(isLine(d))lines.push(item);
    if(d.kind==='plane')planes.push(item);
    const prefix=d.kind==='quadric'?'Quadric':d.kind==='surface'?'Surface':d.kind==='curve'?'Conic':'';
    if(!prefix||general.has(id))return;
    // Only enqueue supported constructions. The worker recomputes and
    // certifies each landmark before it can become a snap target.
    let parabola=false;
    if(v.approximate){
      if(prefix==='Quadric'){
        if(v.previewQuadric?.length===10&&v.previewQuadric.every(Number.isFinite))
          jobs.push({tool:'QuadricCenter',ids:[id]});
        return;
      }
      const chart=v.previewConic;
      if(prefix!=='Conic'||v.conic?.rank!==3||!chart||!chart.a||!(chart.scale>0)||
        ![chart.a,chart.c,chart.e,chart.f,chart.scale,...chart.origin,...chart.x,...chart.y].every(Number.isFinite))return;
      parabola=chart.c===0;
    }
    if(!parabola)jobs.push({tool:prefix+'Center',ids:[id]});
    for(const branch of parabola?['1']:['1','2']){
      jobs.push({tool:prefix+'Focus',ids:[id],branch},{tool:prefix+'Vertex',ids:[id],branch});
      if(prefix==='Conic')jobs.push({tool:'ConicDirectrix',ids:[id],branch});
    }
  };
  for(const p of shapes.points)source(p.ownerId??p.id);
  for(const l of shapes.segments)if(!l.guide)source(l.id,l.clip);
  for(const list of [shapes.faces,shapes.circles,shapes.spheres,shapes.surfaces,shapes.maps])
    for(const v of list??[])source('ownerId' in v?v.ownerId??v.id:v.id,v.clip);
  return {byId,visible,points,objects,lines,planes,jobs,general,sections,parametric};
}
type Sources=ReturnType<typeof snapSources>;
// Only rank picked strokes. Component identities come from the evaluator.
function sectionLine(s:Sources,ids:readonly string[],distance:SnapProbe['distance'],accept:(d:Def)=>boolean){
  let target:Target|undefined,first=Infinity,second=Infinity;
  for(const id of new Set(ids)){
    const lines=s.sections.get(id);
    if(!lines?.length||!accept(lines[0].inputs[0]))continue;
    for(const line of lines){
      const d=distance(line.position,line.end);
      if(d<first){
        second=first;first=d;target=line;
      }else if(d<second)second=d;
    }
  }
  // At a crossing or in an edge-on view the user cannot distinguish
  // equally close components. Never guess the other line over a duplicate.
  if(!target||first>6||second-first<.5)return;
  const {tool,inputs,branch}=target;
  if(!s.lines.some(l=>l.tool.name===tool&&l.inputs[0]===inputs[0].id&&l.parameters.scalars?.[0]===branch))return target;
}
export function intersectionMode(tool?:string|null){
  return tool==='AutoIntersect'?'all':tool==='AutoIntersectCurve'?'section':tool==='AutoIntersectPoint'?'point':undefined;
}
type Context={previous?:{point:Def;position:Vec};selection:readonly string[];restrictPoints?:boolean;standalone:boolean;lineTool:boolean;
  intersect?:ReturnType<typeof intersectionMode>;
  suggest?:(dots:Vec[],lines:ConstructionGuide['strokes'])=>void};
function candidates(s:Sources,hover:readonly string[],ctx:Context){
  const {points,visible,objects,lines,planes}=s;
  const chosen=ctx.selection.map(id=>visible.get(id)).filter((p):p is Source=>p?.kind==='point');
  const explicit=ctx.previous?.point??(chosen.length===1?chosen[0]:undefined);
  const jobs:SnapJob[]=[],roots:SnapJob[]=[];
  // A manual set is all-or-nothing. Never substitute a different visible
  // point if one of the selected seven is hidden, symbolic or approximate.
  const seven=ctx.restrictPoints?(ctx.selection.length===7?chosen:[]):chosen.length===7?chosen:points;
  if(!ctx.intersect&&seven.length===7)jobs.push({tool:'CayleyPoint',ids:seven.map(p=>p.id)});
  // In a large drawing, expand just the neighbourhood under the pointer.
  // Keep all foreground/background combinations for the common small case.
  const nearby=hover.flatMap(id=>visible.get(id)??[]);
  const small=objects.length<=14;
  const first=ctx.intersect&&ctx.selection[0];
  const starts=first?objects.filter(d=>d.id===first):small?objects:nearby;
  const ends=objects.length<=80?objects:nearby;
  for(const a of starts){
    for(const b of ends){
      if(a.id===b.id||!first&&small&&a.id>b.id)continue;
      if(ctx.intersect&&ctx.intersect!=='point'){
        const section=sectionJob(a,b);
        if(section){
          // Only prewarm cheap analytic pairs. Costly surface intersections
          // require both objects under the pointer or an explicit first pick.
          const analytic=[a,b].every(o=>o.kind==='sphere'||o.kind==='plane');
          if(analytic&&objects.length<=6||[a,b].every(o=>o.id===first||hover.includes(o.id)))
            jobs.push({...section,section:true});
          continue;
        }
      }
      if(ctx.intersect==='section')continue;
      if([a,b].some(o=>o.kind==='surface'&&s.parametric.has(o.id)))continue;
      const tool=s.general.has(a.id)||s.general.has(b.id)?undefined:paired(a,b)??paired(b,a);
      if(!tool){
        // General elimination is much costlier than intersecting quadrics.
        // Only try pairs near the pointer in crowded diagrams.
        if(objects.length>5&&!hover.includes(a.id)&&!hover.includes(b.id))continue;
        const ab=category(a)+'_'+category(b),ba=category(b)+'_'+category(a);
        if(rootPairs.has(ab))roots.push({tool:'Root_'+ab,ids:ab===ba?[a.id,b.id].sort():[a.id,b.id]});
        else if(rootPairs.has(ba))roots.push({tool:'Root_'+ba,ids:[b.id,a.id]});
        continue;
      }
      const ids=paired(a,b)?[a.id,b.id]:[b.id,a.id];
      if(category(a)===category(b))ids.sort();
      // One exact worker evaluation yields both ordered feet and the line.
      if(!ctx.intersect&&tool==='IntersectLines'&&a.kind==='line'&&b.kind==='line'&&
        [a,b].every(l=>l.tool.name!=='Ray'&&(!l.parameters.extent||l.parameters.extent==='line')))
        jobs.push({tool:'CommonPerpendicular',ids});
      if(tool==='IntersectLines'||tool==='IntersectLinePlane')jobs.push({tool,ids});
      else for(const branch of ['1','2'])jobs.push({tool,ids,branch});
    }
  }
  if(ctx.intersect)return {jobs:[...jobs,...roots],explicit:undefined};
  const faces=planes.length<=5?planes:nearby.filter(d=>d.kind==='plane');
  for(let i=0;i<faces.length;i++)for(let j=0;j<i;j++)for(let k=0;k<j;k++)
    jobs.push({tool:'ThreePlanePoint',ids:[faces[k].id,faces[j].id,faces[i].id]});
  const refs=explicit?[explicit]:ctx.standalone?points:[];
  const targets=refs.length*(lines.length+planes.length)<=48?[...lines,...planes]:nearby;
  for(const p of refs)if(visible.has(p.id))for(const d of targets){
    if((!isLine(d)&&d.kind!=='plane')||d.inputs.includes(p.id))continue;
    jobs.push({tool:isLine(d)?'Foot':'PlaneFoot',ids:[p.id,d.id]});
  }
  return {jobs:ctx.restrictPoints?[...jobs,...s.jobs,...roots]:[...s.jobs,...jobs,...roots],explicit};
}

export class SnapIndex{
  send?:(task:SnapTask)=>void;
  private revision=-1;
  private serial=0;
  private inflight?:number;
  private sources=new WeakMap<SnapProbe['shapes'],{pass:SnapProbe['passThrough'];items:Sources;
    plan?:{key:string;explicit?:Def;groups:SnapResult[][]}}>();
  private known=new Map<string,SnapResult[]>();
  private queue=new Map<string,SnapJob>();
  clear(){
    this.revision=-1;this.inflight=undefined;
    this.known.clear();this.queue.clear();this.sources=new WeakMap();
  }
  private pump(){
    if(this.inflight!==undefined||!this.queue.size||!this.send)return;
    const jobs:SnapJob[]=[];
    for(const [key,job] of this.queue){
      jobs.push(job);this.queue.delete(key);
      if(jobs.length>=10||job.tool.startsWith('Root_')||job.section)break;
    }
    this.inflight=++this.serial;
    this.send({snapBatch:this.inflight,revision:this.revision,jobs});
  }
  receive(reply:SnapReply){
    if(this.revision!==reply.revision||this.inflight!==reply.snapBatch)return false;
    this.inflight=undefined;
    for(const hit of reply.hits)this.known.get(keyOf(hit))?.push(hit);
    this.pump();
    return !!reply.hits.length;
  }
  private query(state:Model,probe:Pick<SnapProbe,'shapes'|'passThrough'>,hover:readonly string[],ctx:Context){
    const rev=state.snapshot.revision;
    if(state.pending||this.revision!==rev){
      this.clear();this.revision=rev;
    }
    let cached=this.sources.get(probe.shapes);
    if(!cached||cached.pass!==probe.passThrough){
      cached={pass:probe.passThrough,items:snapSources(state,probe)};
      this.sources.set(probe.shapes,cached);
    }
    const s=cached.items;
    // Each group is filled by the worker only once. Repeated moves over
    // the same shapes reuse the pair list, including empty intersections.
    const key=JSON.stringify([ctx.previous?.point.id,ctx.selection,ctx.restrictPoints,ctx.standalone,ctx.intersect,hover]);
    if(cached.plan?.key!==key){
      const {jobs,explicit}=candidates(s,hover,ctx),groups=new Set<SnapResult[]>();
      for(const job of jobs){
        const k=keyOf(job);
        let group=this.known.get(k);
        if(!group){
          group=[];this.known.set(k,group);
          this.queue.set(k,job);
        }
        groups.add(group);
      }
      cached.plan={key,explicit,groups:[...groups]};
    }
    this.pump();
    return {s,hits:cached.plan.groups.flat(),explicit:cached.plan.explicit};
  }
  warm(state:Model,selection:readonly string[],standalone:boolean,restrictPoints=selection.length>1,intersect?:Context['intersect']){
    this.query(state,{shapes:state.snapshot,passThrough:noMask},[],{selection,restrictPoints,standalone,lineTool:false,intersect});
  }
  cayley(revision:number,ids:readonly string[]){
    if(revision!==this.revision||ids.length!==7)return;
    return this.known.get(keyOf({tool:'CayleyPoint',ids:[...ids]}))?.[0]?.position;
  }
  closest(state:Model,probe:SnapProbe,ids:readonly string[],ctx:Context,accept:(d:Def)=>boolean){
    const {distance}=probe;
    const {s,hits,explicit}=this.query(state,probe,ids,ctx);
    if(ctx.lineTool&&ids.length&&s.sections.size){
      const line=sectionLine(s,ids,distance,accept);
      if(line)return line;
    }
    let best:Target|undefined,score=Infinity;
    const near=(p:Vec)=>distance(p)<=9;
    const offer=(t:Target)=>{
      const d=distance(t.position,t.end);
      if(!(d<=(t.end||t.strokes?6:9)))return;
      if(ctx.intersect&&(t.kind!=='intersection'||ctx.selection.length&&
        !t.inputs.some(p=>p.id===ctx.selection[0])))return;
      if(t.kind==='foot'&&t.reference&&near(t.reference))return;
      if(!t.inputs.every(p=>p.kind==='point'||accept(p)))return;
      if((t.kind==='intersection'||t.kind==='foot')&&t.inputs.some(p=>!insideClips(t.position,s.visible.get(p.id)?.clip,1e-5)))return;
      // A deliberate perpendicular takes precedence over an incidental
      // foot. An existing point is handled before this method by both views.
      const priority=t.kind==='cayley'&&ctx.restrictPoints?-1:t.kind==='foot'?(explicit?-1:2):t.kind==='intersection'?-.5:0;
      const rank=d+(t.end?4:t.strokes?2:priority);
      if(rank<score){best=t;score=rank;}
    };
    const dots:Vec[]=[],helpers:ConstructionGuide['strokes']=[];
    const singleConic=ctx.lineTool&&s.objects.filter(d=>d.kind==='curve'&&!s.general.has(d.id)).length===1;
    for(const hit of hits){
      const {position,end,branch,tool}=hit,kind=mark(tool);
      if(hit.strokes){
        if(!ctx.intersect||!probe.ray)continue;
        const inputs=hit.ids.map(id=>s.visible.get(id)!);
        const {origin,direction}=probe.ray;
        let nearest:Vec|undefined,bestDistance=6;
        for(const {a,b,extent} of hit.strokes){
          // Use the ray only for pointer ranking. No sampled coordinates
          // enter the definition, including for a perspective camera.
          const u=sub(b,a),v=cross(u,direction),norm=dot(v,v);
          if(!norm)continue;
          const k=dot(cross(sub(origin,a),direction),v)/norm;
          const p=along(a,u,extent==='line'?k:Math.min(1,Math.max(0,k)));
          const dist=distance(p);
          if(dist<=bestDistance&&inputs.every(o=>insideClips(p,o.clip,1e-5))){
            nearest=p;bestDistance=dist;
          }
        }
        if(nearest)offer({tool,inputs,position:nearest,kind:'intersection',strokes:hit.strokes,
          caption:tool==='IntersectSpherePlane'||tool==='IntersectSpheres'?'交圆':'交线'});
        continue;
      }
      if(tool==='CommonPerpendicular'&&end){
        const inputs=hit.ids.map(id=>s.byId.get(id)!);
        if(!insideClips(position,s.visible.get(hit.ids[0])?.clip,1e-5)||
           !insideClips(end,s.visible.get(hit.ids[1])?.clip,1e-5))continue;
        // When both feet cover the cursor the projection cannot distinguish
        // them. In particular a near crossing is never an intersection snap.
        if(near(position)&&near(end))continue;
        if(ctx.lineTool)offer({tool,inputs,position,end,kind:'object'});
        else for(const [i,p] of [position,end].entries())
          offer({tool:'CommonPerpendicularFoot',inputs,position:p,kind:'foot',branch:String(i+1)});
        continue;
      }
      if(end&&!ctx.lineTool)continue;
      const inputs=hit.ids.map(id=>s.byId.get(id)!);
      if(end&&s.lines.some(l=>l.tool.name===tool&&l.inputs[0]===inputs[0].id&&l.parameters.scalars?.[0]===branch||
        inputs[0].tool.name==='Parabola'&&inputs[0].inputs[0]===l.id))continue;
      if(distance(position,end)>(end?6:9)){
        const chosen=ctx.selection.length===1&&ctx.selection[0]===hit.ids[0];
        if(end&&(chosen||singleConic||ids.includes(hit.ids[0])))helpers.push({a:position,b:end,extent:'line'});
        if(ctx.standalone&&(kind==='cayley'&&!ctx.restrictPoints||chosen&&['focus','center','vertex'].includes(kind))&&
          (probe.visible?.(position)??true))dots.push(position);
        continue;
      }
      const source=kind==='foot'?state.results.get(inputs[0].id):undefined;
      const reference=source?.status==='valid'?source.display?.[0]:undefined;
      const partner=kind==='focus'?hits.find(h=>h.end&&h.ids[0]===hit.ids[0]&&h.branch===branch):undefined;
      offer({position,end,inputs,branch,tool,kind,reference,directrix:partner?.end?{a:partner.position,b:partner.end}:undefined});
    }
    // Cheap synchronous candidates also work for an uncommitted first
    // point of a segment and during the initial worker round trip.
    const fallback=(keys:string[])=>{
      const hit=preciseSnap(state,keys,near,ctx.previous,s.byId);
      if(hit)offer({...hit,kind:mark(hit.tool),reference:hit.tool==='Foot'?ctx.previous?.position:undefined});
    };
    if(!ctx.intersect)for(const item of s.objects){
      if(item.kind==='circle'||item.kind==='sphere'||isLine(item)&&(item.kind==='segment'||ctx.previous||ids.includes(item.id)))fallback([item.id]);
    }
    const lines=ids.filter(id=>{const d=s.visible.get(id);return d&&isLine(d);});
    if(ctx.intersect!=='section'&&lines.length===2)fallback(lines);
    if(!best&&(dots.length||helpers.length))ctx.suggest?.(dots,helpers);
    return best;
  }
}
