import {nativePartKey,type ConstructionDefinition as Definition,type ConstructionResult} from '@projective3d/contracts';
import {memberDefinition,readableExpressions,resolveMember} from '@projective3d/basic';
import {referenceLimit,type PageText,type PageReference} from '@projective3d/document';
import {ExportMath} from './exportMath.ts';
import {formulaLatex} from './formulaMath.ts';
import {matrixValue,objectExports} from './objectExport.ts';

export const referenceLabels={name:'名称',value:'数值',coords:'坐标',weights:'重心坐标',formula:'公式',
  world:'世界矩阵',inverse:'世界逆变换矩阵'} as const;
export type ReferenceKind=keyof typeof referenceLabels;
const kinds=Object.keys(referenceLabels) as ReferenceKind[];
const fields=new Map(kinds.flatMap(k=>[[k,k],[referenceLabels[k],k]] as [string,ReferenceKind][]));
const template=new RegExp('\\x60[^\\x60\\n]+\\x60|\\{\\{('+[...fields.keys()].join('|')+'):([^{}\\r\\n]{1,128})\\}\\}','g');
type Token={index:number;raw:string;kind:ReferenceKind;key:string};
function tokens(source:string){
  const result:Token[]=[];
  for(const m of source.matchAll(template)){
    if(!m[1])continue; // Inline code is always literal.
    result.push({index:m.index,raw:m[0],kind:fields.get(m[1])!,key:m[2].trim()});
  }
  return result;
}
const cached=new WeakMap<PageText,Token[]>();
function parsed(note:PageText){
  const found=cached.get(note);
  if(found)return found;
  const input=tokens(note.markdown);
  cached.set(note,input);return input;
}
export type TextContext={
  definitions:readonly Definition[];results:ReadonlyMap<string,ConstructionResult>;names:ReadonlyMap<string,string>;
  byId:ReadonlyMap<string,Definition>;byName:ReadonlyMap<string,string|undefined>;precision:number;
};
export function textContext(definitions:readonly Definition[],results:ReadonlyMap<string,ConstructionResult>,
  names:ReadonlyMap<string,string>,precision=8):TextContext{
  // Drawings without references do not need a new index on every drag.
  let byId:Map<string,Definition>|undefined,byName:Map<string,string|undefined>|undefined;
  return {definitions,results,names,precision,
    get byId(){return byId??=new Map(definitions.map(d=>[d.id,d]));},
    get byName(){
      if(byName)return byName;
      byName=new Map();
      for(const d of definitions){
        if(d.internal)continue;
        for(const name of [d.name,names.get(d.id)]){
          if(name)byName.set(name,byName.has(name)&&byName.get(name)!==d.id?undefined:d.id);
        }
      }
      return byName;
    }
  };
}
export function textTitle(t:PageText,notes:readonly PageText[]){
  if(t.name)return t.name;
  const taken=new Set(notes.map(n=>n.name));
  let n=0;
  for(const note of notes){
    if(note.name)continue;
    while(taken.has('文本 '+(++n))){}
    if(note.id===t.id)break;
  }
  return '文本 '+n;
}
export function nextTitle(notes:readonly PageText[]){
  const used=new Set(notes.map(t=>textTitle(t,notes)));
  let n=1;while(used.has('文本 '+n))n++;
  return '文本 '+n;
}
export function referenceKinds(d:Definition,result?:ConstructionResult){
  const answer:ReferenceKind[]=['name'];
  if(d.kind==='scalar')answer.push('value');
  if(['point','vector','line','segment','plane','triangle','polygon','tetrahedron'].includes(d.kind))answer.push('coords');
  if(result?.status==='valid'&&(result.value.affineWeights||result.value.triangleWeights))answer.push('weights');
  answer.push('formula');
  if(d.kind==='projectiveMap')answer.push('world','inverse');
  return answer;
}
// Resolve spellings only when authoring a template. Retain previous bindings
// even if their targets are now missing or another object has the same name.
export function bindReferences(markdown:string,previous:readonly PageReference[]|undefined,context:TextContext){
  const old=new Map(previous?.map(r=>[r.key,r.id]));
  const bindings:PageReference[]=[];
  const missing:string[]=[];
  const keys=new Set<string>();
  for(const {key,kind} of tokens(markdown)){
    if(keys.has(key))continue;
    keys.add(key);
    let id=old.get(key)??context.byName.get(key);
    if(!id&&!context.byName.has(key)&&key.includes('.')){
      const [name,...path]=key.split('.');
      const host=context.byId.get(context.byName.get(name)??'');
      if(host){
        // Exact spellings and ambiguous names were handled above. Only
        // resolve the structural path relative to this unique host.
        const {actual,member}=resolveMember(name,path.join('.'),context.definitions,new Map([[name,host]]));
        id=actual?.id??(kind==='name'&&member?host.id:undefined);
      }
    }
    if(id&&key)bindings.push({key,id});
    else missing.push(key||'空名称');
  }
  return {bindings,missing,error:keys.size>referenceLimit?'每段文本最多引用 '+referenceLimit+' 个对象':
    missing.length?'找不到唯一的对象 '+missing[0]:undefined};
}
export function insertionFor(d:Definition,kind:ReferenceKind,references:readonly PageReference[]|undefined,context:TextContext){
  const raw=(context.names.get(d.id)??d.name).trim();
  const fallback=!raw||raw.length>128||/[{}$*\\\x60\u0000-\u001f\u007f]|__/.test(raw)||context.byName.get(raw)!==d.id;
  const base=fallback?'obj':raw;
  const existing=new Map(references?.map(r=>[r.key,r.id]));
  let key=base,n=0;
  while((existing.has(key)&&existing.get(key)!==d.id)||
    (context.byName.has(key)&&context.byName.get(key)!==d.id)){
    key=base.slice(0,118)+'_'+(++n);
  }
  return {token:'{{'+kind+':'+key+'}}',binding:{key,id:d.id}};
}

