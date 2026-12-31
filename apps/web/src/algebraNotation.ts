import {normalizeExpression,type AlgebraValue} from '@projective3d/basic/algebra';
import {formulaLatex} from './formulaMath.ts';
import {ExportMath} from './exportMath.ts';
import type {FormulaRow} from './algebraDocument.ts';
import type {AlgebraObject,Scope} from './algebraScope.ts';
import {matrixLatex as brackets} from './algebraMatrix.ts';
import {componentRank,differentialCommand,differentialTex} from './algebraDifferentialNotation.ts';
import {isIntrinsic} from './algebraIntrinsic.ts';

// A construction produces a named object. Operations and queries retain their
// computed values, including the coordinates of images and tensor products.
const constructors=new Set([
  'Scalar','Symbol','Matrix','FieldMatrix','Element','GroupElement','RingElement','FieldElement','IdealElement',
  'VectorSpaceElement','AlgebraElement','ModuleElement','BilinearForm','Action','TetrahedralAction'
]);
const structures=new Set(['homSpace','group','ring','field','ideal','space','module','algebra','map']);
export function classicalValue(value?:AlgebraValue){
  return value?.classical===true||value?.family==='classical';
}
export function objectResult(row:FormulaRow,scope:Scope){
  const result=scope.results.get(row.id);
  const value=result?.value;
  if(!value?.objectId||classicalValue(value))return;
  const object=scope.objects.get(row.link?row.id:value.objectId);
  if(!object)return;
  if(structures.has(value.kind)||value.kind==='symbol'||constructors.has(result?.operation??'')||
    (value.kind==='matrix'||value.kind==='parameterMatrix')&&!result?.operation)return object.name;
}

