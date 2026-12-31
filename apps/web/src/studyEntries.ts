import {mathLimits} from '@projective3d/contracts';
import {Ring,type StudyMode,type StudyRequest,type StudyReport} from '@projective3d/library';
import {centerRegions,families,metricCenters,pencilConditions,pencilMetric,type Family,type MetricInput,type MetricPencil} from '@projective3d/basic/tetrahedron';

export type MetricRequest={family:Family;mode:MetricInput;values:string[];source:string;origin?:string;pencil?:MetricPencil};
export type Origin={label:string;part:'source'|'target'|'probe';variables:string[];first?:number;last?:number};
export type ConstructionNotes={title:string;assumptions:string[];steps:string[]};
export type ResearchInput=StudyRequest&{origins?:Origin[];metric?:MetricRequest;geometry?:ConstructionNotes};
export type StudyData={kind:'metric';input:MetricRequest}|{kind:'research';input:ResearchInput};
export type StudyEntry=StudyData&{format:'projective3d.study';version:1;name:string};

// Source notes describe a snapshot. They are never object references or
// executable input to the solver, including when read from another file.
export function solverInput({origins:_,metric:__,geometry:___,...request}:ResearchInput):StudyRequest{return request;}
type Instance={range:string;side?:'left'|'right'}&({input:MetricRequest;volumeSquare:string;position?:string}|{reason:string});
// A linked file may describe an unrelated pencil. Require all generated
// rows, allow extra restrictions and rebuild the metric from each verified
// parameter, never from the saved edge values or the old drawing snapshot.
export function metricInstances(query:ResearchInput,report:StudyReport):Instance[]{
  const {metric}=query;
  if(query.mode!=='real'||query.variables.trim()!=='t'||!metric?.pencil||!report.samples?.length)return [];
  const {family,pencil,source}=metric;
  const rows=new Set(query.source.split(/[;\n]/).map(s=>s.trim()));
  try{
    if(!pencilConditions(family,pencil).query.source.split('\n').every(s=>rows.has(s)))
      return [{range:'',reason:'参数族与当前前提不一致, 请从四面体页重新研究范围'}];
  }catch(e){return [{range:'',reason:'无法复算这个参数族. '+(e as Error).message}];}
  const choices=report.samples.flatMap(s=>[s,...(s.endpoints??[]).map(p=>({...p,range:p.name}))]);
  return choices.map((s):Instance=>{
    const label={range:s.range,side:'side' in s?s.side:undefined};
    if(s.kind!=='rational'){
      const reason=s.kind==='irrational'?(label.side?'无理端点':'孤立无理数')+', 无法用有理参数创建':
        (label.side?'端点':'孤立点')+'是否为有理数尚未确定';
      return {...label,reason};
    }
    const next={...pencil,parameter:s.value};
    try{
      const model=pencilMetric(family,next);
      const key=pencil.region?centerRegions[pencil.region].key:undefined;
      const position=key?(key==='O'?'外心':'Monge 点')+'位于'+metricCenters(model)[key].position:undefined;
      return {...label,position,volumeSquare:model.volumeSquare,input:{family,mode:'square',source,values:model.edges,pencil:next}};
    }catch(e){return {...label,reason:'无法使用这个参数值. '+(e as Error).message};}
  });
}
export function editStudy(input:ResearchInput,part:Origin['part']|'variables',text:string):ResearchInput{
  const origins=input.origins?.filter(s=>part!=='variables'&&s.part!==part);
  return {...input,[part]:text,origins:origins?.length?origins:undefined,
    geometry:part==='variables'||part==='source'?undefined:input.geometry};
}
// Keep exact raw assumptions, in particular the domains of rational
// expressions. A specialized claim is a new editable research problem.
export function pinStudy(input:ResearchInput,{witness}:StudyReport):ResearchInput|undefined{
  if(!witness||!['verify','search','conditions','real'].includes(input.mode))return;
  const counter=witness.kind==='counter';
  if(counter!==!!input.target||!witness.rows.length)return;
  const rows=input.source.split(/[;\n]/).map(s=>s.trim()).filter(Boolean);
  const seen=new Set(rows.map(s=>s.replace(/\s/g,'')));
  const added=witness.rows.filter(s=>!seen.has(s));
  if(!added.length||rows.length+added.length>16)return;
  const source=[input.source,...added].join('\n');
  if(source.length>mathLimits.researchSource)return;
  return {...input,mode:counter?'verify':'search',domain:'real',source};
}
// The point used to probe a projection is not a locus hypothesis.
export function relatedStudy(input:ResearchInput):{label:string;input:ResearchInput}|undefined{
  if(input.mode==='conditions')return {label:'验证原命题',input:{...input,mode:'verify'}};
  if(input.mode==='verify'&&(input.domain==='real'||/[<>≤≥]/.test(input.source+(input.target??''))||
    input.variables.trim().split(/[,\s]+/).length>1))
    return {label:'用原式推导条件',input:{...input,mode:'conditions'}};
  if(input.mode==='real'||input.mode==='search')return {
    label:'用这些前提验证命题',input:{...input,mode:'verify',target:'',domain:input.mode==='real'?'real':input.domain}};
  if(input.mode==='locus'){
    const {probe:_,count:__,origins,...rest}=input;
    const notes=origins?.filter(n=>n.part==='source');
    return {label:'搜索实轨迹实例',input:{...rest,mode:'search',domain:'real',...(notes?.length?{origins:notes}:{})}};
  }
}

