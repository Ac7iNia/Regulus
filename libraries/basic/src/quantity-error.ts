import type {GeometryValue,NumericCertificate,NumericMode,ScalarValue as Q} from '@projective3d/contracts';
import {ball,ballBinary,ballPower,ballSum,ballUnary,numericCertificate,represented,scalarReplay,validPrecision,type NumericBall} from '@projective3d/library';
import {readBinary,type Expr} from './expressions.ts';
import {DomainError,extendedConstant,numberOf,type quantities} from './quantities.ts';
import {ddBasis,norm,scale as sourceScale,sub} from './numeric-dd-basic-source.ts';

// Absolute errors inside the expression, normalized once at the output.
// These are f64 engineering estimates, never an algebraic zero test.
type Estimate={v:Q;r:number};
const scale=(x:number)=>Math.max(1,Math.abs(x));
const round=(x:number)=>8*Number.EPSILON*scale(x);
function coefficient(op:string,x:number,r:number){
  const hi=Math.abs(x)+r,lo=x-r;
  switch(op){
    case '+':case '-':case 'abs':case 'sin':case 'cos':
    case 'atan':case 'tanh':case 'asinh':return 1;
    case 'tan':return Math.abs(Math.cos(x))>r?1/(Math.abs(Math.cos(x))-r)**2:Infinity;
    case 'exp':return Math.exp(x+r);
    case 'sqrt':return lo>0?.5/Math.sqrt(lo):Infinity;
    case 'ln':case 'log':return lo>0?1/lo:Infinity;
    case 'sinh':case 'cosh':return Math.cosh(hi);
    case 'asin':case 'acos':return hi<1?1/Math.sqrt(1-hi*hi):Infinity;
    case 'atanh':return hi<1?1/(1-hi*hi):Infinity;
    case 'acosh':return lo>1?1/Math.sqrt(lo*lo-1):Infinity;
    default:return Infinity;
  }
}

type Atom={v:Q;value?:NumericBall;slot?:number;sum?:ReturnType<typeof ballSum>['sum']};
type ScalarEvaluation={scalar:Q;precision?:NumericCertificate;enclosure?:NumericBall};
const symbolic=(v:Q)=>v.exact!==undefined||!!v.piFactor||!!v.angleCosine?.exact;
const floor=(mode:NumericMode)=>mode==='dd'?16*Number.EPSILON**2:8*Number.EPSILON;