type Field={latex:string;issue?:string};
// Resolved fragments never enter the document. The typesetter substitutes
// them AFTER parsing Markdown so generated names cannot inject new markup.
export type DisplayText=PageText&{
  fragments?:Readonly<Record<string,string>>;
  refIds?:Readonly<Record<string,string>>;
};
export type TextView={note:DisplayText;issues:readonly string[]};
function problem(issue:string):Field{return {latex:new ExportMath(true).text(issue),issue};}
function field(kind:ReferenceKind,key:string,id:string|undefined,c:TextContext):Field{
  if(!id)return problem(key+' 未绑定');
  const d=c.byId.get(id);
  if(!d)return problem(key+' 已删除');
  const title=c.names.get(id)??d.name,m=new ExportMath(true);
  const path=key.split('.').slice(1);
  if(path.length&&memberDefinition(d,path.join('.'))){
    if(kind!=='name')return problem(key+' 请先创建具名对象');
    return {latex:[title,...path].map(part=>m.identifier(part)).join('.')};
  }
  if(kind==='name')return {latex:title.includes('.')&&nativePartKey(d)?
    title.split('.').map(part=>m.identifier(part)).join('.'):m.identifier(title)};
  const r=c.results.get(id);
  if(!r)return problem(title+' 计算中');
  if(r.status!=='valid')return problem(title+(r.status==='unsupported'?' 暂不支持':r.status==='blocked'?' 上游未定义':' 未定义'));
  const v=r.value;
  if(kind==='formula'&&d.kind==='scalar'&&d.tool.package==='projective3d.basic'&&
      (d.tool.name==='Scalar'||d.tool.name==='LinearScalar')&&d.parameters.expressions?.length===1&&
      !v.symbolic&&!v.symbolicComplex&&!v.algebra){
    // Use the same original expression as the property editor. Never treat a
    // geometry name with TeX control characters as authored LaTeX.
    const [source]=readableExpressions(d,c.definitions,0)!;
    const latex=!/[\\$%#&{}~]/.test(source)&&formulaLatex(source);
    if(latex)return {latex};
  }
  if(kind==='world'||kind==='inverse'){
    const matrix=v.projectiveMap?.[kind];
    return matrix?{latex:m.format('',[matrixValue(m,matrix)])}:problem(title+' 无'+referenceLabels[kind]);
  }
  if(kind==='weights'){
    const weights=v.affineWeights??v.triangleWeights;
    if(!weights)return problem(title+' 无重心坐标');
    return {latex:m.format('',[m.tuple(weights,!v.affineWeights)])};
  }
  if(kind==='coords'&&d.kind==='plane'&&v.coordinates&&!v.approximate)
    return {latex:m.format('',[m.tuple(v.coordinates)])};
  if(!referenceKinds(d,r).includes(kind))return problem(title+' 无'+referenceLabels[kind]);
  const first=objectExports(d,r,c.definitions,c.precision)[0];
  if(!first)return problem(title+' 无'+referenceLabels[kind]);
  try{return {latex:first.render(true,true)};}
  catch{return problem(title+' 公式无法展开');}
}
export function resolveText(note:PageText,c:TextContext):TextView{
  // v1 files containing literal braces but no reference table stay static.
  if(!note.references)return {note,issues:[]};
  const ids=new Map(note.references.map(r=>[r.key,r.id]));
  const fragments:Record<string,string>={},refIds:Record<string,string>={},issues=new Set<string>();
  for(const {raw,key,kind} of parsed(note)){
    if(Object.hasOwn(fragments,raw))continue;
    const id=ids.get(key);
    const result=field(kind,key,id,c);
    const value=result.latex.length>4096?problem(key+' 公式过长'):result;
    fragments[raw]=value.latex;
    if(id&&c.byId.has(id))refIds[raw]=id;
    if(value.issue)issues.add(value.issue);
  }
  return {note:{...note,fragments,...(Object.keys(refIds).length&&{refIds})},issues:[...issues]};
}
export function displayText(note:DisplayText){
  const {fragments}=note;
  if(!fragments)return note.markdown;
  return note.markdown.replace(template,s=>fragments[s]??s);
}
export type TextSegment={readonly text:string;readonly refId?:string};
export function displaySegments(note:DisplayText):readonly TextSegment[]{
  const {fragments,refIds}=note;
  if(!fragments)return [{text:note.markdown}];
  const out:TextSegment[]=[];
  let from=0;
  for(const {raw,index} of parsed(note)){
    if(!Object.hasOwn(fragments,raw))continue;
    if(index>from)out.push({text:note.markdown.slice(from,index)});
    const id=refIds?.[raw];
    out.push({text:fragments[raw],...(id&&{refId:id})});
    from=index+raw.length;
  }
  if(from<note.markdown.length)out.push({text:note.markdown.slice(from)});
  return out.length?out:[{text:''}];
}
type Span={content:string;math?:boolean;code?:boolean;refId?:string;refIds?:readonly string[]};
export function referenceSpans<S extends Span>(span:S,fragments:DisplayText['fragments'],refIds?:DisplayText['refIds']):S[]{
  if(!fragments||span.code||!span.content.includes('{{'))return [span];
  if(span.math){
    const refs:string[]=[];
    const content=span.content.replace(template,(raw,label,_key,index)=>{
      const value=fragments[raw];
      if(value===undefined)return raw;
      const id=refIds?.[raw];
      if(id)refs.push(id);
      // MathLive defers punctuation spacing past a grouped atom. Emit names
      // directly after a comma when the next token cannot extend the name.
      const next=span.content[index+raw.length];
      if(fields.get(label)==='name'&&span.content[index-1]===','&&(!next||/[\s,;.)\]}]/.test(next)))return value;
      return '{'+value+'}';
    });
    return [{...span,content,...(refs.length===1?{refId:refs[0]}:refs.length>1?{refId:refs[0],refIds:refs}:{})}];
  }
  const out:S[]=[];
  let from=0;
  for(const {raw,index} of tokens(span.content)){
    if(!Object.hasOwn(fragments,raw))continue;
    if(index>from)out.push({...span,content:span.content.slice(from,index)});
    const id=refIds?.[raw];
    out.push({...span,content:fragments[raw],math:true,...(id&&{refId:id})});
    from=index+raw.length;
  }
  if(from<span.content.length)out.push({...span,content:span.content.slice(from)});
  return out;
}
