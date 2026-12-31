import {coefficient,construct,element,reciprocal,reduce,whole,type Structure} from './structures.ts';
import {isZero,one,scalar,scalarValue,zero,type Scalar} from './scalar.ts';
import {exactSource,fail,field,integer,named,operations,owner,pick,range,requireArgs,sequence,text,tool,verdict,type Resolve} from './extendedCommon.ts';

import type {AlgebraValue as Value} from './types.ts';

export const polynomialTools=[
  tool('PolynomialRing','一元多项式环','ring','P',pick('系数域','field'),text('不定元','t')),
  tool('ExtensionField','不可约商的扩域','field','E',pick('多项式商环','ring')),
  tool('FieldEmbedding','系数域嵌入','map','j',pick('系数域','field'),pick('扩域','field')),
  tool('Subfield','扩域的系数子域','field','K',pick('扩域','field')),
  tool('Subring','剩余类子环','ring','S',pick('剩余类环','ring'),text('生成元','2'))
];
type Coeffs=Scalar[];
type Poly=Value&{base:Structure;variable:string;modulus?:Value[];parent?:Poly;kernel?:Poly};
const isPoly=(a?:Value)=>a?.family==='polynomial'||a?.family==='extension'||a?.family==='polynomialQuotient';
function trim(p:Coeffs){
  while(p.length>1&&isZero(p[p.length-1]))p.pop();
  return p;
}
const isZeroPoly=(p:Coeffs)=>p.length===1&&isZero(p[0]);
function polynomials(r:Poly){
  const {base,variable}=r,op=operations(base);
  const modulus=r.modulus?.map(scalar);
  function sum(p:Coeffs,q:Coeffs,sign:'+'|'-'='+'){
    return trim(range(Math.max(p.length,q.length)).map(i=>op(sign,p[i]??zero,q[i]??zero)));
  }
  function mul(p:Coeffs,q:Coeffs){
    if(p.length+q.length>130)return fail('多项式超过次数上限');
    const result=Array<Scalar>(p.length+q.length-1).fill(zero);
    p.forEach((x,i)=>q.forEach((y,j)=>result[i+j]=op('+',result[i+j],op('*',x,y))));
    return trim(result);
  }
  function div(p:Coeffs,q:Coeffs){
    if(isZeroPoly(q))return fail('多项式除数不能为零');
    const quotient=Array<Scalar>(Math.max(1,p.length-q.length+1)).fill(zero);
    const remainder=[...p];
    while(remainder.length>=q.length&&!isZeroPoly(remainder)){
      const d=remainder.length-q.length,x=op('/',remainder.at(-1)!,q.at(-1)!);
      quotient[d]=x;
      q.forEach((y,j)=>remainder[d+j]=op('-',remainder[d+j],op('*',x,y)));
      trim(remainder);
    }
    return {quotient:trim(quotient),remainder};
  }
  function reciprocal(p:Coeffs){
    let a=modulus??[zero],b=p,u=[zero],v=[one];
    while(!isZeroPoly(b)){
      const {quotient,remainder}=div(a,b);
      [a,b]=[b,remainder];
      [u,v]=[v,sum(u,mul(quotient,v),'-')];
    }
    if(a.length!==1||isZero(a[0]))return fail('元素不可逆, 与模多项式有公因子或为零');
    return u.map(x=>op('/',x,a[0]));
  }
  function read(raw:string){
    if(/\d\s+\d/.test(raw))return fail('数字之间需要分隔符');
    raw=raw.replace(/\s+/g,'');
    if(raw.startsWith('[')){
      const parts=sequence(raw);
      if(!parts.length||parts.length>65)return fail('按次数升序给出 1 至 65 个系数');
      return trim(parts.map(x=>coefficient(base,x)));
    }
    // The variable is local to the ring. Never look up a worksheet symbol
    // of the same spelling, nor evaluate a term in a different coefficient field.
    const result=[zero];
    if(!raw||/[+-]$|[+-][+-]/.test(raw))return fail('需要一元多项式');
    for(const term of raw.match(/[+-]?[^+-]+/g)??[]){
      const parts=term.split(variable);
      if(parts.length>2||parts.length===2&&parts[1]&&!/^\^\d+$/.test(parts[1]))return fail('请输入 '+variable+' 的整数次幂');
      const degree=parts.length===1?0:parts[1]?Number(parts[1].slice(1)):1;
      if(degree>64)return fail('多项式次数至多 64');
      let factor=parts[0];
      if(parts.length===2&&factor.endsWith('*')){
        if(!/\d\*$/.test(factor))return fail('不定元前缺少系数');
        factor=factor.slice(0,-1);
      }
      if(parts.length===2&&/^[+-]?$/.test(factor))factor+='1';
      while(result.length<=degree)result.push(zero);
      result[degree]=op('+',result[degree],coefficient(base,factor));
    }
    return trim(result);
  }
  function format(p:Coeffs){
    const terms=p.map((z,i)=>{
      if(isZero(z))return '';
      const c=scalarValue(z).display;
      if(!i)return c;
      const factor=c==='1'?'':c==='-1'?'-':z[1][0]&&z[0][0]?'('+c+')*':c+'*';
      return factor+variable+(i>1?'^'+i:'');
    }).filter(Boolean);
    return terms.reverse().join('+').replaceAll('+-','-')||'0';
  }
  function value(p:Coeffs):Value{
    if(modulus){
      const rem=div(p,modulus).remainder;
      if(r.kind==='ideal'){
        if(!isZeroPoly(rem))return fail('多项式不属于该理想');
      }else p=rem;
    }
    if(p.length>65)return fail('多项式次数至多 64');
    return {kind:'element',owner:r,entries:p.map(scalarValue),display:format(p),detail:'属于 '+r.display};
  }
  function irreducible(p:Coeffs):boolean|null{
    const degree=p.length-1;
    if(degree===1)return true;
    if(degree<1)return false;
    if(base.family==='C')return false;
    if(base.family==='prime'){
      // A reducible polynomial has a monic factor of degree at most n/2.
      for(let k=1;k<=Math.floor(degree/2);k++){
        const count=base.n**k;
        if(count>1024)return null;
        for(let i=0;i<count;i++){
          const factor=range(k).map(j=>whole(BigInt(Math.floor(i/base.n**j)%base.n)));
          if(isZeroPoly(div(p,[...factor,one]).remainder))return false;
        }
      }
      return true;
    }
    if(degree!==2)return base.family==='R'?false:null;
    const [n,d]=op('-',op('*',p[1],p[1]),op('*',whole(4n),op('*',p[0],p[2])))[0];
    if(base.family==='R'||n<0n)return n<0n;
    function square(x:bigint){
      if(x<2n)return true;
      let y=1n<<BigInt(Math.ceil(x.toString(2).length/2));
      while(y*y>x)y=(y+x/y)/2n;
      return y*y===x;
    }
    return !square(n)||!square(d);
  }
  const contains=(p:Coeffs)=>!!modulus&&isZeroPoly(div(p,modulus).remainder);
  return {read,value,format,sum,mul,reciprocal,irreducible,contains};
}
const entries=(a:Value)=>(a.entries as Value[]).map(scalar);
export function polynomialOperation(id:string,args:string[],resolve:Resolve):Value|undefined{
  const a=named(args[0],resolve);
  if(!a)return;
  const arity=(n:number)=>requireArgs(id,args,n);
  if(id==='PolynomialRing'){
    arity(2);
    const base=field(a),variable=args[1];
    if(!/^\p{L}$/u.test(variable)||variable==='i')return fail('不定元须为单字母且不能为 i');
    return {kind:'ring',family:'polynomial',base,variable,display:base.display+'['+variable+']',signature:variable};
  }
  if(id==='FreeModule'&&a.kind==='ring'&&a.step)return fail('暂不支持在剩余类子环上建立自由模');
  if(id==='Inverse'&&owner(a)?.kind==='ring'&&owner(a)?.step){
    arity(1);
    if(a.formal)return fail('形式元素没有给定取值');
    // In d Z / n Z the product of coordinates x,y is dxy mod n/d.
    // For an inverse solve d²xy = 1 mod n/d. A nonunit d has no solution.
    const ring=owner(a)!,d=BigInt(ring.step!),m=ring.size!;
    const inverse=reciprocal(reduce(d*BigInt(a.display),m),m);
    return element(ring,String(d*inverse));
  }
  if(id==='Subring'){
    arity(2);
    if(a.family!=='residue'||a.kind!=='ring'||a.step)return fail('请选择完整剩余类环');
    const ideal=construct('Ideal',[a,args[1]]);
    return {...ideal,kind:'ring',display:ideal.step+' · '+a.display,detail:'按加减乘封闭, 不要求与母环共单位元'};
  }
  if(a.kind==='ring'&&a.step&&id==='IsField'){
    arity(1);
    const n=Number(a.size);
    if(n<2||Number(a.step)%n===0)return verdict(false,'无乘法单位元或零环');
    for(let i=2;i*i<=n;i++)if(n%i===0)return verdict(false,'加法群的阶是合数');
    return verdict(true,'素数阶子环, 乘法非零');
  }
  if(id==='Ideal'&&a.family==='polynomial'){
    arity(2);
    if(a.kind!=='ring')return fail('请选择多项式环');
    const p=polynomials(a as Poly),generator=p.read(args[1]);
    if(isZeroPoly(generator))return fail('请选择非零主理想生成元');
    return {kind:'ideal',family:'polynomial',parent:a,base:a.base,variable:a.variable,modulus:generator.map(scalarValue),
      signature:JSON.stringify(generator.map(scalarValue)),display:'('+p.format(generator)+')'};
  }
  const b=named(args[1],resolve);
  if(id==='Scale'&&isPoly(owner(b)))return fail('多项式数乘须用同一环中的常数多项式');
  if(id==='Contains'&&a.family==='polynomial'&&a.kind==='ideal'&&owner(b)){
    arity(2);
    if(b!.formal)return verdict(null,'形式元素没有给定系数');
    if(owner(b)!.objectId!==a.objectId)exactSource(a.parent as Value,owner(b)!);
    return verdict(polynomials(a as Poly).contains(entries(b!)),'按生成多项式求余');
  }
  if(id==='QuotientRing'&&a.family==='polynomial'){
    arity(2);
    if(a.kind!=='ring'||b?.kind!=='ideal'||!b.parent||!b.modulus)return fail('请选择多项式环及其主理想');
    exactSource(a,b.parent as Value);
    const modulus=(b.modulus as Value[]).map(scalar),p=polynomials(a as Poly);
    const base=field(a.base as Value),n=modulus.length-1;
    const count=n===0?1:base.size?base.size**n:undefined;
    return {kind:'ring',family:'polynomialQuotient',base,variable:a.variable,kernel:b,modulus:b.modulus,n,
      ...(Number.isSafeInteger(count)?{size:count}:{}),irreducible:p.irreducible(modulus),display:a.display+' / '+b.display};
  }
  if(id==='ExtensionField'){
    arity(1);
    if(a.family!=='polynomialQuotient'||a.irreducible!==true)return fail('须先验证模多项式不可约');
    const {objectId,...quotient}=a;
    return {...quotient,kind:'field',family:'extension',quotientId:objectId};
  }
  if(id==='Subfield'){
    arity(1);
    if(a.family!=='extension')return fail('请选择已验证的扩域');
    const base=field(a.base as Value);
    return {kind:'field',family:base.family,parent:a,n:base.n,...(base.size?{size:base.size}:{}),display:base.display,detail:'系数子域'};
  }
  if(id==='FieldEmbedding'||id==='Inclusion'&&(a.parent as Value)?.family==='extension'){
    const target=id==='Inclusion'?a.parent as Value:b;
    arity(id==='Inclusion'?1:2);
    if(target?.family!=='extension')return fail('请选择扩域');
    if(id==='FieldEmbedding')exactSource(a,target.base as Value);
    return {kind:'map',source:a,target,rule:'embedding',display:'ι ∶ '+a.display+' → '+target.display};
  }
  if(id==='IsField'&&a.family==='polynomialQuotient'){
    arity(1);
    return verdict(a.irreducible as boolean|null,a.irreducible===null?'超出不可约性判定范围':a.irreducible?'模多项式不可约':'模多项式为常数或可约');
  }
  if(id==='IsField'&&a.family==='polynomial'&&a.kind==='ring')return verdict(false,'不定元不可逆');
  if(isPoly(a)){
    const r=a as Poly;
    if(id==='Order'){
      arity(1);
      if(r.modulus&&r.n===0&&r.kind==='ring')return integer(1);
      if(!r.base.size||!r.modulus||r.kind==='ideal')return fail('无有限基数');
      return integer(BigInt(r.base.size)**BigInt(Number(r.n)));
    }
    if(['Element','RingElement','FieldElement','IdealElement'].includes(id)&&args.length===2){
      if(id!=='Element'&&id!==a.kind[0].toUpperCase()+a.kind.slice(1)+'Element')return fail('成员类型错误');
      const p=polynomials(r);
      return p.value(p.read(args[1]));
    }
    if(args.length===2&&['VectorSpace','MatrixAlgebra','FreeModule','Ideal','QuotientRing'].includes(id))
      return fail('此结构暂不支持该系数域');
  }
  if(a.rule==='embedding'&&['IsInjective','IsSurjective'].includes(id)){
    arity(1);
    return verdict(id==='IsInjective'||(a.target as Value).n===1,'系数嵌入是单射, 仅一次扩张时满射');
  }
  if(id==='Apply'&&isPoly(a.target as Value)&&a.rule!=='declared'){
    arity(2);
    if(!owner(b)||b!.formal)return fail('请选择具体元素');
    exactSource(a.source as Value,owner(b)!);
    return polynomials(a.target as Poly).value(entries(b!));
  }
  const ring=owner(a);
  if(!isPoly(ring))return;
  if(a.formal)return fail('形式元素没有给定系数');
  const p=polynomials(ring as unknown as Poly);
  if(id==='Inverse'){
    arity(1);
    if(ring?.kind==='ideal')return fail('理想元素不能按商环求逆');
    return p.value(p.reciprocal(entries(a)));
  }
  if(id==='Add'||id==='Multiply'){
    arity(2);
    if(!owner(b)||b!.formal)return fail('请选择具体元素');
    exactSource(ring!,owner(b)!);
    return p.value((id==='Add'?p.sum:p.mul)(entries(a),entries(b!)));
  }
}
