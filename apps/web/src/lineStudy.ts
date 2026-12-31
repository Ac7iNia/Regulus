import type {ExactComplexInput as E,KernelRequest,KernelResponse,LineFamilyData as Family,LineInput} from '@projective3d/contracts';
import {quadraticContains} from '@projective3d/basic/line-geometry';
import {complexLiteral} from '@projective3d/library';
import type {Row} from './lineSpaceMath.ts';

export type AtlasRequest={
  lines:{id:string;points:LineInput}[];
  families:{id:string;family:Family}[];
  base:string;slot:number;probes:string[];selection:string[];test?:string[];
};
export type CardData={id:string;family:Family;chart?:Row[];frame?:Row[];inside:string[];cut?:Family;trace?:Family;partial?:boolean;error?:boolean;
  cutChart?:Row[];traceChart?:Row[];opposites?:string[];finiteMask?:Record<string,number>;chartMask?:Record<string,number>};
export type Study={centers?:Record<string,number>;cards:CardData[];points:Record<string,Row|null>;test?:{q:E;line:boolean;polar:E[];values:string[]};testError?:boolean;
  span?:Family;intersection?:Family;duplicates?:boolean;groups?:string[][];pair?:{b:E;meet:boolean;same:boolean};hits?:string[];warning?:string;spanMembers?:string[]};
type Kernel={evaluate(r:KernelRequest):KernelResponse};
type Report={chart?:Row[];frame?:Row[];lines:{point:Row|null;polar:E[];inside:boolean;finiteMask?:number}[]};

