import {lineFamilyEntries,lineFamilyEntry} from './lineFamilyEntries.ts';
import {complexSelection,familyInputs,lineVariants} from './lineInputs.ts';
import {objectType} from './objectTypes.ts';
import {descriptor,kindNames} from '@projective3d/basic';
import type {LineFamilyData,ObjectKind} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {compatibleKind} from '@projective3d/library';

export const constructionGroups=['直线','取线','直线族','基准构造'] as const;
type Group=typeof constructionGroups[number];
export function constructionTool(id:string,group:Group='直线',label?:string,icon=id,description?:string){
  // The parameter tools receive their chart number and base from the view.
  const parameter=id==='ParameterJoin'||id==='ParameterPlane';
  const overload=id==='@LineSpan'?'LineSpan':
    ['LinePencil','Transversals','LineCongruence','Regulus','OppositeRegulus'].includes(id)?id:undefined;
  const source=descriptor(id==='@baseTransversals'?'SpecialComplex':id==='@Member'?'MemberLine':overload??id)!;
  const inputs=parameter?Array<ObjectKind>(id==='ParameterJoin'?2:3).fill('line'):
    id==='Transversals'?Array<ObjectKind>(5).fill('line'):source.inputs;
  const fields=parameter||id==='@Member'?[]:source.fields??[];
  return {group,id,label:label??source.label,icon,inputs,fields,parameter,overload,description:description??source.description??source.label,
    confirm:id==='@Member'||id==='Transversals'||id==='@LineSpan',operation:id,
    defaults:fields.map((_,i)=>source.defaults?.[i]??''),
    base:group==='基准构造',pin:id==='SpecialComplex'||id==='ComplexThrough'||id==='LineSpan3',
    numeric:group==='直线'&&source.kind!=='lineFamily'&&id!=='CommonPerpendicular'&&id!=='FreeLine'};
}
const entry=(group:Group,id:string,label:string,icon=id,description?:string)=>constructionTool(id,group,label,icon,description);
export type LineConstruction=ReturnType<typeof entry>;
const memberTool=entry('取线','@Member','提取成员','MemberLine','选择直线族, 按类型取成员或提取轴线, 准线.');
export const lineConstructionTools=[
  ...lineFamilyEntries.map(({id,label,icon,description})=>{
    const tool=entry('直线族',id,label,icon,description);
    return id==='LineSpan'?{...tool,overload:'@LineSeries'}:tool;
  }),
  entry('直线族','LineSpan3','线性线丛','LineComplex','选择五条独立直线, 构造经过它们的线性线丛.'),
  entry('取线','MemberCheck','验证成员','MemberLine'),
  memberTool,
  entry('取线','FamilyNullLine','零极线'),
  entry('直线族','Transversals','相交的全体直线','Transversals','选择 1 至 5 条直线求公共截线, 或选两个直线族取交集.'),
  entry('基准构造','ParameterJoin','参数两点连线','Line','在当前图中选两个成员点, 取参数直线对应的直线族.'),
  entry('基准构造','ParameterPlane','参数三点定面','Plane','在当前图中选三个不共线的成员点, 取参数平面对应的直线族.'),
  entry('基准构造','@baseTransversals','基准相交族','Transversals','在基准线丛中取与所选直线相交的全部成员.')
];

// The member selector only exposes signatures that can be completed with
// chart objects. Axes/directrices are explicitly distinct from members.
const methods=[
  entry('取线','MemberLine','按序号取成员'),
  entry('取线','RingMember','按齐次参数取成员'),
  entry('取线','PlaneMember','按平面坐标取成员'),
  entry('取线','GridMember','按准线网格取成员'),
  entry('取线','Axis','提取轴线或准线'),
  entry('取线','ComplexMember','按线丛参数取成员'),
  entry('取线','ConicMember','按二次截线取成员'),
  entry('取线','SectionLine','按三维截面取成员'),
  entry('取线','MemberOnLine','沿载线取成员')
];
export function memberMethods(f:LineFamilyData){
  if(f.quadratic||f.type==='empty'||f.type==='klein')return [];
  return methods.filter(t=>acceptsFamily(t.id,f));
}
export function memberConstruction(method?:LineConstruction):LineConstruction{
  return method?{...method,id:memberTool.id,confirm:true,label:memberTool.label}:memberTool;
}