export const examples:Record<StudyMode,[string,string,string,string?]>={
  solve:['解方程组','x,y','x^2+y^2=1\nx=y'],
  real:['实数不等式','x','(x^2-2)/(x-1)>=0\nx!=2'],
  basis:['Gröbner 基','x,y','x*y=1\ny^2=x'],
  resultant:['结式','x,y','x^2+y^2=1\nx=y'],
  eliminate:['消元','x,y,z','x^2=y\nx^3=z'],
  extension:['实代数数','a','a^3-2\n1\na'],
  locus:['轨迹','t,x,y,z','x=t^2\ny=t^3\nz=0'],
  envelope:['包络','t,x,y,z','z=t*x-t^2+y^2'],
  verify:['命题与恒等式','x,y','x*y=0\nx!=0','y=0'],
  conditions:['推导充分条件','x,a','a*x=0','x=0'],
  search:['构型搜索','x,y,z','x^2+y^2=z^2\nx*y*z!=0'],
  relations:['样本关系','x,y','1 1\n2 4\n3 9\n4 16\n5 25\n6 36']
};

export const studyBytes=mathLimits.requestBytes;
const format='projective3d.study';
const prefix=format+'.v1.';
type StoragePort=Pick<Storage,'getItem'|'setItem'|'removeItem'|'key'|'length'>;

