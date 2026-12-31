import {characterLimit,readPageTexts,referenceLimit,type PageText} from '@projective3d/document';
import type {GgbTag} from './geogebraFile.ts';

const mathCommands=new Set((
  'frac sqrt cdot times div pm mp cap cup triangle angle bot perp parallel in notin subset emptyset '+
  'le ge leq geq ne neq equiv approx sim cong sum prod pi Sigma Pi Omega alpha beta gamma delta theta '+
  'lambda mu nu sigma phi varphi omega partial infty cos sin tan log ln vec overline overrightarrow '+
  'widehat widetilde hat bar mathrm mathbf mathcal mathit mathbb text left right langle rangle odot circ '+
  'Leftarrow Rightarrow Leftrightarrow Longleftrightarrow rightarrow leftarrow to iff implies'
).split(' '));
const unsupported=()=>new Error('暂不支持此文本公式或引用');
const literal=(text:string)=>text.replace(/[$*_\x60\\]/g,'\\$&');

function checkMath(run:string){
  if(run.length>512||/[$%&#\x60~]|\\(?![a-zA-Z{}])|\^\^/.test(run))throw unsupported();
  for(const match of run.matchAll(/\\([a-zA-Z]+)/g))if(!mathCommands.has(match[1]))throw unsupported();
}

// Keep row breaks inside tables out of the surrounding paragraph splitter.
// Accept only rectangular data with a fixed column grammar. MathLive cannot
// render \hline, so import the cell contents and alignment without table rules.
function table(name:string,body:string){
  if(body.length>4000)throw unsupported();
  let alignment='';
  if(name==='array'){
    const prefix=/^\s*\{([lcr| ]{1,48})\}/.exec(body);
    if(!prefix)throw unsupported();
    alignment=prefix[1].replace(/[| ]/g,'');
    if(!alignment)throw unsupported();
    body=body.slice(prefix[0].length);
  }
  const rows=body.split('\\\\').map(s=>s.trim().replace(/^\\hline(?![a-zA-Z])\s*/,''));
  if(rows.at(-1)==='')rows.pop();
  const columns=alignment.length||rows[0]?.split('&').length;
  if(!rows.length||rows.length>32||columns>16||rows.length*columns>256)throw unsupported();
  for(const row of rows){
    const cells=row.split('&');
    if(!row||cells.length!==columns||row.startsWith('['))throw unsupported();
    for(const cell of cells){
      checkMath(cell);
      let depth=0;
      for(const c of cell.replace(/\\[{}]/g,'')){
        if(c==='{')depth++;
        if(c==='}')depth--;
        if(depth<0||depth>12)throw unsupported();
      }
      if(depth)throw unsupported();
    }
  }
  return '\\begin{'+name+'}'+(alignment?'{'+alignment+'}':'')+rows.join('\\\\')+'\\end{'+name+'}';
}

// GeoGebra mixes prose and bare TeX on the same line. Only bounded, checked
// math runs get Markdown delimiters. Keep Chinese prose outside the formula.
function latexLine(line:string,tables:string[]){
  let start=0,depth=0,result='';
  function flush(end:number){
    const run=line.slice(start,end).replace(/\\infin(?![a-zA-Z])/g,'\\infty');
    if(!/[\\^_=\x01]/.test(run)){result+=literal(run);return;}
    checkMath(run);
    const expanded=run.replace(/\x01(\d+)\x02/g,(_,i)=>tables[Number(i)]);
    if(expanded.length>4096)throw unsupported();
    result+='$'+expanded+'$';
  }
  for(let i=0;i<line.length;i++){
    const ch=line[i];
    if(ch==='\\'&&/[{}]/.test(line.charAt(i+1))){i++;continue;}
    if(ch==='{')depth++;
    if(ch==='}')depth--;
    if(depth<0||depth>12)throw unsupported();
    if(!depth&&ch.charCodeAt(0)>127){
      flush(i);
      result+=ch;
      start=i+1;
    }
  }
  if(depth)throw unsupported();
  flush(line.length);
  return result;
}

type ResolveText=(sourceLabel:string)=>{label:string;kind:string}|undefined;

// Parse concatenation only. Two bare operands constitute arithmetic, not text.
// The caller resolves file-local labels. Staging replaces those aliases with
// accepted definition IDs before any text may enter the live drawing.
function concatenate(raw:string,resolve?:ResolveText){
  const references=new Map<string,string>(),tokens:string[]=[];
  const atom=/([\p{L}_][\p{L}\p{N}_'′{}]{0,63})/uy;
  let pos=0;
  function spaces(){while(/\s/.test(raw.charAt(pos)))pos++;}
  function label(){
    spaces();
    atom.lastIndex=pos;
    const hit=atom.exec(raw);
    if(!hit)throw unsupported();
    pos=atom.lastIndex;
    spaces();
    return hit[0];
  }
  function term(depth:number):{value:string;text:boolean}{
    spaces();
    if(raw[pos]==='"'){
      const end=raw.indexOf('"',++pos);
      if(end<0)throw unsupported();
      const value=raw.slice(pos,end);
      pos=end+1;
      return {value,text:true};
    }
    if(raw[pos]==='('){
      pos++;
      const group=expression(depth+1);
      if(raw[pos++]!==')')throw unsupported();
      return group;
    }
    if(!resolve||tokens.length>=referenceLimit)throw unsupported();
    let name=label(),form='';
    if(raw[pos]==='('||raw[pos]==='['){
      if(name!=='Name'&&name!=='FormulaText')throw unsupported();
      form=name;
      const close=raw[pos++]==='('?')':']';
      name=label();
      if(raw[pos++]!==close)throw unsupported();
    }
    const ref=resolve(name);
    if(!ref)throw new Error('文本引用的源对象不可用');
    const field=form==='Name'?'name':form==='FormulaText'?'formula':
      ['数值','常数','长度'].includes(ref.kind)?'value':['点','向量'].includes(ref.kind)?'coords':undefined;
    if(!field)throw unsupported();
    const key=references.get(ref.label)??'ref'+(references.size+1);
    references.set(ref.label,key);
    const token=tokens.push('{{'+field+':'+key+'}}')-1;
    return {value:'\x03'+token+'\x04',text:!!form};
  }
  function expression(depth:number){
    if(depth>12)throw unsupported();
    let result=term(depth);
    spaces();
    while(raw[pos]==='+'){
      pos++;
      const next=term(depth);
      if(!result.text&&!next.text)throw unsupported();
      result={value:result.value+next.value,text:true};
      spaces();
    }
    return result;
  }
  const result=expression(0);
  if(pos!==raw.length||!result.text)throw unsupported();
  return {source:result.value,tokens,references:Array.from(references,([id,key])=>({id,key}))};
}

function content(expression:GgbTag|undefined,latex:boolean,resolve?:ResolveText){
  const raw=expression?.attrs.exp?.trim();
  if(!raw||raw.length>characterLimit+2||/[\x00-\x08\x0b-\x1f\x7f]/.test(raw))throw unsupported();
  const {source,tokens,references}=concatenate(raw.replace(/\r\n?/g,'\n'),resolve);
  // Only generated tokens may bind. Check after joining adjacent literals.
  if(/\{\{[^{}\n]*:|\\\[/.test(source)||tokens.length&&source.includes('\x60'))throw unsupported();
  const tables:string[]=[];
  const environment=/\\begin\{(array|[pbvV]?matrix)\}([\s\S]*?)\\end\{\1\}/g;
  const markdown=latex?source.replace(/\u00a0/g,' ').replace(environment,(_,name,body)=>{
    if(tables.length>=32)throw unsupported();
    return '\x01'+(tables.push(table(name,body))-1)+'\x02';
  }).replace(/\n?\\\\/g,'\n').split('\n').map(line=>latexLine(line,tables)).join('\n').trim():literal(source);
  return {markdown:markdown.replace(/\x03(\d+)\x04/g,(_,index)=>tokens[Number(index)]),
    ...references.length&&{references}};
}

function color(tag:GgbTag){
  const channels=['r','g','b'].map(k=>Number(tag.attrs[k]));
  if(channels.some(c=>!Number.isInteger(c)||c<0||c>255))throw new Error('文字颜色无效');
  return '#'+channels.map(c=>c.toString(16).padStart(2,'0')).join('');
}
const clamp=(x:number,max:number)=>Math.min(max,Math.max(0,x));

export function ggbPageText(element:GgbTag,expression:GgbTag|undefined,index=0,screen?:Record<string,string>,resolve?:ResolveText):PageText{
  const child=(name:string)=>element.children.find(t=>t.name===name);
  const name=element.attrs.label,anchor=child('startPoint');
  if(element.attrs.type!=='text'||!name||expression?.attrs.label!==name||child('condition')||
    anchor&&(!['x','y','z'].every(k=>Number.isFinite(Number(anchor.attrs[k])))||anchor.attrs.exp!==undefined))
    throw new Error('暂不支持条件显示或附着文字');
  const text=content(expression,child('isLaTeX')?.attrs.val==='true',resolve);
  const font=child('font')?.attrs,show=child('show')?.attrs.object,style=Number(font?.style??0);
  const ink=child('objColor'),paper=child('bgColor'),location=child('absoluteScreenLocation')?.attrs;
  // Page coordinates are relative. Leave enough width for wrapping, including
  // when the original window size is absent or the anchor lies off screen.
  const x=location?clamp(Number(location.x)/(Number(screen?.width)||1920),.63):.07;
  const y=location?clamp(Number(location.y)/(Number(screen?.height)||1080),.85):.08+.08*(index%8);
  return readPageTexts([{
    id:crypto.randomUUID(),name,...text,visible:show!=='false',
    x,y,width:Math.min(.46,.98-x),align:'left',lineHeight:1.5,
    family:font?.serif==='true'?'serif':'sans',size:Math.max(8,clamp(16*Number(font?.sizeM??1),96)),
    bold:!!(style&1),italic:!!(style&2),color:ink?color(ink):'#000000',
    ...paper&&paper.attrs.alpha!=='0'&&{background:color(paper)}
  }])[0];
}