function acceptsFamily(id:string,f:LineFamilyData){
  if(id==='MemberLine')return f.members.length>0;
  if(id==='MemberCheck'&&f.quadratic)return true;
  if(f.enumerated||f.quadratic)return false;
  switch(id){
    case 'Axis':return f.axes.length>0;
    case 'OppositeRegulus':return f.type==='regulus'&&!f.degenerate;
    case 'ComplexMember':return f.type==='special'||f.type==='complex';
    case 'ConicMember':return f.type==='series'||f.type==='regulus';
    case 'SectionLine':return f.type==='congruence';
    case 'MemberOnLine':return ['congruence','regulus','series','star','field','pencil'].includes(f.type);
    case 'RingMember':return f.type==='regulus'||f.type==='pencil';
    case 'GridMember':return f.axes.length===2&&f.type==='congruence';
    case 'PlaneMember':return f.type==='star'||f.type==='field';
    case 'FamilyNullLine':return f.type==='complex';
    case 'LineCongruence':return f.type==='special'||f.type==='complex';
    case '@LineSpan':case 'LineSpan4':case 'LineSpan5':return f.type!=='empty';
    default:return true;
  }
}

type State=Pick<SessionState,'definitions'|'results'>;
function eligible(tool:LineConstruction,state:State,d:State['definitions'][number]){
  if(d.internal)return false;
  const r=state.results.get(d.id);
  if(r?.status!=='valid')return false;
  const v=r.value;
  if(v.precision?.tier==='preview-only'||v.approximate&&
    (!tool.numeric||v.precision?.tier!=='certified-numeric'||!v.precision.certified))return false;
  if(d.kind==='curve'&&tool.id==='AssociatedComplex'&&objectType(d,r)!=='twistedCubic')return false;
  if(d.kind!=='lineFamily')return true;
  if(!v.lineFamily)return false;
  if(tool.id==='@Member')return memberMethods(v.lineFamily).length>0;
  return acceptsFamily(tool.overload==='@LineSeries'?'OppositeRegulus':tool.id,v.lineFamily);
}

// Slots use the same kind compatibility as ordinary construction. Only
// line fields and pencils can consume a triangle as a plane carrier.
export function constructionSlots(tool:LineConstruction,state:Pick<SessionState,'definitions'|'results'>,
  members?:readonly string[]){
  const inside=tool.parameter?new Set(members):undefined;
  const options=new Map<ObjectKind,Set<string>>();
  const {id,inputs}=tool;
  return inputs.map((kind,i)=>{
    if(!options.has(kind)){
      const ids=new Set<string>();
      for(const d of state.definitions){
        if(d.internal||inside&&!inside.has(d.id))continue;
        if(!compatibleKind(d.kind,kind)&&!(kind==='plane'&&d.kind==='triangle'&&(id==='LineField'||id==='LinePencil'))
          &&!(id==='QuadricRegulus'&&kind==='quadric'&&d.kind==='sphere'))continue;
        if(eligible(tool,state,d))ids.add(d.id);
      }
      options.set(kind,ids);
    }
    const noun=tool.parameter?'成员直线':kindNames[kind];
    return {label:noun+(inputs.filter(k=>k===kind).length>1?' '+(i+1):''),options:options.get(kind)!};
  });
}
type Slots=ReturnType<typeof constructionSlots>;

// Preserve click order for Backspace, even when a plane was picked
// before its center. Never reuse an object in a second input slot.
export function assignLineInputs(slots:Slots,picks:readonly string[]){
  const ids=slots.map(()=>''),accepted:string[]=[];
  for(const id of picks){
    if(accepted.includes(id))continue;
    const i=slots.findIndex((slot,j)=>!ids[j]&&slot.options.has(id));
    if(i<0)continue;
    ids[i]=id;
    accepted.push(id);
    if(accepted.length===slots.length)break;
  }
  return {ids,accepted};
}

// A directly edited fixed slot may leave holes. Replaying it as an
// unordered click would move the object into a different row.
export function assignPanelSlots(slots:Slots,picks:readonly string[]){
  const accepted:string[]=[];
  const ids=slots.map(({options},i)=>{
    const id=picks[i];
    if(!id||accepted.includes(id)||!options.has(id))return '';
    accepted.push(id);
    return id;
  });
  return {ids,accepted};
}

// The active signature may change with every click. Replay the picks in
// click order so a removed or invalidated definition cannot poison later slots.
export function constructionPlan(tool:LineConstruction,state:State,picks:readonly string[],members?:readonly string[],positioned=false){
  if(!tool.overload){
    const slots=constructionSlots(tool,state,members);
    const assigned=positioned?assignPanelSlots(slots,picks):assignLineInputs(slots,picks);
    const acceptsLine=tool.inputs.some((kind,i)=>kind==='line'&&!assigned.ids[i]);
    return {...assigned,slots,more:assigned.ids.includes(''),prompt:undefined,acceptsLine};
  }
  const choices=state.definitions.filter(d=>eligible(tool,state,d));
  const inputs:State['definitions'][number][]=[];
  let plan=familyInputs(tool.overload,inputs);
  for(const id of picks){
    const d=choices.find(d=>d.id===id);
    if(!d||!plan.slots[inputs.length]?.(d))continue;
    inputs.push(d);
    plan=familyInputs(tool.overload,inputs);
  }
  const slots=plan.slots.map((test,i)=>({label:'对象 '+(i+1),options:new Set(choices.filter(test).map(d=>d.id))}));
  const accepted=inputs.map(d=>d.id);
  const acceptsLine=!!plan.slots[inputs.length]?.({id:'',kind:'line'});
  return {slots,accepted,ids:slots.map((_,i)=>accepted[i]??''),prompt:plan.prompt,more:plan.more,acceptsLine};
}

