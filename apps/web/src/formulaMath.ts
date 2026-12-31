import {convertLatexToMarkup,convertLatexToMathMl} from 'mathlive';
import {rootText} from './isolatedRoot.ts';

const greek=/^(?:theta|alpha|pi|lambda|beta|gamma|delta|phi|omega)$/;
export const namedSymbol=(word:string)=>greek.test(word);

// Separate prose names before inferring mathematics. Otherwise ASCII tokenization
// splits Plücker at ü and treats the hyphen in Simson-Wallace as subtraction.
const inlineToken=/\$[^$\n]+\$|[()]|(?<![\p{Script=Latin}\p{M}\d_.])(?:(?:de|van|von) )?\p{Lu}\p{Ll}[\p{Script=Latin}\p{M}]+(?:[-‐‑–—][\p{Script=Latin}\p{M}]+)*(?![\p{Script=Latin}\p{M}\d_]|\.\p{Script=Latin})/gu;
const implicitMath=/[A-Za-z0-9α-ωπ√∠⟨(][A-Za-z0-9α-ωπ√⟨⟩₀-₉⁰¹²³⁴⁵⁶⁷⁸⁹_^{}+*\/:=.,() −-]*/g;

export function mathTextRuns(text:string){
  if(text.includes('alg('))text=rootText(text);
  const runs:(string|{math:string})[]=[];
  let from=0;
  function formula(start:number,math:string,end:number){
    if(start>from)runs.push(text.slice(from,start));
    runs.push({math});
    from=end;
  }
  function infer(offset:number,end:number){
    for(const match of text.slice(offset,end).matchAll(implicitMath)){
      const run=match[0].replace(/[ ,.:]+$/,'');
      if(!run||run==='('||/^[A-Za-z]{3,}$/.test(run)&&!namedSymbol(run))continue;
      const start=offset+match.index;
      formula(start,run,start+run.length);
    }
  }
  let offset=0,argumentDepth=0;
  for(const match of text.matchAll(inlineToken)){
    const token=match[0],start=match.index,end=start+token.length,explicit=token.startsWith('$');
    if(token==='('){
      if(argumentDepth||/[A-Za-z0-9_]/.test(text.charAt(start-1)))argumentDepth++;
      continue;
    }
    if(token===')'){if(argumentDepth)argumentDepth--;continue;}
    if(!explicit){
      // Preserve command names, nested operands and identifiers in expressions.
      if(argumentDepth||text[end]==='('&&!/\p{Script=Han}/u.test(text.charAt(end+1)))continue;
      if(/^[A-Za-z]+$/.test(token)&&(/[=+*/^_−-]$/.test(text.slice(offset,start).trimEnd())||
        /^[=+*/^_−-]/.test(text.slice(end).trimStart())))continue;
    }
    infer(offset,start);
    if(explicit)formula(start,token.slice(1,-1),end);
    offset=end;
  }
  infer(offset,text.length);
  if(from<text.length)runs.push(text.slice(from));
  return runs;
}

// Adapt the kernel's printed notation without imposing AsciiMath's precedence
// on it (especially slashes inside tuples, literal subscripts and root names).
// This only produces TeX. Glyphs, spacing and scripts are laid out by MathLive.
export function formulaLatex(source:string):string|undefined{
  if(!source||source.length>1500)return;
  if(source.includes('\\'))return source;
  if(/\p{Script=Han}/u.test(source))return;
  // ETC numbers, opposite vertices and disambiguators share one TeX
  // subscript. Preserve the plain identifier in commands and references.
  const indexed=/^([A-Z][A-Za-z0-9]*)_([A-Za-z0-9]+(?:_[A-Za-z0-9]+)*)('*)$/.exec(source);
  if(indexed&&!namedSymbol(indexed[2]))return indexed[1]+'_{'+indexed[2].replaceAll('_',',')+'}'+indexed[3];
  const s=(source.includes('alg(')?rootText(source):source)
    .replace(/[₀-₉]+/g,a=>'_'+[...a].map(c=>'₀₁₂₃₄₅₆₇₈₉'.indexOf(c)).join(''))
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g,a=>'^'+[...a].map(c=>'⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(c)).join(''))
    .replace(/([_^])\{(-?[a-zA-Z0-9]+)\}/g,'$1$2');
  const tokens=s.match(/\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|[a-zA-Zα-ωπ]+|\S/gu)??[];
  let i=0;
  function atom(depth:number):string{
    if(depth>48||i>=tokens.length)throw Error();
    const t=tokens[i++];
    if(t==='(')return '\\left('+row(depth+1)+'\\right)';
    if((t==='sqrt'||t==='√')&&tokens[i]==='('){i++;return '\\sqrt{'+row(depth+1)+'}';}
    if(greek.test(t))return '\\'+t+' ';
    const greekIndex=/^(theta|alpha|beta|gamma)([A-D]{1,3})$/.exec(t);
    if(greekIndex)return '\\'+greekIndex[1]+' '+greekIndex[2];
    if(/^(sin|cos|tan|log|ln|exp|abs|or)$/.test(t)||t.length>1&&/^[a-zA-Z]+$/.test(t)&&tokens[i]==='(')
      return '\\operatorname{'+t+'}';
    if(/^[{}$%&#~_^)\\]$/.test(t))throw Error();
    if(t==='*'||t==='·')return '\\cdot ';
    if(t==='′')return "'";
    return t==='−'?'-':t;
  }
  function term(depth:number){
    let base=atom(depth);
    while(tokens[i]==='_'||tokens[i]==='^'){
      const sign=tokens[i++];
      const negative=tokens[i]==='-'||tokens[i]==='−';
      if(negative)i++;
      base+=sign+'{'+(negative?'-':'')+atom(depth)+'}';
    }
    return base;
  }
  function row(depth:number):string{
    let out='';
    while(i<tokens.length&&tokens[i]!==')'){
      let value=term(depth);
      while(tokens[i]==='/'){
        i++;
        const negative=tokens[i]==='-'||tokens[i]==='−';
        if(negative)i++;
        value='\\frac{'+value+'}{'+(negative?'-':'')+term(depth)+'}';
      }
      out+=value;
    }
    if(depth>0&&tokens[i++]!==')')throw Error();
    return out;
  }
  try{const result=row(0);if(i===tokens.length)return result;}catch{/* Render unknown notation literally. */}
}

// Never copy document-provided HTML, attributes, links, CSS URLs or IDs into
// the application. Parse the renderer output in an inert template. Only its
// layout spans and fixed SVG strokes for stretchy accents are needed.
function sanitize(template:HTMLTemplateElement){
  const layout=/^(?:(?:height|width|top|bottom|left|right|vertical-align|margin(?:-left|-right|-top|-bottom)?|min-width|max-width|padding(?:-left|-right)?|font-size):\s*-?[\d.]+(?:em|px|%)?|display:inline-block|position:relative|text-align:(?:left|right|center))$/;
  for(const node of template.content.querySelectorAll('*')){
    if(!['span','svg','path'].includes(node.localName))return false;
    for(const {name,value} of Array.from(node.attributes)){
      if(name==='class'&&value.split(/\s+/).every(c=>/^(ML__[\w-]+|[lu]cGreek|slice-\d-of-\d|(?:over|under)line(?:-line)?|style-wrap)$/.test(c)))continue;
      if(name==='style'&&value.split(';').every(s=>!s.trim()||layout.test(s.trim())))continue;
      if(node.localName==='svg'&&(
        (name==='width'||name==='height')&&/^[\d.]+em$/.test(value)||
        name==='viewBox'&&/^[\d. -]+$/.test(value)||
        name==='preserveAspectRatio'&&/^(?:none|x(Min|Mid|Max)Y(Min|Mid|Max)( slice)?)$/.test(value)))continue;
      if(node.localName==='path'&&(name==='fill'&&value.toLowerCase()==='currentcolor'||name==='d'&&/^[\d.,\s+\-aAcChHlLmMqQsStTvVzZ]+$/.test(value)))continue;
      node.removeAttribute(name);
    }
  }
  return true;
}

const templates=new Map<string,HTMLTemplateElement>();
export function formulaTemplate(latex:string|undefined,display=false){
  if(!latex||latex.length>4096||typeof document==='undefined')return;
  const key=(display?'D':'I')+latex;
  const known=templates.get(key);
  if(known)return known;
  try{
    const html=convertLatexToMarkup(latex,{defaultMode:display?'math':'inline-math'});
    if(!html||html.length>200000)return;
    const template=document.createElement('template');
    template.innerHTML=html;
    if(!sanitize(template)||!template.content.querySelector('.ML__base'))return;
    if(templates.size>=256)templates.delete(templates.keys().next().value!);
    templates.set(key,template);
    return template;
  }catch{return;}
}

export function labelContent(text:string){
  return formulaTemplate(formulaLatex(text))?.content.cloneNode(true);
}

// The server has no HTML template or layout engine. Only return attribute-free
// semantic MathML there, and leave all other input to React's text escaping.
export function semanticMarkup(latex:string){
  try{
    const xml=convertLatexToMathMl(latex)?.replaceAll('<mo separator="true">','<mo>');
    if(xml&&!/<(?!\/?(?:mi|mn|mo|mtext|mrow|mfrac|msqrt|msub|msup|msubsup)>)/.test(xml))return xml;
  }catch{return;}
}