// Keep the previous revision only. Keys include the actual exact endpoints
// and constraints, never a drawing ID or a projected floating-point sample.
type Membership={slot:number;chart?:Row[];frame?:Row[];inside:Set<string>;info?:Map<string,Report['lines'][number]>;masks?:Map<string,number>};
const emptyCache=()=>({keys:new Set<string>(),reports:new Map<string,Membership>(),calls:new Map<string,unknown>()});
type Cache=ReturnType<typeof emptyCache>;
export function createLineAnalyzer(kernel:Kernel){
  let previous=emptyCache();
  return (input:AtlasRequest)=>{
    const next=emptyCache();
    const study=inspect(kernel,input,previous,next);
    previous=next;
    return study;
  };
}
export function analyze(kernel:Kernel,input:AtlasRequest):Study{
  return inspect(kernel,input,emptyCache(),emptyCache());
}
function inspect(kernel:Kernel,input:AtlasRequest,previous:Cache,next:Cache):Study{
  const {families,lines,base,slot,selection,probes}=input;
  const result:Study={cards:[],points:Object.create(null)};
  function run<T>(op:string,coefficients:readonly E[]=[],lines:readonly LineInput[]=[],scalars:readonly E[]=[]){
    // Membership is cached per line below, independently of batch boundaries.
    const key=op==='Atlas'&&lines.length?undefined:JSON.stringify([op,coefficients,lines,scalars]);
    if(key){
      const hit=next.calls.get(key)??previous.calls.get(key);
      if(hit!==undefined){next.calls.set(key,hit);return hit as T;}
    }
    const r=kernel.evaluate({protocolVersion:1,op:'construct',tool:'Klein:'+op,coefficients,lines,scalars});
    if(r.status!=='exact')return;
    if(key)next.calls.set(key,r.value);
    return r.value as T;
  }
  function family(op:string,h:readonly E[],l:LineInput[]=[]){
    return run<{lineFamily:Family}>(op,h,l)?.lineFamily;
  }
  const keys=lines.map(l=>JSON.stringify(l.points));
  const distinct:number[]=[],changed:number[]=[];
  keys.forEach((key,i)=>{
    if(next.keys.has(key))return;
    next.keys.add(key);distinct.push(i);
    if(!previous.keys.has(key))changed.push(i);
  });
  const unchanged=!changed.length&&next.keys.size===previous.keys.size;
  const report=(f?:Family)=>{
    const h=f?.constraints.flat()??[],key=JSON.stringify(f?.quadratic??h);
    const current=next.reports.get(key);
    if(current)return current;
    const old=previous.reports.get(key);
    // Only a complex has numbered charts. Changing charts never changes membership.
    const chartSlot=h.length===6?slot:0;
    if(old&&unchanged&&old.slot===chartSlot){next.reports.set(key,old);return old;}
    const data:Membership={slot:chartSlot,chart:old?.chart,frame:old?.frame,inside:new Set(),info:h.length?undefined:new Map()};
    if(h.length===6)data.masks=new Map();
    if(old)for(const k of old.inside){
      if(!next.keys.has(k))continue;
      data.inside.add(k);
      const mask=old.masks?.get(k);
      if(mask!==undefined)data.masks?.set(k,mask);
      if(old.info)data.info!.set(k,old.info.get(k)!);
    }
    const todo=old?changed:distinct;
    if(f?.quadratic){
      try{
        for(const k of todo)if(quadraticContains(kernel,f.quadratic,lines[k].points))data.inside.add(keys[k]);
      }catch{return;}
      next.reports.set(key,data);
      return data;
    }
    const count=old?.slot===chartSlot?todo.length:Math.max(1,todo.length);
    // A failed batch invalidates this whole report. No partial result is
    // reused as a negative answer on the next revision.
    for(let i=0;i<count;i+=24){
      const batch=todo.slice(i,i+24);
      const part=run<Report>('Atlas',h,batch.map(k=>lines[k].points),[String(chartSlot)]);
      if(!part||part.lines.length!==batch.length)return;
      data.chart=part.chart;data.frame=part.frame??undefined;
      part.lines.forEach((l,j)=>{
        const k=keys[batch[j]];
        if(l.inside)data.inside.add(k);
        if(l.finiteMask!==undefined)data.masks?.set(k,l.finiteMask);
        data.info?.set(k,l);
      });
    }
    next.reports.set(key,data);
    return data;
  };
  const members=(report:Membership)=>lines.filter((_,i)=>report.inside.has(keys[i])).map(l=>l.id);
  // A finite configuration need not be a linear Klein section. Form one
  // singleton per normalized Plücker point, then use the same exact atlas
  // queries and per-revision caches as for existing linear sections.
  const enumeratedReport=(f:Family):Membership|undefined=>{
    const inside=new Set<string>();
    if(lines.length)for(const m of f.members){
      const singleton=family('LineSpan',m.plucker);
      const check=singleton&&report(singleton);
      if(!check)return;
      for(const key of check.inside)inside.add(key);
    }
    return {slot:0,inside};
  };
  function cut(f:Family,h:readonly E[]):Family|undefined{
    if(f.quadratic)return;
    if(!f.enumerated)return family('Intersect',[...f.constraints.flat(),...h]);
    const kept=[];
    for(const member of f.members){
      const singleton=family('LineSpan',member.plucker);
      const intersection=singleton&&family('Intersect',[...singleton.constraints.flat(),...h]);
      if(!intersection)return;
      if(intersection.dimension===0)kept.push(member);
    }
    return {...f,type:kept.length?'finite':'empty',dimension:kept.length?0:-1,members:kept};
  }
  const all=report();
  if(!all)result.warning='部分直线超出当前精确计算范围';
  const conditions:E[]=[];
  if(all)lines.forEach(({id},i)=>{
    const l=all.info!.get(keys[i])!;
    result.points[id]=l.point;
    if(probes.includes(id))conditions.push(...l.polar);
  });
  const probed=conditions.length>0&&conditions.length===probes.length*6;
  const byId=new Map(families.map(o=>[o.id,o.family])),ref=byId.get(base);
  const constraints=new Map<string,string[]>();
  for(const {id,family} of families){
    if(family.enumerated||family.quadratic)continue;
    const key=JSON.stringify(family.constraints);
    const ids=constraints.get(key);
    if(ids)ids.push(id);else constraints.set(key,[id]);
  }
  for(const {id,family:f} of families){
    const check=f.enumerated?enumeratedReport(f):report(f);
    const inside=check?members(check):[];
    const data:CardData={id,family:f,chart:check?.chart,frame:check?.frame,inside};
    if(check?.masks){
      const chartMask:Record<string,number>=Object.create(null);
      lines.forEach((l,i)=>{
        const mask=check.masks!.get(keys[i]);
        if(mask!==undefined)chartMask[l.id]=mask;
      });
      data.finiteMask=chartMask;
      if(f.type==='special')data.chartMask=Object.fromEntries(Object.entries(chartMask).map(([id,v])=>[id,v&15]));
    }
    if(!check)data.error=true;
    if(f.type==='regulus'){
      const opposite=family('OppositeRegulus',f.constraints.flat());
      if(opposite)data.opposites=constraints.get(JSON.stringify(opposite.constraints))?.filter(other=>id!==other)??[];
    }
    if(ref&&!ref.enumerated&&!ref.quadratic&&!f.quadratic&&id!==base){
      const section=cut(f,ref.constraints.flat());
      if(!section)data.error=true;
      else{
        data.cut=section;
        if(section.dimension===1)data.cutChart=run<Report>('Atlas',section.constraints.flat())?.chart;
        data.partial=!constraints.get(JSON.stringify(section.constraints))?.includes(id)&&!(f.rank===1&&section.dimension===f.dimension||f.dimension===0&&f.members.length&&section.members.length===f.members.length);
      }
    }
    if(probed&&!f.quadratic){
      data.trace=cut(f,conditions);
      if(data.trace?.dimension===1)data.traceChart=run<Report>('Atlas',data.trace.constraints.flat())?.chart;
      if(!data.trace)data.error=true;
    }
    result.cards.push(data);
  }
  if(ref?.constraints.length===1){
    // Each bit means every defining form vanishes on that projection center.
    const layers=result.cards.flatMap(c=>{
      const f=c.id===base?c.trace:c.cut;
      return f&&!f.enumerated&&f.dimension>=1&&f.dimension<=2?[{id:c.id===base?'':c.id,f}]:[];
    });
    if(layers.length){
      const data=run<{masks:number[]}>('ProjectionCharts',[...ref.constraints[0],...layers.flatMap(l=>l.f.constraints.flat())]);
      if(data){
        let i=0;
        result.centers=Object.fromEntries(layers.map(({id,f})=>[id,f.constraints.reduce(mask=>mask&data.masks[i++],0xffff)]));
      }else result.warning='无法确认投影中心与截面的关系';
    }
  }
  if(probed){
    const hit=family('Intersect',conditions);
    if(hit){
      const checked=report(hit);
      if(checked)result.hits=members(checked);
    }
  }
  const lineById=new Map(lines.map(l=>[l.id,l.points]));
  const picked=selection.flatMap(id=>lineById.has(id)?[lineById.get(id)!]:[]);
  const chosen=selection.flatMap(id=>byId.has(id)?[byId.get(id)!]:[]);
  if(picked.length+chosen.length===selection.length&&selection.length){
    // The span answers containment. The common members come from a separate
    // intersection of the two original constraint systems, including multiplicity.
    if(chosen.length===2&&!picked.length&&!chosen.some(f=>f.quadratic)){
      const [f,g]=chosen[1].enumerated?[chosen[1],chosen[0]]:chosen;
      if(!g.enumerated)result.intersection=cut(f,g.constraints.flat());
    }
    const supports=chosen.flatMap(f=>f.supportBasis??f.basis);
    if(!chosen.some(f=>f.dimension<0||f.enumerated||f.quadratic)){
      const span=family('LineSpan',supports.flat(),picked);
      if(span){
        result.span=span;
        const same=report(span);
        if(same)result.spanMembers=members(same);
      }
    }
    if(picked.length>=3){
      result.duplicates=picked.some((p,i)=>picked.slice(0,i).some(q=>run<Study['pair']>('KleinPair',[],[p,q])?.same));
    }
    if(picked.length===2){
      result.pair=run<Study['pair']>('KleinPair',[],picked);
    }
    if(picked.length>=2&&picked.length<=4&&!chosen.length&&!result.pair?.meet){
      const others=lines.filter(l=>l.id!==selection[0]&&l.id!==selection[1]);
      const scan=run<{groups:number[][]}>('RegulusGroups',[],[...picked.slice(0,2),...others.map(l=>l.points)]);
      if(scan)result.groups=scan.groups.map(indices=>indices.map(i=>others[i].id))
        .filter(ids=>ids.length>=2&&selection.slice(2).every(id=>ids.includes(id)));
    }
  }
  if(input.test){
    try{
      const t=run<Study['test']>('KleinTest',[],[],input.test.map(complexLiteral));
      if(t)result.test={...t,values:input.test};
    }catch{/* invalid literal */}
    result.testError=!result.test;
  }
  return result;
}