// A scalar can be replayed only from exact constants or retained DD words.
// Re-evaluate the AST, not the already rounded output. Exact identities and
// dimensions are decided first by the ordinary quantity operators.
export function evaluateDynamicScalar(tree:Expr,q:ReturnType<typeof quantities>,refs:readonly GeometryValue[],
  requested:NumericMode='f64',geometryParameter=false):ScalarEvaluation{
  if(refs.some(v=>!validPrecision(v)||!represented(v)&&v.precision?.tier!=='certified-numeric'))
    return {scalar:q.evalNode(tree)};
  const replayable=refs.every(v=>represented(v)||v.precision?.mode==='dd'&&(v.scalar?.numericPair||v.numericComponents));
  const inherited=refs.reduce((s,v)=>s+(v.precision?.errorBound??0),0);
  let unresolvedDivisor=false;
  function evaluate(mode:NumericMode,wide?:ReturnType<typeof scalarReplay>):ScalarEvaluation{
    function value({v,value}:Atom){
      if(value)return value;
      if(mode==='dd')return extendedConstant(v);
      const x=numberOf(v);
      return ball(x,v.exact===String(x)&&Number.isSafeInteger(x)?0:round(x),mode,true);
    }
    function numeric(v:Q,value:NumericBall):Atom{
      return {v:{dimension:v.dimension,approximation:value.mid.hi,...mode==='dd'&&{numericPair:value.mid}},value};
    }
    function slot({slot,v}:Atom){
      if(slot!==undefined)return slot;
      if(v.piFactor)return wide!.binary('*',wide!.literal(v.piFactor),wide!.literal('pi'));
      if(!v.exact)throw new RangeError('高精度重算缺少精确输入');
      return wide!.literal(v.exact);
    }
    function guarded(v:Q,slot:number):Atom{
      // Quantity rules still see dimensions and a displayable number.
      // All numerical arithmetic continues with the full interval.
      return {...numeric(v,wide!.value(slot)),slot};
    }
    // An inline geometry argument must retain the original reciprocal's
    // conditioning at DD precision. A wide replay can certify a standalone
    // quotient without establishing that its DD divisor was well resolved.
    function checkDivisor(a:Atom){
      if(!geometryParameter||mode!=='dd'||wide||!a.value)return;
      const {mid,radius}=a.value;
      const lower=Math.abs(mid.hi)-Math.abs(mid.lo)-radius;
      if(!(lower>0)||!numericCertificate(mode,0,radius/lower).certified)unresolvedDivisor=true;
    }
    function binary(op:string,a:Atom,b:Atom):Atom{
      if(op==='/')checkDivisor(b);
      const v=q.binary(op,a.v,b.v);
      if(symbolic(v))return {v};
      if(wide)return guarded(v,wide.binary(op,slot(a),slot(b)));
      if(mode==='dd'&&(op==='+'||op==='-')){
        const result=ballSum(op,value(a),value(b),a.sum,b.sum);
        return {...numeric(v,result.value),sum:result.sum};
      }
      return numeric(v,ballBinary(op,value(a),value(b)));
    }
    function pointError(index:number){
      const source=refs[index];
      const p=source.previewVector??source.previewPoint??
        [0,1,2].map(axis=>numberOf(q.evalNode({op:'coordinate',index,axis})));
      const s=scale(Math.hypot(...p));
      return (source.precision?.errorBound??0)*s+round(s);
    }
    function read(node:Expr):Atom{
      if(node.op==='binary')return readBinary(node,read,binary);
      if(node.op==='power'){
        const a=read(node.a);
        if(node.exponent<0)checkDivisor(a);
        const v=q.power(a.v,node.exponent);
        if(symbolic(v))return {v};
        return wide?guarded(v,wide.power(slot(a),node.exponent)):numeric(v,ballPower(value(a),node.exponent));
      }
      if(node.op==='unary'){
        const a=read(node.a),op=node.operator,v=q.unary(op,a.v);
        if(symbolic(v))return {v};
        if(wide)return guarded(v,wide.unary(op,slot(a)));
        const arg=value(a);
        if(mode==='dd')return numeric(v,ballUnary(op,arg));
        const mid={hi:numberOf(v),lo:0};
        if(op==='exp'&&!mid.hi)throw new RangeError('指数下溢');
        // Native elementary functions provide estimates only. Include the
        // low word when checking a domain endpoint or a possible pole.
        const spread=arg.radius+Math.abs(arg.mid.lo)+(op==='tan'?round(arg.mid.hi):0);
        const gain=coefficient(op,arg.mid.hi,spread);
        const radius=arg.radius*gain+floor(mode)*scale(mid.hi);
        return numeric(v,ball(mid,radius,mode,true));
      }
      const v=q.evalNode(node);
      if(symbolic(v))return {v};
      if(wide){
        if(node.op==='literal'&&node.text==='e')return guarded(v,wide.literal('e'));
        throw new RangeError('高精度重算缺少精确来源');
      }
      const x=numberOf(v);
      if(mode==='dd'){
        if(node.op==='literal'&&node.text==='e')return numeric(v,extendedConstant(v,true));
        if(node.op==='coordinate'||node.op==='distance'){
          // The norm and coordinate projection are 1-Lipschitz. Recover
          // each original vector at its own scale, even after cancellation.
          const source=(index:number)=>{
            const p=ddBasis(refs[index])[0];
            return {p,r:sourceScale(p)*((refs[index].precision?.errorBound??0)+floor('dd'))};
          };
          if(node.op==='coordinate'){
            const {p,r}=source(node.index);
            return numeric(v,ball(p[node.axis],r,'dd',true));
          }
          const a=source(node.a),b=source(node.b),d=norm(sub(a.p,b.p));
          return numeric(v,ball(d,a.r+b.r+floor('dd')*scale(d.hi),'dd',true));
        }
        const pair=v.numericPair;
        if(node.op!=='input'||!pair||pair.hi!==x||Math.abs(pair.lo)>Number.EPSILON*Math.abs(x))
          throw new RangeError('输入没有有效的高精度数值');
        return numeric(v,ball(pair,(refs[node.index].precision?.errorBound??0)*scale(x),mode,true));
      }
      let r=0;
      if(node.op==='distance')r=pointError(node.a)+pointError(node.b);
      if(node.op==='coordinate')r=pointError(node.index);
      if(node.op==='input'){
        const source=refs[node.index];
        const s=source.previewBasis?.length===2?2*Math.max(1,...source.previewBasis.map(p=>Math.hypot(...p))):scale(x);
        r=(source.precision?.errorBound??0)*s+Math.abs(v.numericPair?.lo??0);
      }
      return numeric(v,ball(x,r+round(x),mode,true));
    }
    let {v:scalar,value:result}=read(tree);
    // Materialize a symbolic multiple only at the geometry boundary. The
    // standalone scalar and exact quarter-turn identities retain piFactor.
    if(geometryParameter&&mode==='dd'&&scalar.piFactor&&!result){
      result=extendedConstant(scalar);
      scalar={...scalar,approximation:result.mid.hi,numericPair:result.mid};
    }
    if(!result)return {scalar};
    const bound=result.radius/scale(result.mid.hi);
    const precision=numericCertificate(mode,0,Math.max(floor(mode),bound-inherited));
    return {scalar,...!result.estimate&&{enclosure:result},
      precision:precision.certified&&bound<=(mode==='dd'?1e-28:1e-9)?precision:undefined};
  }
  const retryable=(error:unknown)=>error instanceof RangeError||error instanceof DomainError;
  function upgrade(){
    let original:ScalarEvaluation|undefined,failure:unknown;
    try{
      original=evaluate('dd');
      if(original.precision||symbolic(original.scalar))return original;
    }catch(error){
      if(!retryable(error))throw error;
      failure=error;
    }
    // Precision cannot recover missing source digits. Replay the tree
    // only from represented operands, then recheck the final DD image.
    if(!unresolvedDivisor&&refs.every(represented))try{
      const wide=evaluate('dd',scalarReplay());
      if(wide.precision||symbolic(wide.scalar))return wide;
    }catch(error){if(!retryable(error))throw error;}
    if(!original)throw failure;
    return original;
  }
  if(requested==='dd'&&replayable){
    try{
      const result=upgrade();
      if(result.precision||symbolic(result.scalar))return result;
    }catch(error){if(!(error instanceof RangeError))throw error;}
  }
  let direct:ScalarEvaluation;
  try{direct=evaluate('f64');}
  catch(error){
    if(!replayable||requested==='dd'||!retryable(error))throw error;
    try{
      const result=upgrade();
      if(result.precision)return result;
    }catch(retry){if(!retryable(retry))throw retry;}
    throw error;
  }
  if(!direct.precision&&!symbolic(direct.scalar)&&replayable&&requested!=='dd'){
    try{
      const result=upgrade();
      if(result.precision)return result;
    }catch(error){if(!retryable(error))throw error;}
  }
  return direct;
}
export function quantityPrecision(trees:readonly Expr[],q:ReturnType<typeof quantities>,refs:readonly GeometryValue[]){
  if(refs.some(v=>!represented(v)&&v.precision?.tier!=='certified-numeric'))return;
  function estimate(v:Q,r=0):Estimate{
    return {v,r:round(numberOf(v))+(v.exact||v.piFactor?0:r)};
  }
  function binary(op:string,a:Estimate,b:Estimate){
    const v=q.binary(op,a.v,b.v),x=Math.abs(numberOf(a.v)),y=Math.abs(numberOf(b.v));
    const r=op==='*'?x*b.r+y*a.r+a.r*b.r:
      op==='/'?(y>b.r?(a.r+Math.abs(numberOf(v))*b.r)/(y-b.r):Infinity):a.r+b.r;
    return estimate(v,r);
  }
  function pointError(index:number){
    const v=refs[index],p=v.previewVector??v.previewPoint??
      [0,1,2].map(axis=>numberOf(q.evalNode({op:'coordinate',index,axis})));
    const s=scale(Math.hypot(...p));
    return (v.precision?.errorBound??0)*s+round(s);
  }
  function read(e:Expr):Estimate{
    switch(e.op){
      case 'binary':return readBinary(e,read,binary);
      case 'power':{
        const {v,r}=read(e.a),n=e.exponent,x=Math.abs(numberOf(v));
        return estimate(q.power(v,n),n<=0&&x<=r?Infinity:n===0?0:Math.abs(n)*r*(n<0?x-r:x+r)**(n-1));
      }
      case 'unary':{
        const {v,r}=read(e.a);
        return estimate(q.unary(e.operator,v),r*coefficient(e.operator,numberOf(v),r));
      }
      case 'distance':return estimate(q.evalNode(e),pointError(e.a)+pointError(e.b));
      case 'coordinate':return estimate(q.evalNode(e),pointError(e.index));
      case 'input':{
        const v=q.evalNode(e),source=refs[e.index];
        const s=source.previewBasis?.length===2?2*Math.max(1,...source.previewBasis.map(p=>Math.hypot(...p))):scale(numberOf(v));
        return estimate(v,(source.precision?.errorBound??0)*s);
      }
      default:return estimate(q.evalNode(e));
    }
  }
  const bound=Math.hypot(...trees.map(tree=>{
    const {v,r}=read(tree);
    return r/scale(numberOf(v));
  }));
  const inherited=refs.reduce((s,v)=>s+(v.precision?.errorBound??0),0);
  const c=numericCertificate('f64',0,Math.max(8*Number.EPSILON,bound-inherited));
  return c.certified&&bound<=1e-9?c:undefined;
}