export function mathName(name:string){
  if(name.startsWith('id_')){
    const owner=nameLatex(name.slice(3));
    if(owner)return '\\mathrm{id}_{'+owner+'}';
  }
  const latex=nameLatex(name);
  // A comma-separated index must go through the TeX renderer as one script.
  if(latex?.includes(','))return '\\mathit{'+latex+'}';
  return latex??name;
}
// The tree and the worksheet use the same ordered endpoints. Prefer a local
// alias for a linked structure and never match a structure just by its name.
export function mapEndpoints(value:AlgebraValue,scope:Scope,external?:(id:string)=>AlgebraObject|undefined){
  if(value.kind!=='map'&&value.kind!=='homSpace')return;
  const source=value.source as AlgebraValue;
  const factors=value.rule==='bilinear'?source.factors as AlgebraValue[]:[source];
  const endpoints:AlgebraObject[]=[];
  for(const v of [...factors,value.target as AlgebraValue]){
    const id=v?.objectId;
    if(!id)return;
    const object=scope.objects.get(id)??[...scope.objects.values()].find(o=>o.row.link?.id===id)??external?.(id);
    if(!object)return;
    endpoints.push(object);
  }
  return endpoints;
}
export function mapSignature(value:AlgebraValue,scope:Scope){
  const names=mapEndpoints(value,scope)?.map(o=>mathName(o.name));
  if(names)return names.slice(0,-1).join('\\times ')+'\\to '+names.at(-1);
}
// MathLive's \coloneq is a single glyph without the relational spacing
// used by its native matrix definitions. Keep editable source unchanged.
export function definitionLatex(source:string){
  return source.replace(/\\coloneqq?\b\s*|\\colon\s*=|≔/g,':=');
}
export function displayNotation(row:FormulaRow,scope:Scope){
  const result=scope.results.get(row.id);
  const value=result?.value;
  // A bound drawing can be renamed even while its exact value is unavailable.
  // Keep the authored draft intact and resolve the label from the ID only.
  const bindings=row.bindings;
  if(bindings){
    const op=bindings.__equation?'Equation':bindings.__equations?'Equations':bindings.__agframe?'FrameValue':
      bindings.__coordinates?'Coordinates':bindings.__matrix?'MatrixValue':undefined;
    if(op){
      const id=bindings.__equation??bindings.__equations??bindings.__agframe??bindings.__coordinates??bindings.__matrix;
      const source=scope.drawing?.definitions.find(d=>d.id===id&&!d.internal);
      const tex=new ExportMath(true);
      const prefix=result?.name?tex.identifier(result.name)+':=':'';
      return prefix+'\\operatorname{'+op+'}('+(source?.name?tex.identifier(source.name):'?')+')';
    }
  }
  const context:NotationContext={
    named:id=>!value&&scope.names.has(id),
    reference:name=>{
      if(!/^Ref_\d+$/.test(name))return;
      const id=row.bindings?.[name];
      if(!id||scope.objects.has(id))return;
      const source=scope.results.get(id)?.value;
      if(isIntrinsic(source)&&source.drawingName)return nameLatex(source.drawingName);
      let number=0;
      for(const target of scope.rows){
        if(target.heading||target.layout==='prose')continue;
        if(target.id===id)return '\\#'+(number+1);
        number++;
      }
    },
    rank:name=>{
      const id=row.bindings?.[name];
      const input=id?scope.results.get(id)?.value:undefined;
      return isIntrinsic(input)?input.tensor?.rank:undefined;
    }
  };
  // Tensor and TensorProduct also have algebra overloads. Their diagnostics
  // stay on the result side even for a valid drawing signature on the left.
  if(!value){
    const op=result?.operation;
    if(!op||!differentialCommand(op)||result.error&&op!=='Tensor'&&op!=='TensorProduct')return;
    return notation(row.draft.value,undefined,undefined,context);
  }
  if(row.link){
    const source=scope.linked?.get(row.link.id);
    if(source)return mathName(row.link.name)+'\\gets '+mathName(source.name);
  }
  if(value.family==='abstract'&&value.base&&value.objectId&&!value.construction){
    const base=value.base as AlgebraValue;
    const parent=base.objectId&&scope.objects.get(base.objectId);
    const name=scope.objects.get(value.objectId)?.name;
    const category={space:'Vect',module:'Mod',algebra:value.commutative?'CAlg':'Alg'}[value.kind];
    if(category&&parent&&name){
      let symbol=mathName(parent.name);
      if(base.family==='prime')symbol='\\mathbb{F}_{'+base.n+'}';
      else if(base.family==='residue')symbol='\\mathbb{Z}/'+base.n+'\\mathbb{Z}';
      else if(base.kind==='field'&&base.family!=='abstract')symbol='\\mathbb{'+base.family+'}';
      else if(base.kind==='field')symbol=symbol.replace(/^[A-Z](?=$|_)/,letter=>'\\mathbb{'+letter+'}');
      return mathName(name)+'\\in\\mathsf{'+category+'}_{'+symbol+'}';
    }
  }
  if(result?.operation==='Barycentric'&&typeof value.pointName==='string'&&typeof value.frameName==='string'){
    const point=nameLatex(value.pointName),frame=nameLatex(value.frameName);
    if(point&&frame)return (result.name?mathName(result.name)+':=':'')+'['+point+']_{'+frame+'}';
  }
  if((result?.operation==='MetricValue'||result?.operation==='TensorValue')&&typeof value.drawingName==='string'){
    const source=nameLatex(value.drawingName);
    if(source)return (result.name?mathName(result.name)+'\\gets ':'')+source;
    return;
  }
  if(value.kind==='homSpace'){
    const endpoint=(v:unknown)=>scope.objects.get((v as AlgebraValue)?.objectId??'')?.name;
    const a=endpoint(value.source),b=endpoint(value.target);
    if(a&&b)return (result?.name?mathName(result.name)+':=':'')+'\\mathrm{Hom}('+mathName(a)+','+mathName(b)+')';
  }
  if(value.kind==='map'){
    const signature=mapSignature(value,scope);
    const name=value.objectId&&scope.objects.get(value.objectId)?.name;
    if(name&&signature)return mathName(name)+'\\colon '+signature;
  }
  const source=result?.recognized??row.draft.value;
  if(value.kind==='symbol'&&result?.name)return mathName(result.name);
  // Preserve an explicitly typed coproduct sign. The panel records the
  // selected category and prints its concrete construction instead.
  const model=value.coproductCategory&&/\\amalg\b|∐/.test(row.draft.value)?{...value,coproductCategory:undefined}:value;
  const formatted=notation(source,model,name=>{
    const id=row.bindings?.[name];
    return id?scope.objects.get(id)?.name??name:name;
  },context);
  if(formatted)return formatted;
  if(row.draft.format!=='text'&&result?.name)return definitionLatex(row.draft.value);
}

