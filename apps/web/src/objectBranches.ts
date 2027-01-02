import {nativePartKey,type ConstructionDefinition as Definition,type ConstructionResult as Result,type ExactComplexInput} from '@projective3d/contracts';
import {objectGlyphType as objectType,objectTypeNames,objectTypeOrder,objectTypeLabel,type ObjectType,type ObjectResults} from './objectTypes.ts';
import {quadricGlyphType} from './quadricTypes.ts';
import {dependencyIndex} from './dependencyGraph.ts';

export const treeModes={kind:'按类型',order:'作图顺序',dependency:'依赖关系',attachment:'几何附着'};
export type TreeMode=keyof typeof treeModes;
export type Branch={key:string;label:string;items:Definition[];fold?:boolean;parent?:Definition};
export type TreeEntry=
  |{type:'item';item:Definition}
  |{type:'series';key:string;label:string;items:Definition[]};

export function memberSeries(name:string){
  const m=/^([^.\s]+)\.([A-Za-z\u0370-\u03ff]+(?:_[A-Za-z\u0370-\u03ff]+)*)_?(\d+)$/.exec(name);
  if(!m)return;
  return {owner:m[1],prefix:m[2],index:m[3],label:m[1]+'.'+m[2]};
}

type Definitions=ReadonlyMap<string,Definition>;

// A series may appear in a filtered or pinned branch without its owner.
// Keep its key independent of all display names, even across a host rename.
function seriesOf(item:Definition,byId:Definitions){
  const slot=nativePartKey(item);
  if(slot){
    const id=item.inputs[0],prefix=slot[0];
    const owner=byId.get(id)?.name??memberSeries(item.name)?.owner??id;
    return {key:'/parts/'+id+'/'+prefix,label:owner?owner+'.'+prefix:prefix,order:slot};
  }
  const series=memberSeries(item.name);
  if(series)return {key:'/series/'+series.label,label:series.label,order:item.name};
}

export function branchSeries(branchKey:string,items:readonly Definition[],byId:Definitions=new Map(items.map(d=>[d.id,d]))):TreeEntry[]{
  const buckets=new Map<string,{item:Definition;order:string}[]>();
  const rows=items.map(item=>{
    const series=seriesOf(item,byId);
    if(series){
      const list=buckets.get(series.key)??[];
      list.push({item,order:series.order});
      buckets.set(series.key,list);
    }
    return {item,series};
  });
  const out:TreeEntry[]=[];
  for(const {item,series} of rows){
    if(!series){out.push({type:'item',item});continue;}
    const group=buckets.get(series.key);
    if(!group)continue;
    buckets.delete(series.key);
    if(group.length===1){out.push({type:'item',item});continue;}
    group.sort((a,b)=>a.order.localeCompare(b.order,undefined,{numeric:true}));
    out.push({type:'series',key:branchKey+series.key,label:series.label,items:group.map(d=>d.item)});
  }
  return out;
}

export function isSlider(d:Definition){
  return d.kind==='scalar'&&d.tool.package==='projective3d.basic'&&d.tool.name==='Slider';
}

export function piText(factor:string){
  if(!/^-?\d+(?:\/\d+)?$/.test(factor))return '('+factor+')π';
  const [n,d]=factor.split('/');
  return (n==='1'?'':n==='-1'?'-':n)+'π'+(d?'/'+d:'');
}

// A displayed quantity might be computed, approximate or use a local variable.
// Offer editing only for declared slider inputs, resolved by ID, in input order.
export function directSliders(d:Definition,defs:readonly Definition[],results:ReadonlyMap<string,Result>){
  const handles=[...new Set(d.inputs)].flatMap(id=>{
    const r=results.get(id);
    if(r?.status!=='valid'||!r.value.slider||!r.value.scalar)return [];
    return [{id,ticks:r.value.slider.ticks,scalar:r.value.scalar}];
  });
  if(!handles.length)return [];
  const byId=new Map(defs.map(o=>[o.id,o]));
  return handles.flatMap(({id,ticks,scalar})=>{
    const object=byId.get(id);
    return object&&isSlider(object)
      ?[{object,ticks,scalar}]:[];
  });
}