function record(x:unknown,allowed:string[]):asserts x is Record<string,unknown>{
  if(typeof x!=='object'||!x||Array.isArray(x)||Object.keys(x).some(k=>!allowed.includes(k)))
    throw new Error('研究文件包含无效字段');
}
function field(v:unknown,max:number,multiline=false){
  if(typeof v!=='string'||v.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(v)||
    (!multiline&&/[\n\r\t]/.test(v))||/[\ud800-\udfff\p{Cf}\u2028\u2029]/u.test(v))throw new Error('研究字段无效或过长');
  return v;
}
function entryName(value:unknown){
  const name=field(value,64).normalize('NFC').trim();
  if(!name||name.length>64||/[\p{Cf}\u2028\u2029]/u.test(name))throw new Error('请输入有效的研究名称, 最多 64 个字符');
  return name;
}
function validate(raw:unknown):StudyEntry{
  record(raw,['format','version','name','kind','input']);
  if(raw.format!==format||raw.version!==1)throw new Error('无法识别研究文件或版本');
  const name=entryName(raw.name),{kind,input}=raw;
  if(kind==='metric'){
    record(input,['mode','family','values','source','origin','pencil']);
    const {mode,family,values}=input;
    if(typeof family!=='string'||!Object.hasOwn(families,family)||!Array.isArray(values)||values.length!==6||
      (mode!=='length'&&mode!=='square'&&mode!=='gram'))throw new Error('请检查四面体类型与六项度量输入');
    let pencil:MetricPencil|undefined;
    if(input.pencil!==undefined){
      record(input.pencil,['base','slopes','parameter','region']);
      const {base,slopes,parameter,region}=input.pencil;
      if(!Array.isArray(base)||!Array.isArray(slopes)||base.length!==6||slopes.length!==6)
        throw new Error('参数族需要六组系数');
      pencil={base:base.map(v=>field(v,80)),slopes:slopes.map(v=>field(v,80)),parameter:field(parameter,80)};
      if(region!==undefined){
        if(typeof region!=='string'||!Object.hasOwn(centerRegions,region))throw new Error('未知四面体中心条件');
        pencil.region=region as MetricPencil['region'];
      }
    }
    return {format,version:1,name,kind,input:{
      mode,family:family as Family,values:values.map(v=>field(v,96)),source:field(input.source,mathLimits.researchTarget),
      ...(pencil?{pencil}:{}),
      ...(input.origin!==undefined?{origin:field(input.origin,300)}:{})
    }};
  }
  if(kind!=='research')throw new Error('未知研究类型');
  record(input,['mode','source','variables','target','count','seed','domain','probe','origins','metric','geometry']);
  const {mode,seed,count}=input;
  if(typeof mode!=='string'||!Object.hasOwn(examples,mode))throw new Error('未知研究方法');
  const source=field(input.source,mathLimits.researchSource,true),variables=field(input.variables,360);
  const ring=new Ring(variables.trim().split(/[,\s]+/));
  if(source.split(/[;\n]/).filter(s=>s.trim()).length>(mode==='relations'?100:16))
    throw new Error('研究输入行数超出预算');
  const query:ResearchInput={mode:mode as StudyMode,source,variables};
  if(input.domain!==undefined){
    if(input.domain!=='real'||!['verify','conditions','search','real'].includes(mode))throw new Error('研究数域无效');
    query.domain='real';
  }
  if(input.target!==undefined){
    if(mode!=='verify'&&mode!=='conditions')throw new Error('此研究方法没有待证关系');
    query.target=field(input.target,mathLimits.researchTarget);
  }
  if(input.probe!==undefined){
    if(mode!=='locus'&&mode!=='envelope')throw new Error('此研究方法不接受待查坐标');
    query.probe=field(input.probe,mathLimits.researchTarget);
  }
  if(count!==undefined){
    if(typeof count!=='number'||!Number.isSafeInteger(count)||count<0||count>64)throw new Error('研究序号无效');
    query.count=count;
  }
  if(seed!==undefined){
    if(typeof seed!=='number'||!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw new Error('随机种子无效');
    query.seed=seed;
  }
  if(input.metric!==undefined){
    const linked=validate({kind:'metric',format,version:1,input:input.metric,name});
    if(linked.kind==='metric')query.metric=linked.input;
  }
  if(input.geometry!==undefined){
    record(input.geometry,['title','assumptions','steps']);
    const {title,assumptions,steps}=input.geometry;
    if(!Array.isArray(assumptions)||assumptions.length>12||!Array.isArray(steps)||steps.length>24)
      throw new Error('构造说明超出预算');
    query.geometry={title:field(title,160),assumptions:assumptions.map(v=>field(v,300)),steps:steps.map(v=>field(v,mathLimits.researchTarget))};
  }
  if(input.origins!==undefined){
    if(!Array.isArray(input.origins)||input.origins.length>18)throw new Error('快照来源过多');
    const sourceCount=source.split(/[;\n]/).filter(s=>s.trim()).length;
    query.origins=input.origins.map((item:unknown):Origin=>{
      record(item,['label','part','variables','first','last']);
      const {part,first,last}=item;
      if(part!=='source'&&part!=='target'&&part!=='probe'||!query[part]||
        !Array.isArray(item.variables)||!item.variables.length||item.variables.length>10||
        item.variables.some(v=>typeof v!=='string'||!ring.names.includes(v))||
        new Set(item.variables).size!==item.variables.length)throw new Error('无效的快照变量来源');
      const note:Origin={label:entryName(item.label),part,variables:item.variables};
      if(part==='source'){
        if(typeof first!=='number'||typeof last!=='number'||!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||
          first<1||last<first||last>sourceCount)throw new Error('无效的快照条件范围');
        return {...note,first,last};
      }
      if(first!==undefined||last!==undefined)throw new Error('此来源不能附带条件范围');
      return note;
    });
  }
  return {format,version:1,name,kind,input:query};
}

// JSON.parse accepts a later value for a repeated property. Reject
// ambiguous premises and branch choices, including escaped spellings.
// The syntax is already validated, so only keys and object scope matter.
function uniqueKeys(text:string){
  const scopes:Set<string>[]=[];
  for(let i=0;i<text.length;i++){
    if(text[i]==='{')scopes.push(new Set());
    else if(text[i]==='}')scopes.pop();
    else if(text[i]==='"'){
      const start=i;
      while(++i<text.length&&text[i]!=='"')if(text[i]==='\\')i++;
      let next=i+1;
      while(next<text.length&&/\s/.test(text[next]))next++;
      if(text[next]!==':')continue;
      const key:string=JSON.parse(text.slice(start,i+1));
      const current=scopes.at(-1)!;
      if(current.has(key))throw new Error('研究文件包含重复字段');
      current.add(key);
    }
  }
}
// Only inputs cross this boundary. Poles, feasibility, and formulas for
// plotting always come from the current computation.
export function readStudy(text:string){
  if(text.length>studyBytes||new TextEncoder().encode(text).length>studyBytes)throw new Error('研究文件超过 2 MiB');
  let raw:unknown;
  try{raw=JSON.parse(text);}catch{throw new Error('研究文件不是有效的 JSON');}
  uniqueKeys(text);
  return validate(raw);
}
export function encodeStudy(name:string,data:StudyData){
  const text=JSON.stringify(validate({...data,format,version:1,name}),null,2);
  if(new TextEncoder().encode(text).length>studyBytes)throw new Error('研究文件超过 2 MiB');
  return text;
}
export function studyFilename(name:string){
  return 'Study-'+entryName(name).replace(/[\\/:*?"<>|]/g,'_')+'.rglstudy';
}
const keyFor=(kind:StudyData['kind'],name:string)=>prefix+kind+'.'+entryName(name);
export function listStudies(storage:StoragePort,kind:StudyData['kind']){
  const keys:string[]=[],start=prefix+kind+'.';
  for(let i=0;i<storage.length;i++){
    const key=storage.key(i);
    if(key?.startsWith(start)){
      const n=key.slice(start.length);
      try{if(entryName(n)===n)keys.push(n);}catch{/* Ignore invalid keys written outside this editor. */}
    }
  }
  return keys.sort();
}
export function loadStudy(storage:StoragePort,kind:StudyData['kind'],name:string){
  const text=storage.getItem(keyFor(kind,name));
  if(text===null)throw new Error('本机条目已移除, 请刷新列表');
  const entry=readStudy(text);
  if(entry.kind!==kind||entry.name!==name)throw new Error('本机条目名称或类型不一致');
  return {entry,text};
}
// A stale tab must never silently replace edits from another tab.
export function writeStudy(storage:StoragePort,text:string,expected:string|null=null){
  const {kind,name}=readStudy(text),key=keyFor(kind,name);
  if(storage.getItem(key)!==expected)throw new Error(expected===null?'已有同名条目, 请另取名称或先打开该条目':'本机条目已变化, 请重新打开或另存');
  storage.setItem(key,text);
}
export function deleteStudy(storage:StoragePort,kind:StudyData['kind'],name:string,expected:string){
  const key=keyFor(kind,name);
  if(storage.getItem(key)!==expected)throw new Error('本机条目已变化, 请重新打开');
  storage.removeItem(key);
}