const categories=new Map<string,string>();
for(const [id,label] of Object.entries({
  Group:'Grp',Ring:'Ring',Field:'Fld',Module:'Mod',VectorSpace:'Vect',Algebra:'Alg'
})){
  for(const alias of [id,'Abstract'+id,label])categories.set(alias,label);
}
const member=/^(?:Group|Ring|Ideal|Field|VectorSpace|Module|Algebra)?Element$/;
const identifier=/^[a-zA-ZΑ-Ωα-ωϕϵϑϱ][a-zA-ZΑ-Ωα-ωϕϵϑϱ0-9]*(?:_\d+)*$/;

// Use the original arguments, not the computed display. Different sources
// can have the same value, and a projection needs its actual quotient.
type Format=(...args:string[])=>string;
const quotient:Format=(a,b)=>a+'/'+b;
const formats=new Map<string,Format>(Object.entries<Format>({
  Scalar:x=>x,
  Transpose:m=>m+'^{\\mathsf{T}}',
  Rank:m=>'\\operatorname{rank}('+m+')',
  Det:m=>'\\det('+m+')',
  Determinant:m=>'\\det('+m+')',
  CyclicGroup:n=>'C_{'+n+'}',
  SymmetricGroup:n=>'S_{'+n+'}',
  AlternatingGroup:n=>'A_{'+n+'}',
  AlternatingSubgroup:g=>'A('+g+')',
  Subgroup:(g,x)=>'\\langle '+x+'\\rangle_{'+g+'}',
  Quotient:quotient,
  QuotientSpace:quotient,
  QuotientModule:quotient,
  ProductOf:(a,b)=>a+'\\times '+b,
  DirectProduct:(a,b)=>a+'\\times '+b,
  Coproduct:(a,b)=>a+'\\amalg '+b,
  DirectSum:(a,b)=>a+'\\oplus '+b,
  QuotientGroup:quotient,
  QuotientRing:quotient,
  ResidueRing:n=>'\\mathbb{Z}/'+n+'\\mathbb{Z}',
  Ideal:(r,x)=>'('+x+')_{'+r+'}',
  PrimeField:p=>'\\mathbb{F}_{'+p+'}',
  Field:f=>'\\mathbb{'+f+'}',
  VectorSpace:(f,n)=>f+'^{'+n+'}',
  FreeModule:(r,n)=>r+'^{\\oplus '+n+'}',
  MatrixAlgebra:(f,n)=>'M_{'+n+'}('+f+')',
  BilinearForm:(v,matrix)=>'\\operatorname{Bil}_{'+v+'}('+matrix+')',
  Tensor:(v,w)=>v+'\\otimes '+w,
  IdentityMap:g=>'\\mathrm{id}_{'+g+'}',
  Projection:q=>'\\pi_{'+q+'}',
  Inclusion:h=>'\\iota_{'+h+'}',
  Kernel:p=>'\\ker('+p+')',
  Image:p=>'\\mathrm{im}('+p+')',
  Injection:(s,i)=>'\\iota_{'+i+'}^{'+s+'}',
  Coprojection:(s,i)=>'\\iota_{'+i+'}^{'+s+'}',
  FactorProjection:(s,i)=>'\\pi_{'+i+'}^{'+s+'}',
  Apply:(f,x)=>f+'('+x+')',
  Add:(a,b)=>a+'+'+b,
  Multiply:(a,b)=>a+'\\cdot '+b,
  Inverse:a=>a+'^{-1}',
  Scale:(c,v)=>c+'\\,'+v,
  EvaluateForm:(b,v,w)=>b+'('+v+','+w+')',
  Order:g=>'|'+g+'|',
  Dimension:v=>'\\dim('+v+')',
  TetrahedralAction:g=>'\\operatorname{Act}_{\\Delta}('+g+')',
  FixedPoints:a=>'\\operatorname{Fix}('+a+')',
  ActionKernel:a=>'\\ker('+a+')',
  IsNormal:(h,g)=>h+'\\trianglelefteq '+g,
  IsAbelian:g=>g+'\\in\\mathsf{Ab}',
  IsField:r=>'\\operatorname{IsField}('+r+')',
  IsInjective:f=>'\\operatorname{Inj}('+f+')',
  IsSurjective:f=>'\\operatorname{Surj}('+f+')',
  Action:g=>'\\operatorname{Act}('+g+')',
  Orbit:(a,k)=>'\\operatorname{Orb}_{'+a+'}('+k+')',
  Stabilizer:(a,k)=>'\\operatorname{Stab}_{'+a+'}('+k+')',
  Representation:(a,g)=>'\\rho_{'+a+'}('+g+')'
}));

