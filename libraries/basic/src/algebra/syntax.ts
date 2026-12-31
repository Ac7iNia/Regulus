import {normalizeExpression} from './expressions.ts';
import type {AlgebraValue} from './types.ts';

type Resolve=(name:string)=>AlgebraValue|undefined;
const letters=/^[\p{L}][\p{L}\d]*(?:_\d+)*$/u;
const domains:Record<string,string>={'ℚ':'Q','ℝ':'R','ℂ':'C'};
const blackboard:Record<string,string>={Q:'ℚ',R:'ℝ',C:'ℂ',Z:'ℤ',F:'𝔽'};
const declarations=new Map(Object.entries({Grp:'Group',Ring:'Ring',Fld:'Field',Vect:'VectorSpace',Mod:'Module',Alg:'Algebra'}));
const families=new Map(Object.entries({C:'CyclicGroup',S:'SymmetricGroup',A:'AlternatingGroup'}));

// Preserve alphabet and relation semantics before the arithmetic normalizer
// removes TeX wrappers. A plain R may be a ring, whereas \mathbb{R} is a field.
function symbols(input:string){
  return normalizeExpression(input
    .replace(/\\mathbb\s*(?:\{([QRCZF])\}|([QRCZF]))/g,(_,letter,single)=>blackboard[letter??single])
    .replace(/\\mathsf\s*\{(Grp|Ring|Fld|Vect|Mod|Alg|Ab)\}/g,'@$1')
    .replace(/\\mathsf\s*\{T\}|\\top\b/g,'⊤')
    .replace(/\\(?:to|rightarrow)\b|->/g,'→')
    .replace(/\\(?:in|ni)\b/g,token=>token==='\\in'?'∈':'∋')
    .replace(/\\(?:lvert|rvert|vert)\b/g,'|')
    .replace(/\\langle(?![a-zA-Z])/g,'⟨').replace(/\\rangle(?![a-zA-Z])/g,'⟩')
    .replace(/\\amalg\b/g,'∐').replace(/\\otimes\b/g,'⊗').replace(/\\oplus\b/g,'⊕')
    .replace(/\\(?:ker|Ker|im|Im|dim)\b/g,x=>x.slice(1))
    .replace(/\\(?:colon|ratio)\s*=/g,':=')
    .replace(/_\{(\d+(?:,\d+)+)\}/g,(_,indices:string)=>'_'+indices.replaceAll(',','_')))
    .replace(/\(\(([\p{L}\d_]+)\)\/\(([\p{L}\d_]+)\)\)/gu,'$1/$2')
    .replace(/_\(([\p{L}\d_]+)\)/gu,'_$1')
    .replace(/_\s+/g,'_').trim();
}

