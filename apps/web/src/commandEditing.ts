import {overloadsFor,type Completion} from './commandCatalog.ts';
import type {MathDraft} from './MathInput.tsx';

export type CommandLine={text:string;line:number;column:number;offset:number};
export type Diagnostic={line:number;column:number;offset:number;length:number;message:string};

// Textarea selections are UTF-16 offsets. Keep the original offsets even when
// executing only the selection, including the first line's indentation.
export function commandLines(source:string,start=0,end=source.length):CommandLine[]{
  if(start===end){
    start=source.lastIndexOf('\n',start-1)+1;
    const next=source.indexOf('\n',end);
    end=next<0?source.length:next;
  }
  const before=source.slice(0,start);
  let line=before.split('\n').length,column=start-before.lastIndexOf('\n'),offset=start;
  const lines:CommandLine[]=[];
  for(const raw of source.slice(start,end).split('\n')){
    const text=raw.trim(),indent=raw.length-raw.trimStart().length;
    if(text&&!text.startsWith('//')&&!text.startsWith('#'))lines.push({line,column:column+indent,offset:offset+indent,text});
    offset+=raw.length+1;line++;column=1;
  }
  return lines;
}

export function diagnose({line,column,offset,text}:CommandLine,problem:unknown):Diagnostic{
  const message=problem instanceof Error?problem.message:String(problem);
  const at=(start:number,length:number)=>({line,column:column+start,offset:offset+start,length,message});
  const braces:number[]=[];
  const match:Record<string,string>={')':'(',']':'[','}':'{'};
  for(let i=0;i<text.length;i++){
    if('([{'.includes(text[i]))braces.push(i);
    if(match[text[i]]&&text[braces.pop()??-1]!==match[text[i]])return at(i,1);
  }
  if(braces.length)return at(braces.at(-1)!,1);
  const gap=/[(,]\s*(?=,)|,\s*(?=\))/.exec(text);
  if(gap)return at(gap.index+gap[0].length,1);
  // Most lookup errors include the missing object or command verbatim.
  const names:readonly string[]=message.match(/[a-zA-Z_][\w.]*/g)??[];
  for(const token of text.matchAll(/[a-zA-Z_][\w.]*/g)){
    if(names.includes(token[0]))return at(token.index,token[0].length);
  }
  // Some domain errors refer to a construction as a whole.
  return at(0,text.length);
}
export function describeError(d:Diagnostic){
  return '第 '+d.line+' 行, 第 '+d.column+' 列有误, '+d.message;
}