function argumentsOf(body:string){
  if(!body.trim())return [];
  const args:string[]=[],stack:string[]=[];
  let start=0;
  for(let i=0;i<body.length;i++){
    const ch=body[i];
    if(ch==='('||ch==='[')stack.push(ch==='('?')':']');
    else if(ch===')'||ch===']'){
      if(stack.pop()!==ch)return;
    }else if(ch===','&&!stack.length){
      args.push(body.slice(start,i).trim());
      start=i+1;
    }
  }
  args.push(body.slice(start).trim());
  if(!stack.length&&args.every(Boolean))return args;
}

function nameLatex(name:string){
  if(!identifier.test(name))return;
  const [base,...indices]=name.split('_');
  return indices.length?base+'_{'+indices.join(',')+'}':base;
}

// Algebra values contain plain exact text. Do not interpret arbitrary prose
// or a saved name as TeX. A slash after a closing bracket denotes a quotient,
// not a fraction with just the last bracket in its numerator.
export function classicalLatex(text:string){
  if(!text||text.length>1200||!/^[a-zA-ZΑ-Ωα-ωϕϵϑϱ\d +\-*/^_=(),.:;[\]{}ℚℂℤ≠≤≥∅⟨⟩∩∈∞−]+$/u.test(text))return;
  if(/^(?:true|false|unsupported|undefined|unknown)\b/i.test(text))return;
  const source=text.replace(/([_^])\{(-?\d+)\}/g,'$1$2')
    .replaceAll('{','⦃').replaceAll('}','⦄').replace(/(?<!\d)\/|\/(?!\d)/g,'∕');
  const tex=formulaLatex(source)?.replaceAll('⦃','\\{').replaceAll('⦄','\\}').replaceAll('∕','\\mathbin{/}')
    .replaceAll('ℚ','\\mathbb{Q}').replaceAll('ℂ','\\mathbb{C}').replaceAll('ℤ','\\mathbb{Z}')
    .replaceAll('⟨','\\langle ').replaceAll('⟩','\\rangle ').replaceAll('∅','\\emptyset ')
    .replace(/\b(grevlex|lex|world)\b/g,'\\mathrm{$1}')
    .replace(/(?:_\{\d+\}){2,}/g,indices=>'_{'+indices.match(/\d+/g)!.join(',')+'}');
  return tex&&tex.length<=1500?tex:undefined;
}