// Match a whole statement, never a substring or a product inside a formula.
// Leave ordinary scalar arithmetic, raw commands and equations to their parser.
export function recognizeNotation(input:string,resolve:Resolve,registered:(id:string)=>boolean){
  if(input.length>16384)return;
  const text=symbols(input);
  const suffix=text.endsWith('=')&&!text.endsWith('==')?'=':'';
  const source=suffix?text.slice(0,-1).trimEnd():text;
  const signature=/^([\p{L}][\p{L}\d_]*)\s*[:∶]\s*([\p{L}][\p{L}\d_]*)\s*→\s*([\p{L}][\p{L}\d_]*)$/u.exec(source);
  if(signature){
    const [,map,from,to]=signature;
    if(map.startsWith('id_')){
      if(map!=='id_'+from||from!==to)return;
      return 'IdentityMap('+from+')';
    }
    return map+':=Map('+from+','+to+')';
  }
  const at=source.indexOf(':=');
  const name=at>=0?source.slice(0,at).trim():'';
  if(at>=0&&!letters.test(name))return;
  const rhs=source.slice(at<0?0:at+2).trim();
  if(rhs.includes('='))return;
  const call=(id:string,...args:string[])=>(name?name+':=':'')+id+'('+args.join(',')+')'+suffix;
  const normal=/^([\p{L}\d_]+)\s*(?:\\trianglelefteq|⊴)\s*([\p{L}\d_]+)$/u.exec(rhs);
  if(normal)return call('IsNormal',normal[1],normal[2]);
  const abelian=/^([\p{L}\d_]+)\s*∈\s*@Ab$/u.exec(rhs);
  if(abelian)return call('IsAbelian',abelian[1]);
  const relation=/^([^∈∋]+)([∈∋])([^∈∋]+)$/.exec(rhs);
  if(relation){
    const [,left,sign,right]=relation;
    const item=(sign==='∈'?left:right).trim(),owner=(sign==='∈'?right:left).trim();
    if(!name&&!letters.test(item))return;
    const based=/^@?(Vect|Mod|Alg)_([\p{L}][\p{L}\d_]*)$/u.exec(owner.replace(/_\(ℤ\/(\d+)ℤ\)$/,'_ℤ_$1'));
    if(!name&&based)return item+':='+declarations.get(based[1])+'('+based[2]+')'+suffix;
    const type=declarations.get(owner.replace(/^@/,''));
    if(!name&&type&&(owner.startsWith('@')||!resolve(owner)))return item+':='+type+'()'+suffix;
    if(!letters.test(owner)||!resolve(owner))return;
    return name?call('Element',owner,item):item+':=Element('+owner+')'+suffix;
  }
  if(Object.hasOwn(domains,rhs))return call('Field',domains[rhs]);
  let m=/^ℤ\s*\/\s*(\d+|[\p{L}][\p{L}\d_]*)\s*ℤ$/u.exec(rhs);
  if(m)return call('ResidueRing',m[1]);
  m=/^([CSA𝔽])\s*_\s*(\d+|[\p{L}][\p{L}\d_]*)$/u.exec(rhs);
  if(m&&(m[1]==='𝔽'||!resolve(rhs)))return call(families.get(m[1])??'PrimeField',m[2]);
  m=/^([\p{L}][\p{L}\d_]*)\s*\/\s*([\p{L}][\p{L}\d_]*)$/u.exec(rhs);
  if(m){
    const kind=resolve(m[1])?.kind;
    if(kind&&['group','ring','space','module','algebra'].includes(kind))return call('Quotient',m[1],m[2]);
  }
  m=/^([⟨(])(.+)([⟩)])\s*_\s*([\p{L}][\p{L}\d_]*)$/u.exec(rhs);
  if(m&&m[1]+m[3]==='⟨⟩')return call('Subgroup',m[4],m[2]);
  if(m&&m[1]+m[3]==='()')return call('Ideal',m[4],m[2]);
  m=/^([\p{L}][\p{L}\d_]*)\s*\^\s*(.+)$/u.exec(rhs);
  if(m){
    const [,base,exponent]=m;
    const n=exponent.replace(/^\(([^()]+)\)$/,'$1').trim();
    if(n.startsWith('⊕'))return call('FreeModule',base,n.slice(1).trim());
    if(n==='-1'&&['element','matrix'].includes(resolve(base)?.kind??''))return call('Inverse',base);
    if((n==='T'||n==='⊤')&&resolve(base)?.kind==='matrix')return call('Transpose',base);
    if(/^[\p{L}\d_]+$/u.test(n)&&resolve(base)?.kind==='field')return call('VectorSpace',base,n);
  }
  m=/^\|\s*([\p{L}][\p{L}\d_]*)\s*\|$/u.exec(rhs);
  if(m&&resolve(m[1])&&!['scalar','symbol'].includes(resolve(m[1])!.kind))return call('Order',m[1]);
  m=/^(id|π|ι)\s*_\s*([\p{L}][\p{L}\d_]*)$/u.exec(rhs);
  if(m&&(m[1]==='id'||!resolve(rhs)))return call(m[1]==='id'?'IdentityMap':m[1]==='π'?'Projection':'Inclusion',m[2]);
  m=/^(Bil|M|Orb|Stab|ρ)\s*_\s*([\p{L}\d_]+)\s*\((.+)\)$/u.exec(rhs);
  if(m){
    const [,op,sub,arg]=m;
    if(op==='M')return call('MatrixAlgebra',arg,sub);
    const command={Bil:'BilinearForm',Orb:'Orbit',Stab:'Stabilizer','ρ':'Representation'}[op];
    if(command)return call(command,sub,arg);
  }
  m=/^(id_[\p{L}][\p{L}\d_]*)\s*\(([\p{L}][\p{L}\d_]*)\)$/u.exec(rhs);
  if(m&&resolve(m[1])?.rule==='identity')return call('Apply',m[1],m[2]);
  m=/^([\p{L}][\p{L}\d_]*)\s*\(([^()]+)\)$/u.exec(rhs);
  if(m){
    const [,op,body]=m;
    if(op==='ker'||op==='Ker')return call('Kernel',body);
    if(op==='im'||op==='Im')return call('Image',body);
    if(registered(op))return;
    if(op==='Act_Δ')return call('TetrahedralAction',body);
    if(op==='Fix')return call('FixedPoints',body);
    if(op==='Inj'||op==='Surj')return call(op==='Inj'?'IsInjective':'IsSurjective',body);
    if(op==='rank'||op==='rk')return call('Rank',body);
    if(op==='Act'||op==='dim')return call(op==='Act'?'Action':'Dimension',body);
    const kind=resolve(op)?.kind;
    if(op==='A'&&!kind&&resolve(body.trim())?.family==='symmetric')return call('AlternatingSubgroup',body);
    if(kind==='map')return call('Apply',op,body);
    if(kind==='form')return call('EvaluateForm',op,body);
  }
  m=/^([\p{L}][\p{L}\d_]*)\s*([+*⊗⊕∐]|\s)\s*([\p{L}][\p{L}\d_]*)$/u.exec(rhs);
  if(m){
    const [,a,op,b]=m;
    const left=resolve(a),right=resolve(b);
    if(left&&['group','ring','space','module','algebra'].includes(left.kind)){
      const operation=op==='⊗'?'TensorProduct':op==='⊕'?'DirectSum':op==='∐'?'Coproduct':
        op==='*'&&/\\times\b|×/.test(input)?'ProductOf':undefined;
      if(operation)return call(operation,a,b);
    }
    if(op==='⊕'||op==='∐')return;
    if(op!=='⊗'&&left&&['matrix','fieldMatrix','parameterMatrix'].includes(left.kind)&&left.kind===right?.kind)
      return call(op==='+'?'Add':'Multiply',a,b);
    if(left?.kind!=='element'||right?.kind!=='element')return;
    if(op==='⊗')return call('Tensor',a,b);
    const owner=left.owner as AlgebraValue,target=right.owner as AlgebraValue;
    if(op!=='+'&&owner.objectId&&(target.base as AlgebraValue|undefined)?.objectId===owner.objectId)return call('Scale',a,b);
    return call(op==='+'?'Add':'Multiply',a,b);
  }
}