// Only an explicit carrier in the first slot establishes an attachment.
// A construction using the same coordinates or parameters is independent.
export function carrier(d:Definition){
  if(d.kind!=='point')return;
  if((d.tool.package==='projective3d.twistedcubic'||d.tool.package==='projective3d.basic')&&/^CubicPoint(Pair)?$/.test(d.tool.name))return d.inputs[0];
  if(d.tool.package==='projective3d.basic'&&
    (d.tool.name==='SpherePoint'||/^PointOn(Line|Plane|Circle|Sphere|SphereChart|Quadric|Curve|Surface)$/.test(d.tool.name)))return d.inputs[0];
}
export function treeBranches(defs:readonly Definition[],mode:TreeMode,selected:string|null,results?:ObjectResults,
  pinnedObjects:readonly string[]=[]):Branch[]{
  const groups=groupObjects(defs,mode,selected,results);
  const branches=defs.some(d=>d.internal)?groups.map(b=>({...b,items:b.items.filter(d=>!d.internal)}))
    .filter(b=>!b.parent?.internal&&b.items.length):groups;
  if(mode==='dependency'||!pinnedObjects.length)return branches;
  // Group first so a pinned carrier still organizes its unpinned children.
  const byId=new Map(defs.filter(d=>!d.internal).map(d=>[d.id,d])),pins=new Set(pinnedObjects);
  const items=[...pins].flatMap(id=>byId.get(id)??[]);
  if(!items.length)return branches;
  return [{key:'pinned',label:'已置顶',items},...branches.map(b=>({...b,items:b.items.filter(d=>!pins.has(d.id))}))
    .filter(b=>b.items.length)];
}

const quadricSubtypes=new Set<ObjectType>([
  'ellipsoid','twoSheetHyperboloid','ellipticParaboloid','hyperbolicParaboloid',
  'quadricCone','ellipticCylinder','parabolicCylinder','hyperbolicCylinder',
  'planePair','doublePlane','realLineQuadric','isolatedPointQuadric','imaginaryQuadric'
]);
function groupObjects(defs:readonly Definition[],mode:TreeMode,selected:string|null,results?:ObjectResults):Branch[]{
  if(mode==='kind'){
    const entries=new Map<ObjectType,Definition[]>();
    for(const d of defs){
      const type=objectType(d,results?.get(d.id));
      const kind=type==='specialComplex'||type==='generalComplex'?'lineComplex':
        d.kind==='quadricSystem'?'quadricSystem':type==='imaginarySphere'?'sphere':
        quadricSubtypes.has(type)?'quadric':type;
      if(!entries.has(kind))entries.set(kind,[]);
      entries.get(kind)!.push(d);
    }
    return objectTypeOrder.flatMap(kind=>{
      const items=entries.get(kind);
      return items?[{key:'kind/'+kind,label:objectTypeNames[kind],items}]:[];
    });
  }
  if(mode==='attachment'){
    const byId=new Map(defs.map(d=>[d.id,d]));
    const attached=new Map<string,Branch>(),other:Definition[]=[];
    for(const d of defs){
      const id=carrier(d),parent=id&&byId.get(id);
      if(!parent){other.push(d);continue;}
      if(!attached.has(parent.id))attached.set(parent.id,{key:'carrier/'+parent.id,label:parent.name,parent,items:[]});
      attached.get(parent.id)!.items.push(d);
    }
    return [...attached.values(),{key:'unattached',label:'未附着',items:other}];
  }
  if(mode==='dependency'){
    const links=selected?dependencyIndex(defs)(selected,{directOnly:true}):undefined;
    if(!links)return [
      {key:'free',label:'无上游输入',items:defs.filter(d=>!d.inputs.length)},
      {key:'derived',label:'有上游输入',items:defs.filter(d=>d.inputs.length)}
    ];
    const up=links.upstream.direct.map(link=>link.object),down=links.downstream.direct.map(link=>link.object);
    const related=new Set([selected,...up.map(d=>d.id),...down.map(d=>d.id)]);
    return [
      {key:'inputs',label:'直接上游',items:up},
      {key:'selection',label:'当前对象',items:[links.object]},
      {key:'outputs',label:'直接下游',items:down},
      {key:'remaining',label:'其他对象',items:defs.filter(d=>!related.has(d.id)),fold:true}
    ];
  }
  return [{key:'order',label:'',items:[...defs]}];
}

// The tree and the collection editor normalize the query once per search.
export function matchesObject(d:Definition,names:ReadonlyMap<string,string>,query:string,r?:Result,byId?:Definitions){
  if(!query||d.name.toLowerCase().includes(query)||names.get(d.id)?.toLowerCase().includes(query))return true;
  const slot=byId&&nativePartKey(d);
  const owner=slot&&byId?.get(d.inputs[0]);
  if(owner&&(owner.name+'.'+slot).toLowerCase().includes(query))return true;
  if(objectTypeLabel(d,r).toLowerCase().includes(query))return true;
  if((d.kind==='quadricSystem'||d.kind==='sphereFamily'||d.kind==='lieSphere')&&objectTypeNames[d.kind].includes(query))return true;
  if(r?.status!=='valid')return false;
  if(r.value.absolute==='conic'&&'绝对二次曲线'.includes(query))return true;
  if(r.value.absolute==='point'&&'虚圆点'.includes(query))return true;
  return !!r.value.triangleCubic&&('k'+String(r.value.triangleCubic.index).padStart(3,'0')).includes(query);
}