// Indeterminates, monomial orders and chart forms are local to their ring.
// Resolve object names only at argument positions that hold worksheet IDs.
const classicalFormats=new Map<string,Format>(Object.entries<Format>({
  PolynomialRing:(k,vars,order)=>k+vars+'_{'+order+'}',
  Polynomial:(r,f)=>f+'\\in '+r,
  Ideal:(r,g)=>'\\langle '+g.slice(1,-1)+'\\rangle_{'+r+'}',
  QuotientRing:quotient,
  Element:(r,f)=>'\\overline{'+f+'}\\in '+r,
  CoordinateRing:x=>'\\operatorname{Coord}('+x+')',
  DefiningIdeal:x=>'\\operatorname{Ideal}('+x+')',
  GroebnerBasis:i=>'\\operatorname{GB}('+i+')',
  NormalForm:(f,g)=>'\\operatorname{NF}_{'+g+'}('+f+')',
  IdealContains:(i,f)=>f+'\\in '+i,
  SameIdeal:(i,j)=>i+'='+j,
  IdealIntersection:(i,j)=>i+'\\cap '+j,
  Saturate:(i,f)=>i+':('+f+')^{\\infty}',
  Eliminate:(i,vars)=>'\\operatorname{Elim}_{'+vars+'}('+i+')',
  ChangeRing:(i,r,vars)=>'\\operatorname{ChangeRing}('+i+','+r+','+vars+')',
  HasPreimage:(i,p)=>'\\operatorname{HasPreimage}('+i+','+p+')',
  Reframe:(x,t)=>'\\operatorname{Reframe}('+x+','+t+')',
  Resultant:(f,g,t)=>'\\operatorname{Res}_{'+t+'}('+f+','+g+')',
  Discriminant:(f,t)=>'\\operatorname{Disc}_{'+t+'}('+f+')',
  Dimension:x=>'\\dim('+x+')',
  Degree:x=>'\\deg('+x+')',
  ArithmeticGenus:c=>'p_{a}('+c+')',
  SingularLocus:x=>'\\operatorname{Sing}('+x+')',
  AffineSet:i=>'V_{\\mathrm{aff}}('+i+')',
  ProjectiveSet:i=>'V_{\\mathrm{proj}}('+i+')',
  AffineChart:(x,l)=>'\\operatorname{Chart}_{'+l+'}('+x+')',
  Multiplicity:(x,p)=>'\\operatorname{mult}_{'+p+'}('+x+')',
  TangentCone:(x,p)=>'\\operatorname{TC}_{'+p+'}('+x+')',
  IntersectionMultiplicity:(c,d,p)=>'i_{'+p+'}('+c+','+d+')',
  Bezout:(c,d)=>'\\operatorname{Bezout}('+c+','+d+')'
}));
function classicalNotation(id:string,args:string[],rename:(name:string)=>string,depth=0):string|undefined{
  if(depth>12)return;
  const format=classicalFormats.get(id);
  if(id==='ProjectiveClosure'){
    if(args.length!==2&&args.length!==3)return;
  }else if(format?.length!==args.length)return;
  const list=id==='Ideal'&&args[1]?.startsWith('[');
  if(id==='Ideal'&&!list)return;
  const item=(raw:string):string|undefined=>{
    if(identifier.test(raw))return nameLatex(rename(raw));
    const call=/^([A-Za-z]+)\((.*)\)$/.exec(raw);
    if(call){
      const inner=argumentsOf(call[2]);
      return inner&&classicalNotation(call[1],inner,rename,depth+1);
    }
    return classicalLatex(raw);
  };
  const values=args.map((arg,i)=>{
    if(i===1&&list){
      const entries=argumentsOf(arg.slice(1,-1))?.map(item);
      return entries?.every(Boolean)?'['+entries.join(',')+']':undefined;
    }
    if(i>0&&(id==='PolynomialRing'||id==='Polynomial'||id==='Element'||id==='AffineChart'||id==='Discriminant'||
        id==='Eliminate'||id==='Resultant'&&i===2||id==='Reframe'&&arg==='world'))return classicalLatex(arg);
    return item(arg);
  });
  if(!values.every((v):v is string=>!!v))return;
  return format?format(...values):'\\operatorname{ProjCl}('+values.join(',')+')';
}