export function memberAmbiguity(tool:LineConstruction,ids:readonly string[],state:State){
  if(tool.id!=='MemberCheck'&&tool.id!=='MemberOnLine'||ids.length!==2||!ids.every(Boolean))return false;
  const result=state.results.get(ids[0]);
  const family=result?.status==='valid'&&result.value.lineFamily;
  return !!family&&acceptsFamily('MemberCheck',family)&&acceptsFamily('MemberOnLine',family);
}

// The command catalog also accepts explicit tetrahedra and four-point
// frames. The drawing panel always binds the current frame on submission.
export function linePanelVariants(id:string,integrated=false){
  if(integrated&&(id==='OppositeRegulus'||id==='QuadricRegulus'))return [];
  // The shared tools have their own fixed arity or explicit overload.
  // A common command name must not silently switch a four-line tool to two.
  if(lineFamilyEntry.has(id))return [];
  return lineVariants(id).filter(t=>id!=='LineComplex'||t.command!=='BaryLineComplex');
}

// Preselection and subsequent canvas picks share signature resolution.
// Test only the proposed inputs, without rebuilding the full dropdowns.
export function linePanelPick(id:string,tool:LineConstruction,ids:readonly string[],item:State['definitions'][number],state:State){
  if(ids.includes(item.id))return;
  const inputs=ids.filter(Boolean).map(key=>state.definitions.find(d=>d.id===key)!);
  if(inputs.some(d=>!d))return;
  const sample={definitions:[...inputs,item],results:state.results};
  const picks=sample.definitions.map(d=>d.id);
  const fits=(candidate:LineConstruction)=>constructionPlan(candidate,sample,picks).accepted.length===picks.length;
  if(fits(tool))return {tool,picks};
  if(tool.overload||id==='OppositeRegulus'||id==='QuadricRegulus')return;
  if(id==='LineComplex'){
    const next=complexSelection(tool.id,inputs,item,state.results);
    if(!next)return;
    const target=constructionTool(next.id,'直线族');
    if(fits(target))return {tool:target,picks};
    return;
  }
  for(const variant of linePanelVariants(id)){
    if(variant.id===tool.id)continue;
    const target=constructionTool(variant.id,'直线族');
    if(fits(target))return {tool:target,picks};
  }
}

export function linePanelSelection(id:string,ids:readonly string[],state:State,integrated=false){
  // The explicit three-line preset excludes the legacy single-Regulus overload.
  const shared=integrated&&id==='LineSpan'?undefined:lineConstructionTools.find(t=>t.id===id);
  const tool=shared??constructionTool(id,'直线族');
  let selected={tool:integrated&&id==='OppositeRegulus'?{...tool,overload:undefined}:tool,picks:[] as string[]};
  for(const key of ids){
    const item=state.definitions.find(d=>d.id===key);
    if(item)selected=linePanelPick(id,selected.tool,selected.picks,item,state)??selected;
  }
  return selected;
}

export function lineConstructionRequest(tool:LineConstruction,ids:readonly string[],args:readonly string[],
  state:State & Pick<SessionState,'frameId'>,baseId:string){
  const inputs=ids.filter(Boolean);
  if(tool.base&&!baseId||inputs.length!==new Set(inputs).size||args.length!==tool.fields.length||!args.every(s=>s.trim()))return;
  let op=tool.operation;
  if(op==='@Member')return;
  if(tool.overload){
    const defs=inputs.map(id=>state.definitions.find(d=>d.id===id)!);
    if(defs.some(d=>!d))return;
    const {tool:match,ordered}=familyInputs(tool.overload,defs);
    if(!match||!ordered)return;
    return {op:match.id,inputs:ordered,args:[...args]};
  }
  if(inputs.length!==tool.inputs.length)return;
  if(state.frameId&&(op==='LineComplex'||op==='ComplexMatrix')){
    const frame=state.definitions.find(d=>d.id===state.frameId&&d.kind==='tetrahedron');
    if(!frame||!eligible(tool,state,frame))return;
    return {op:'Bary'+op,inputs:[frame.id,...inputs],args:[...args]};
  }
  if((op==='LineField'||op==='LinePencil')&&state.definitions.some(d=>d.id===inputs.at(-1)&&d.kind==='triangle'))op+='Triangle';
  if(op==='QuadricRegulus'&&state.definitions.some(d=>d.id===inputs[0]&&d.kind==='sphere'))op='SphereRegulus';
  return {op,inputs:tool.base?[baseId,...inputs]:inputs,args:[...args]};
}