export function dependencyMatches(definitions:readonly Definition[],names:ReadonlyMap<string,string>,query?:string,results?:ObjectResults){
  if(!query)return [];
  const normalized=query.toLowerCase();
  const exact:string[]=[],folded:string[]=[],partial:string[]=[];
  for(const d of definitions){
    if(d.internal)continue;
    const name=names.get(d.id)??d.name;
    if(name===query||d.name===query)exact.push(d.id);
    else if(name.toLowerCase()===normalized||d.name.toLowerCase()===normalized)folded.push(d.id);
    else if(matchesObject(d,names,normalized,results?.get(d.id)))partial.push(d.id);
  }
  return [...exact,...folded,...partial];
}

export function filterTree(branches:Branch[],names:ReadonlyMap<string,string>,term?:string,results?:ObjectResults,byId?:Definitions){
  const query=term?.trim().toLowerCase()??'';
  if(query&&!byId)byId=new Map(branches.flatMap(b=>b.items.map(d=>[d.id,d] as const)));
  const matches=(d:Definition)=>matchesObject(d,names,query,results?.get(d.id),byId);
  return branches.flatMap(b=>{
    const items=query&&(!b.parent||!matches(b.parent))?b.items.filter(matches):b.items;
    return items.length?[{...b,items}]:[];
  });
}

// Use only exact, canonical world coordinates from the kernel. Ordinary
// two-point lines can lack Plücker data, so retain direct axis references.
export function familyReferences(defs:readonly Definition[],results:ObjectResults){
  const refs=new Map<string,string[]>(),lines=new Map<string,string[]>(),rulings=new Map<string,string[]>();
  const extracted=new Map<string,string>();
  const index=(map:Map<string,string[]>,key:string,id:string)=>{
    const ids=map.get(key);
    if(ids)ids.push(id);else map.set(key,[id]);
  };
  const value=(id:string)=>{
    const r=results.get(id);
    return r?.status==='valid'&&!r.value.approximate?r.value:undefined;
  };
  const families=defs.filter(d=>d.kind==='lineFamily');
  if(!families.length)return refs;
  for(const d of defs){
    if(d.kind==='line'){
      const line=value(d.id),p=line?.plucker;
      if(line&&d.tool.package==='projective3d.basic'&&(d.tool.name==='Axis'||d.tool.name==='FirstAxis')&&
        !extracted.has(d.inputs[0]))extracted.set(d.inputs[0],d.id);
      if(p?.length===6)index(lines,JSON.stringify(p),d.id);
    }else if(d.kind==='lineFamily'){
      const f=value(d.id)?.lineFamily;
      if(f?.type==='regulus'&&f.constraints?.length===3)index(rulings,JSON.stringify(f.constraints),d.id);
    }
  }
  for(const d of families){
    const f=value(d.id)?.lineFamily;
    if(f?.type==='special'){
      const source=d.inputs[0],axis=extracted.get(d.id);
      const kind=value(source)?.kind;
      if(axis)refs.set(d.id,[axis]);
      else if(d.tool.package==='projective3d.basic'&&(d.tool.name==='SpecialComplex'||d.tool.name==='Transversals1')&&
        (kind==='line'||kind==='segment')){
        refs.set(d.id,[source]);
      }else if(f.axes[0]){
        const ids=lines.get(JSON.stringify(f.axes[0].plucker));
        if(ids)refs.set(d.id,[ids[0]]);
      }
    }else if(f?.type==='regulus'&&f.oppositeConstraints){
      const ids=rulings.get(JSON.stringify(f.oppositeConstraints));
      if(ids)refs.set(d.id,ids);
    }
  }
  return refs;
}