// No input or renamed label may introduce a TeX control sequence. Numeric
// coordinates include fractions, complex values and bracketed lists.
function argument(input:string,rename:(name:string)=>string){
  if(/^id_[\p{L}][\p{L}\d_]*$/u.test(input)){
    const renamed=rename(input);
    return /^id_[\p{L}][\p{L}\d_]*$/u.test(renamed)?mathName(renamed):undefined;
  }
  if(identifier.test(input))return nameLatex(rename(input));
  if(!/^[\d.,iEe+\-*/()[\]\s]+$/.test(input))return;
  return input.replace(/\s+/g,'').replace(/\(\(([+-]?\d+)\)\/\(([+-]?\d+)\)\)/g,'\\frac{$1}{$2}')
    .replaceAll('*','\\cdot ');
}

// Preserve each matrix cell's source, including scalar references. A cell
// outside this simple notation subset leaves the whole command untouched.
function matrixLatex(args:string[],rename:(name:string)=>string,explicit=false){
  if(explicit&&/^\d+$/.test(args[0])){
    if(args.length===1)return 'I_{'+args[0]+'}';
    if(!/^\d+$/.test(args[1]))return;
    if(args.length===2)return '0_{'+args[0]+'\\times '+args[1]+'}';
    if(args.length-2!==Number(args[0]))return;
    args=args.slice(2);
  }
  const rows=args.length===1&&/^\[\s*\[/.test(args[0])?argumentsOf(args[0].slice(1,-1)):args;
  if(!rows?.length)return;
  const lines:string[]=[];
  for(const row of rows){
    if(!/^(?:\[.*\]|\(.*\))$/.test(row))return;
    const cells=argumentsOf(row.slice(1,-1))?.map(cell=>argument(cell,rename));
    if(!cells?.length||cells.some(cell=>!cell))return;
    lines.push(cells.join('&'));
  }
  return brackets(lines.join('\\\\'),lines[0].split('&').length);
}

// Format the operator separately from its arguments. In particular a CAS
// command may contain an equality or a matrix, not just object names.
type NotationContext={
  named:(id:string)=>boolean;
  reference:(name:string)=>string|undefined;
  rank:(name:string)=>readonly [number,number]|undefined;
};
const calculus=new Set(['Simplify','Expand','Factor','Diff','Partial','Limit','Sum','Product','Integrate','Solve','Classify']);
function operatorTex(id:string,args:string[],rename:(name:string)=>string,context?:NotationContext,depth=0):string|undefined{
  const geometry=differentialCommand(id);
  if(depth>24||!geometry&&!calculus.has(id)||geometry&&context?.named(id))return;
  if(depth&&!geometry){
    const count=args.length;
    if(!count||id==='Diff'&&(count<2||count>3)||id==='Integrate'&&count!==2&&count!==4||
      (id==='Sum'||id==='Product')&&count!==4||id==='Limit'&&count<3||id==='Solve'&&count<2)return;
  }
  if(id==='Partial'&&(args.length<2||args.length>3||args.length===3&&!/^[1-4]$/.test(args[2])))return;
  let rank=id==='Component'?context?.rank(args[0]):undefined;
  const parts=args.map((arg,i)=>{
    const nested=/^([A-Za-z]+)\s*\(([\s\S]*)\)$/.exec(arg);
    if(nested&&(differentialCommand(nested[1])||calculus.has(nested[1]))){
      const inner=argumentsOf(nested[2]);
      if(!inner)return;
      if(id==='Component'&&i===0)rank=componentRank(nested[1],inner);
      return operatorTex(nested[1],inner,rename,context,depth+1);
    }
    if((geometry||id==='Partial')&&identifier.test(arg))return context?.reference(arg)??nameLatex(rename(arg));
    const source=arg.replace(/[\p{L}][\p{L}\d_]*/gu,token=>rename(token));
    if(!/^[\p{L}\d()\s+\-*/^=<>!_.,[\]≠∞≤≥]+$/u.test(source))return;
    if(source.startsWith('[[')){
      const rows=argumentsOf(source.slice(1,-1));
      if(rows?.every(r=>r.startsWith('[')&&r.endsWith(']'))){
        const cells=rows.map(r=>r.slice(1,-1).split(','));
        return brackets(cells.map(row=>row.map(item=>formulaLatex(item)??item).join('&')).join('\\\\'),cells[0].length);
      }
    }
    // A slash after a function applies to the whole call. Feeding it to
    // the simple token formatter would typeset sin(x)/x as sin((x)/x).
    const normalized=source.replace(/\^\(\s*(-?\d+)\s*\)/g,'^$1');
    const formatted=normalized.includes('/')&&/\b(sin|cos|exp|ln|log)\s*\(/.test(normalized)?
      normalized.replace(/\b(sin|cos|exp|ln|log)\s*\(/g,'\\$1(').replaceAll('*','\\cdot ').replace(/\^(-?\d+)/g,'^{$1}'):
      formulaLatex(normalized)??normalized;
    return formatted.replace(/(?:_\{\d+\}){2,}/g,indices=>'_{'+indices.match(/\d+/g)!.join(',')+'}')
      .replaceAll('<=','\\le ').replaceAll('>=','\\ge ').replaceAll('!=','\\ne ').replaceAll('∞','\\infty ');
  });
  if(!parts.every((s):s is string=>!!s))return;
  if(geometry){
    const tex=differentialTex(id,args,parts,rank);
    if(tex&&tex.length<=4096)return tex;
    return;
  }
  const [f,x,lo,hi]=parts;
  const grouped='\\left('+f+'\\right)';
  if(id==='Diff'||id==='Partial'){
    const order=lo?'^{'+lo+'}':'';
    if(id==='Partial')return '\\frac{\\partial'+order+'}{\\partial '+x+order+'}'+grouped;
    return '\\frac{\\mathrm{d}'+order+'}{\\mathrm{d}'+x+order+'}'+grouped;
  }
  if(id==='Integrate')return '\\int'+(lo?'_{'+lo+'}^{'+hi+'}':'')+' '+grouped+'\\,\\mathrm{d}'+x;
  if(id==='Sum'||id==='Product')return (id==='Sum'?'\\sum':'\\prod')+'_{'+x+'='+lo+'}^{'+hi+'}'+grouped;
  if(id==='Limit')return '\\lim_{'+x+'\\to '+lo+'}'+grouped;
  if(id==='Classify'&&parts.length===2)return '\\operatorname{rank}_{'+x+'}'+grouped;
  if(id==='Classify'&&parts.length===3&&f.includes('='))return '\\left\\{'+x+'\\mid '+f+'\\right\\}_{'+lo+'}';
  if(id==='Solve')return '\\left\\{'+x+'\\mid '+f+'\\right\\}';
  return '\\operatorname{'+id+'}\\left('+parts.join(',')+'\\right)';
}

export function notation(command:string,value:AlgebraValue|undefined,rename:(name:string)=>string=name=>name,context?:NotationContext):string|undefined{
  if(command.length>4096)return;
  const source=normalizeExpression(command);
  const call=/^(?:([\p{L}\d_]+)\s*:=\s*)?([A-Za-z]+)\s*\(([\s\S]*)\)\s*=?$/u.exec(source);
  if(!call)return;
  const [,lhs,id,body]=call;
  const name=lhs?nameLatex(lhs):undefined,args=argumentsOf(body);
  if(lhs&&!name||!args)return;
  const prefix=name?name+':=':'';
  if(value||differentialCommand(id)){
    // Diff delegates multivariate expressions to the partial derivative
    // evaluator. Use its variable list, not letters guessed from the draft.
    const partial=id==='Diff'&&Array.isArray(value?.variables)&&value.variables.length>1;
    const operator=operatorTex(partial?'Partial':id,args,rename,context);
    if(operator){
      if(name&&(id==='MetricValue'||id==='TensorValue'))return name+'\\gets '+operator;
      return prefix+operator;
    }
  }
  if(!value)return;
  if(classicalValue(value)){
    const tex=classicalNotation(id,args,rename);
    if(tex)return prefix+tex;
  }
  const category=categories.get(id);
  if(category&&args.length===1&&value.family==='abstract'&&name){
    const base=argument(args[0],rename);
    return base?name+'\\in\\mathsf{'+category+'}_{'+base+'}':undefined;
  }
  if(category&&!args.length)return name?name+'\\in\\mathsf{'+category+'}':undefined;
  if(id==='Coproduct'&&value.coproductCategory){
    const symbols:Record<string,string>={Grp:'\\ast ',Ab:'\\oplus ',Ring:'\\ast_{\\mathbb{Z}} ',CRing:'\\otimes_{\\mathbb{Z}} ',
      Alg:'\\ast ',CAlg:'\\otimes ',Mod:'\\oplus ',Vect:'\\oplus '};
    const [a,b]=args.slice(0,2).map(x=>argument(x,rename));
    const symbol=symbols[String(value.coproductCategory)];
    if(a&&b&&symbol)return prefix+a+symbol+b;
  }
  if(id==='Ring'&&args[0]==='Commutative'&&name)return name+'\\in\\mathsf{CRing}';
  if(id==='ConstrainedGroup'&&args[0]==='Abelian'&&name)return name+'\\in\\mathsf{Ab}';
  if(id==='Substructure'&&name&&args.length<=2){
    const parent=argument(args[0]??'',rename);
    if(!parent)return;
    if(args.length===1)return name+'\\le '+parent;
    if(args[1]==='Normal'||args[1]==='Ideal')return name+'\\trianglelefteq '+parent;
    const generators=argument(args[1],rename);
    if(generators)return prefix+'\\langle '+generators+'\\rangle_{'+parent+'}';
  }
  if(id==='FieldMatrix'&&args.length===2){
    const nested=/^Matrix\s*\((.*)\)$/.exec(args[1]);
    const matrix=matrixLatex(nested?argumentsOf(nested[1])??[]:args.slice(1),rename,!!nested);
    if(nested&&matrix)return prefix+'{'+matrix+'}_{'+mathName(rename(args[0]))+'}';
    if(matrix)return prefix+matrix+'_{'+mathName(rename(args[0]))+'}';
  }
  if(id==='Apply'&&args.length===3){
    const [f,x,y]=args.map(arg=>argument(arg,rename));
    if(f&&x&&y)return prefix+f+'('+x+','+y+')';
  }
  if(id==='Matrix'){
    const matrix=matrixLatex(args,rename,true);
    return matrix?prefix+matrix:undefined;
  }
  if(id==='Det'&&/\\(?:det\b|begin\{vmatrix\})/.test(command))return;
  if(member.test(id)){
    if(!args.length||args.length>2||!identifier.test(args[0]))return;
    const parent=nameLatex(rename(args[0]));
    if(!parent)return;
    if(args.length===1||value.formal!==undefined){
      const label=name??(typeof value.formal==='string'?nameLatex(value.formal):undefined);
      return label?label+'\\in '+parent:undefined;
    }
    const coordinate=argument(args[1],rename);
    return coordinate?prefix+coordinate+'\\in '+parent:undefined;
  }
  const format=formats.get(id);
  if(!format||args.length!==format.length)return;
  if(id==='Field')return /^[QRC]$/.test(args[0])?prefix+format(args[0]):undefined;
  const values=args.map(arg=>argument(arg,rename));
  if(values.every((arg):arg is string=>arg!==undefined))return prefix+format(...values);
}