// Highlight only, without interpreting any expression or substituting values.
export function programTokens(source:string){
  const tokens:{text:string;kind:string}[]=[];
  const token=/^[ \t]*\/\/.*$|#.*$|"(?:\\.|[^"\\\n])*"|\b(?:import|as|del)\b|[\p{L}_][\p{L}\p{N}_.]*'*|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/gmu;
  let start=0;
  for(const match of source.matchAll(token)){
    const text=match[0],end=match.index+text.length;
    if(match.index>start)tokens.push({text:source.slice(start,match.index),kind:''});
    const kind=/^\s*(?:\/\/|#)/.test(text)?'comment':/^["\d.]/.test(text)?'literal':
      /^(?:import|as|del|for|in|def|return|if|elif|else|and|or|not|True|False)$/.test(text)||text.includes('.')||/^[ \t]*\(/.test(source.slice(end))?'command':'';
    tokens.push({text,kind});start=end;
  }
  if(start<source.length)tokens.push({text:source.slice(start),kind:''});
  return tokens;
}

export function remember(history:readonly MathDraft[],draft:MathDraft){
  if(!draft.value.trim()||history[0]?.value===draft.value&&history[0].format===draft.format)return history;
  return [draft,...history.slice(0,99)];
}
export const favoriteKey='projective3d.formulas.v1';
export function readFavorites(saved:string|null):MathDraft[]{
  try{
    const values:unknown=JSON.parse(saved??'[]');
    return Array.isArray(values)?values.filter(d=>d&&typeof d.value==='string'&&d.value.trim()&&['text','latex','source'].includes(d.format)):[];
  }catch{return [];}
}

type Call={name:string;slot:number};
// A second object click can replace the next example argument of a template.
export function nextArgument(source:string,position:number){
  const next=/^,\s*([\p{L}_][\p{L}\p{N}_{}]*'*)(?=\s*(?:,|\)|\\right\)))/u.exec(source.slice(position));
  if(!next)return;
  return {start:position+next[0].length-next[1].length,length:next[1].length};
}

// Unlike object picking, Tab may select an entire expression, matrix or
// numeric example. Never cross the end of an argument list or statement.
export function templateArgument(source:string,position:number,first=false){
  if(!first){
    if(source[position]!==',')return;
    const name=nextArgument(source,position);
    if(name&&!source.slice(position,name.start).includes('\n'))return name;
  }else if(source[position]!=='(')return;
  const start=position+1;
  let depth=0;
  for(let i=start;i<source.length;i++){
    const ch=source[i];
    if(ch==='\n')return;
    if(!depth&&(ch===','||ch===')')){
      const arg=source.slice(start,i).trim();
      if(arg)return {start:source.indexOf(arg,start),length:arg.length};
      return;
    }
    if('([{'.includes(ch))depth++;
    if(')]}'.includes(ch)&&--depth<0)return;
  }
}
// MathLive may serialize a previously edited operator in its roman typeface.
export function plainOperators(latex:string){
  return latex.replace(/\\operatorname\{\\mathrm\{([\w.]+)\}\}/g,'\\operatorname{$1}');
}
// MathLive omits the enclosing smart fence in a partial LaTeX range. Restore
// only the opening fences proven by the full expression, never guess an atom.
export function mathPrefix(source:string,partial:string,atBranchStart:boolean){
  let cursor=0;
  for(const ch of partial){
    while(source[cursor]!==ch&&source.startsWith('\\left(',cursor))cursor+=6;
    if(source[cursor]!==ch)return partial;
    cursor++;
  }
  if(atBranchStart&&source.startsWith('\\left(',cursor))cursor+=6;
  return source.slice(0,cursor);
}
function callText(source:string){
  return plainOperators(source).replace(/\\(?:operatorname|mathrm)\{([^}]+)\}/g,'$1').replace(/\\(?:left|right|mleft|mright)\b/g,'');
}
export function activeCall(before:string):Call|undefined{
  const call=unfinishedCall(callText(before));
  if(call)return {name:call.name,slot:call.slot};
}
function unfinishedCall(source:string){
  const stack:(Call&{open:number})[]=[];
  for(let i=0;i<source.length;i++){
    const ch=source[i];
    if('([{'.includes(ch)){
      const name=ch==='('?/[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?\s*$/.exec(source.slice(0,i))?.[0].trim():'';
      stack.push({name:name??'',slot:0,open:i});
    }else if(')]}'.includes(ch))stack.pop();
    else if(ch===','&&stack.length)stack[stack.length-1].slot++;
  }
  return stack.findLast(s=>s.name);
}

export function parameterHints(catalog:readonly Completion[],call:Call|undefined){
  if(!call)return [];
  return hintsFor(overloadsFor(catalog,call.name),call);
}

// Only the program editor has the text on both sides of the caret. Prefer
// the inserted example, then use arity once the current call is closed.
export function programHints(catalog:readonly Completion[],before:string,after:string){
  const source=callText(before);
  const call=unfinishedCall(source);
  if(!call)return {slot:0,hints:[]};
  const {slot}=call;
  const options=overloadsFor(catalog,call.name);
  const args=source.slice(call.open)+callText(after);
  let depth=0,count=1;
  for(let i=0;i<args.length;i++){
    if('([{'.includes(args[i]))depth++;
    else if(')]}'.includes(args[i]))depth--;
    else if(args[i]===','&&depth===1)count++;
    if(depth===0){
      const example=call.name+args.slice(0,i+1);
      const exact=options.filter(o=>o.template===example);
      if(exact.length)return {slot,hints:hintsFor(exact,call)};
      const hints=hintsFor(options,call).filter(h=>h.parameters.length===count||
        count>3&&h.parameters.length===3&&/^Polygon(?:Area)?$/i.test(call.name));
      return {slot,hints};
    }
  }
  return {slot,hints:hintsFor(options,call)};
}

function hintsFor(options:readonly Completion[],call:Call){
  const seen=new Set<string>(),hints:{label:string;parameters:string[];active:number}[]=[];
  for(const item of options){
    const paren=item.template.indexOf('(');
    const args=item.template.slice(paren+1,-1);
    const parameters:string[]=[];
    let depth=0,start=0;
    for(let i=0;i<=args.length;i++){
      if(i===args.length||!depth&&args[i]===','){
        parameters.push(item.parameters?.[parameters.length]||args.slice(start,i));
        start=i+1;
      }else if('([{'.includes(args[i]))depth++;
      else if(')]}'.includes(args[i]))depth--;
    }
    // Keep a single repeated slot even on a long boundary. The program
    // editor still reports the actual argument index from the parsed call.
    const active=parameters.length===3&&/^Polygon(?:Area)?$/i.test(call.name)?Math.min(call.slot,2):call.slot;
    const key=parameters.join(',');
    if(args&&parameters.length>active&&!seen.has(key)){
      seen.add(key);hints.push({label:item.label,parameters,active});
    }
  }
  return hints;
}
