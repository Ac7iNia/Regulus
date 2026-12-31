import {formulaText} from '@projective3d/basic';
import {mathLimits} from '@projective3d/contracts';
import {inferredEquation,parseEquation} from '@projective3d/library';
import {ExportMath} from './exportMath.ts';

export interface LatexPreview {
  items:{label:string;command:string;kind:string;variables:string[];homogeneous:string}[];
  issues:{label:string;reason:string}[];
}

// Keep the synchronous preview bounded even when a paper contains many pages.
const maxRows=64,maxRowLength=4096;
const coordinates=[...'xyzw'];
const plain=new ExportMath(false);

function rows(source:string){
  const result:{label:string;row:string}[]=[];
  for(const [i,line] of source.split(/\r\n?|\n/).entries()){
    const parts=line.split(/\\\\(?:\[\s*[-+]?[\d.]+(?:pt|em|ex|mm|cm)\s*\])?/);
    for(const [j,part] of parts.entries()){
      const row=part.trim()
        .replace(/^(?:\${1,2}|\\\[|\\\()/,'').replace(/(?:\${1,2}|\\\]|\\\))$/,'').trim()
        .replace(/^\\left\s*\\\{/,'').replace(/\\right\s*\.$/,'').trim()
        .replace(/^\\begin\{(?:(?:align|gather|equation)\*?|aligned|gathered|cases|split|array\}\{[lcr]+)\}/,'')
        .replace(/\\end\{(?:(?:align|gather|equation)\*?|aligned|gathered|cases|split|array)\}$/,'')
        .replace(/\\(?:notag|nonumber|tag\{[\d.]+\})\s*$/,'')
        .trim().replace(/[.,;]$/,'').trim();
      if(!row)continue;
      result.push({label:'第 '+(i+1)+' 行'+(j?' 第 '+(j+1)+' 式':''),row});
      if(result.length>maxRows)return;
    }
  }
  return result;
}

function polynomial(row:string){
  if(row.length>maxRowLength)throw new Error('每式最多 '+maxRowLength+' 个字符');
  // Translate only mathematical layout and arithmetic. In particular, do not
  // let \text, \operatorname, macros or an assignment enter the command parser.
  for(const [token] of row.matchAll(/\\(?:[A-Za-z]+|.)/g)){
    if(!/^\\(?:[dt]?frac|left|right|[lr]paren|cdot|times|div|displaystyle|q?quad|[,;! ])$/.test(token))
      throw new Error('不支持的 LaTeX 命令 '+token);
  }
  const text=formulaText(row.replace(/^&/,'').replace(/&\s*=/,'=').replace(/=\s*&/,'=')
    .replace(/\\left\s*\[/g,'(').replace(/\\right\s*\]/g,')')
    .replace(/\\([dt]?frac)\s*(\d)\s*(\d)/g,'\\$1{$2}{$3}')
    // A digit after a braced exponent cannot extend that exponent.
    .replace(/\^\s*\{\s*(\d+)\s*\}/g,'^$1 ')
    .replace(/[·×]/g,'*'),false).toLowerCase();
  if(!/^[xyzw\d.+*/^()=\s-]+$/.test(text))
    throw new Error('只支持 x, y, z, w 的有理系数多项式方程');
  if(text.split('=').length!==2)throw new Error('每式需要一个等号');
  if(/[\d.]\s+[\d.]|[xyzw)]\s*[\d.]/.test(text))throw new Error('数字前缺少运算符');
  // Spell out products before name resolution, even if an object named xy
  // already exists. Keep the original equation for the actual construction.
  return text.replace(/\s+/g,'').replace(/([\dxyzw)])(?=[xyzw(])/g,'$1*');
}

export function previewLatex(source:string,frameId?:string,existingNames:readonly string[]=[]):LatexPreview{
  const result:LatexPreview={items:[],issues:[]};
  const lines=source.length<=mathLimits.scalar?rows(source):undefined;
  if(!lines){
    result.issues.push({label:'LaTeX',reason:'每批最多 '+maxRows+' 式, 共 '+mathLimits.scalar+' 个字符'});
    return result;
  }
  const names=new Set(existingNames);
  let next=1;
  for(const {label,row} of lines){
    try{
      const value=polynomial(row);
      // parseEquation only needs the chart here. No preview vertex or geometry
      // enters the command. The real frame dependency is bound on confirmation.
      const {degree,terms}=parseEquation(value,frameId?[]:undefined);
      if(terms.reduce((n,t)=>n+t.coefficient.length,0)>mathLimits.scalar)
        throw new Error('齐次化结果过长, 请简化方程');
      const variables=coordinates.filter(c=>value.includes(c));
      const monomials=terms.map(t=>t.powers.flatMap((n,i)=>n?[coordinates[i]+(n===1?'':'^'+n)]:[]).join('*'));
      const homogeneous=plain.polynomial(terms.map(t=>t.coefficient),monomials)+' = 0';
      const inferred=degree<=2?inferredEquation([value],!!frameId):undefined;
      const kind=degree>2?degree+' 次曲面':!inferred?'隐式曲面':
        degree===1?'平面':inferred==='ImplicitSphere'?'球':'二次曲面';
      while(names.has('F'+next))next++;
      const name='F'+next++;
      result.items.push({label:name,command:name+'='+value,kind,variables,homogeneous});
    }catch(error){
      result.issues.push({label,reason:error instanceof Error?error.message:'无法解析方程'});
    }
  }
  return result;
}
