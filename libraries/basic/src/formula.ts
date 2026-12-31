import {mathLimits} from '@projective3d/contracts';

/** Translate a deliberately small LaTeX surface syntax to the exact input
 * language. This is syntax translation, never evaluation or a CAS claim. */
export function formulaText(source:string,implicit=true):string {
  return translate(source,implicit,0);
}
function translate(source:string,implicit:boolean,depth:number):string{
  // Full commands may contain several arguments and a name. Per-argument
  // limits are enforced again when parsing each mathematical expression.
  const limit=implicit?mathLimits.scalar:mathLimits.expanded;
  if(source.length>limit)throw new Error('公式过长, 最多 '+limit+' 个字符');
  if(depth>mathLimits.nesting)throw new Error('公式嵌套过深');
  // Most long command entries are already plain arithmetic. Avoid repeated
  // substring allocation and token translation for the unformatted case.
  if(/^[\da-zA-Z\s.,:^+=*/()\-]*$/.test(source))return plain(source,implicit);
  let prefix='P3DFORMULAARGQ';while(source.includes(prefix))prefix+='Q'.repeat(prefix.length);
  const nested=(part:string)=>translate(part,true,depth+1);
  const strings:string[]=[];
  source=source.replace(/"(?:[^"\\]|\\.)*"/g,literal=>{strings.push(literal);return prefix+(strings.length-1)+'Q';});
  // Translate a LaTeX determinant into the same literal used by the command bar.
  source=source.replace(/\\begin\{vmatrix\}([\s\S]*?)\\end\{vmatrix\}/g,(_,body:string)=>{
    const rows=body.trim().replace(/\\\\\s*$/,'').split(/\\\\/).map(r=>'('+r.split('&').join(',')+')');
    return 'Det(Matrix('+rows.join(',')+'))';
  }).replace(/\\det\b/g,'Det');
  // MathLive can emit apostrophes, prime atoms, or a superscript group.
  // Preserve the distinction between P, P', P'', ... in every input mode.
  source=source.replace(/[′″‴]/g,ch=>"'".repeat('′″‴'.indexOf(ch)+1))
    .replace(/\^\s*\{(?:\s*\\(?:double|triple)?prime\b|\s*')+\s*\}|\^?\\(?:double|triple)?prime\b/g,
      part=>part.replace(/\\tripleprime/g,"'''").replace(/\\doubleprime/g,"''").replace(/\\prime/g,"'").replace(/[^']/g,''))
    .replace(/_\{\s*([\p{L}\p{N}]+(?:\s*,\s*[\p{L}\p{N}]+)+)\s*\}/gu,(_,s:string)=>'_'+s.replace(/\s*,\s*/g,'_'));
  let s=source.replace(/V_\{\\lor\s*\}/g,'V_{or}').replace(/[₀-₉]+/g,t=>'_'+[...t].map(c=>'₀₁₂₃₄₅₆₇₈₉'.indexOf(c)).join('')).replace(/θ(?=_)/g,'theta').replace(/α(?=_)/g,'alpha').replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g,s=>'^'+[...s].map(c=>'⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(c)).join('')).replace(/π/g,'pi').replace(/_\s*\{\s*([A-Za-z0-9]+)\s*\}/g,'_$1').replace(/\\(?:left|right|displaystyle|mathord)/g,'').replace(/\\(?:,|;|!|quad|qquad| )/g,' ')
    .replace(/\\(?:cdot|times)/g,'*').replace(/\\div/g,'/').replace(/[−–]/g,'-').replace(/\\(?:lparen|rparen)/g,m=>m==='\\lparen'?'(':')');
  s=s.replace(/([\p{L}\p{N}_])('+)(_[\p{L}\p{N}_]+)/gu,'$1$3$2');
  const group=(at:number):[string,number]=>{while(s[at]===' ')at++;if(s[at]!=='{')throw new Error('公式缺少分组');let depth=1,i=at+1;for(;i<s.length&&depth;i++){if(s[i]==='{')depth++;if(s[i]==='}')depth--;}if(depth)throw new Error('公式括号未闭合');return[s.slice(at+1,i-1),i];};
  let out='';
  for(let i=0;i<s.length;){
    const command=s[i]==='\\'&&/^\\([A-Za-z]+)/.exec(s.slice(i));
    if(command){const name=command[1];i+=command[0].length;while(s[i]===' ')i++;
      if(['sin','cos','tan','log','exp','ln','pi','sqrt'].includes(name)&&/[\p{L}\p{N}_)]$/u.test(out.trimEnd()))out+='*';
      if(['frac','dfrac','tfrac'].includes(name)){const[a,j]=group(i),[b,k]=group(j);out+='(('+nested(a)+')/('+nested(b)+'))';i=k;}
      else if(name==='sqrt'){const[a,j]=group(i);out+='sqrt('+nested(a)+')';i=j;}
      else if(['operatorname','mathrm','mathit','text'].includes(name)){const[a,j]=group(i);out+=a;i=j;}
      else if(name==='pi')out+='pi';
      else if(name==='colon'||name==='ratio')out+=':';
      else if(name==='lambda')out+='λ';
      else if(['alpha','beta','gamma','delta','theta','phi','rho','sigma','tau','mu','omega','eta','epsilon','kappa'].includes(name))out+=name;
      else if(['sin','cos','tan','exp','log','ln'].includes(name))out+=name;
      else throw new Error('暂不支持公式命令: \\'+name);
    }else if(s[i]==='{'){const[a,j]=group(i);out+='('+nested(a)+')';i=j;}else out+=s[i++];
  }
  const result=plain(out,implicit);
  return strings.length?result.replace(new RegExp(prefix+'(\\d+)Q','g'),(_,index)=>strings[Number(index)]):result;
}
function plain(out:string,implicit:boolean){
  // Implicit multiplication in polynomial coordinates and scalar radicals.
  out=out.replace(/\^\((\d+)\)/g,'^$1');
  out=out.replace(/\b(S_[A-D1-4]|a_[1-4]{2}|(?:theta|c)_(?:[A-D]{2}|[1-4]{2})|(?:alpha|c)_(?:[A-D]{3}|[1-4]{3}))(?=[xyzwuvt]+\b)/g,'$1*');
  const result=implicit?out.replace(/(\d|\))\s*(?=[tuv(]|sqrt\()/g,'$1*').replace(/\b[tuv]{2,}\b/g,word=>word.split('').join('*')).replace(/\b([tuv])\s*(?=[tuv]|\()/g,'$1*').trim():out.trim();
  return result;
}
export function splitArguments(source:string,separator=','):string[]{
  const result:string[]=[];let start=0,depth=0,quoted=false,escaped=false;
  for(let i=0;i<source.length;i++){const c=source[i];if(quoted){if(c==='"'&&!escaped)quoted=false;escaped=c==='\\'&&!escaped;continue;}if(c==='"')quoted=true;else if(c==='(')depth++;else if(c===')')depth--;else if(c===separator&&depth===0){result.push(source.slice(start,i).trim());start=i+1;}if(depth<0)throw new Error('括号不匹配');}
  if(depth||quoted)throw new Error('括号或引号未闭合');if(source.trim())result.push(source.slice(start).trim());return result;
}