type Indicator={icon:'doubleSix'|'warning'|'info'|'infinity'|'absoluteConic'|'circularPoint'|'nonReal'|'approximate'|'symbolic'|'multipleRoot';title:string};
export function displayStatus(r:Extract<Result,{status:'valid'}>){
  const {kind}=r.value,reason=r.displayReason;
  if(kind==='lieSphere'&&reason==='only-at-infinity')return objectTypeNames.lieInfinity;
  if(r.value.absolute==='conic')return '绝对二次曲线, 位于无穷远平面, 无实点';
  if(r.value.absolute==='point')return '虚圆点, 位于球圆上的非实无穷远点';
  if(reason==='at-infinity'||reason==='only-at-infinity')
    return kind==='plane'?'无穷远平面':kind==='line'?'无穷远直线':kind==='point'||reason==='at-infinity'?'无穷远点':'实点均在无穷远平面上';
  switch(reason){
    case 'non-real':return kind==='point'?'非实点':kind==='line'&&r.value.branch?
      (r.value.approximate?'虚母线, 数值近似':'虚母线'):'非实对象';
    case 'empty-real-locus':return '实轨迹为空';
    case 'unsupported-real-locus':return '当前不支持此实轨迹的显示';
    case 'view-patch-unavailable':return '当前显示片不可用';
    case 'out-of-display-range':return '超出显示范围';
    default:return reason&&/\p{Script=Han}/u.test(reason)?reason:undefined;
  }
}
export function resultIndicators(r?:Result):Indicator[]{
  if(!r)return [];
  if(r.status!=='valid')return [{icon:'warning',title:r.reason}];
  const flags:Indicator[]=[],title=displayStatus(r);
  const addNonReal=(label:string)=>{if(!flags.some(flag=>flag.icon==='nonReal'))flags.push({icon:'nonReal',title:label});};
  const {absolute,kind,coordinates,points}=r.value;
  const special=absolute==='conic'?'absoluteConic':absolute==='point'?'circularPoint':undefined;
  const ideal=r.displayReason==='at-infinity'||r.displayReason==='only-at-infinity';
  if(special)flags.push({icon:special,title:absolute==='conic'?'球圆, 绝对二次曲线, 无实点':'虚圆点'});
  else if(title&&!ideal)flags.push({icon:r.displayReason==='non-real'?'nonReal':'info',title});
  // The kernel checks reality before projecting a point. A non-real point
  // or line can still be wholly in the plane at infinity.
  const zero=(z:ExactComplexInput)=>typeof z==='string'?z==='0':z[0]==='0'&&z[1]==='0';
  const complexIdeal=r.displayReason==='non-real'&&!r.value.approximate&&(
    kind==='point'&&coordinates&&zero(coordinates[3])||
    kind==='line'&&points?.length===2&&points.every(p=>zero(p[3])));
  if(special||ideal||complexIdeal)flags.push({icon:'infinity',title:special==='absoluteConic'?'位于无穷远平面':ideal&&title?title:kind==='line'?'无穷远直线':'无穷远点'});
  if(special)addNonReal(absolute==='conic'?'球圆, 无实点':'虚圆点, 非实无穷远点');
  if(r.displayReason==='empty-real-locus')addNonReal('实轨迹为空');
  if(r.value.quadratic&&quadricGlyphType(r.value.quadratic)==='imaginaryQuadric')addNonReal('无实点');
  if(r.value.conic&&r.value.conic.rank<3)flags.push({icon:'warning',title:r.value.approximate?'圆锥曲线接近退化, 仅供预览':
    r.value.conic.dual?'退化包络':'退化圆锥曲线'});
  const f=r.value.lineFamily;
  if(f){
    if(f.schlafliHub!==undefined)flags.push({icon:'doubleSix',title:'Schläfli 双六'});
    if(!f.real)addNonReal('非实直线族');
    if(f.type==='empty')flags.push({icon:'info',title:'无公共直线'});
    else if(f.inertia&&f.inertia[2]===0&&(!f.inertia[0]||!f.inertia[1])){
      flags.push({icon:'info',title:'无实成员直线'});
      addNonReal('无实成员直线');
    }
    if(f.membersUnsupported||f.axesUnsupported)flags.push({icon:'warning',title:'分支超出当前支持的精确数域'});
    else if(f.members.some(m=>m.multiplicity>1))flags.push({icon:'multipleRoot',title:'二重成员直线'});
    else if(f.axes.some(m=>m.multiplicity>1))flags.push({icon:'multipleRoot',title:'二重准线'});
    else if(f.degenerate&&f.type!=='special')flags.push({icon:'warning',title:'退化 Klein 截面'});
  }
  if(r.value.approximate)flags.push({icon:'approximate',title:'数值近似'});
  if(r.value.symbolic?.ids.length)flags.push({icon:'symbolic',title:'含未代入符号'});
  if(r.value.multiplicity&&r.value.multiplicity>1)flags.push({icon:'multipleRoot',title:'重数 '+r.value.multiplicity});
  return flags;
}
