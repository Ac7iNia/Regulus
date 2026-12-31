import type {Expr} from './expressions.ts';
import {binary,unary,type Range} from './real-interval.ts';

// Interval jets for drawing only. The range operations use ordinary f64,
// so these bounds never serve as certificates for mathematical predicates.
type Jet={x:Range;d:Range;dd:Range};
const zero:Range=[0,0],one:Range=[1,1],unknown:Range=[-Infinity,Infinity];
const add=(x:Range,y:Range)=>binary('+',x,y),sub=(x:Range,y:Range)=>binary('-',x,y);
const mul=(x:Range,y:Range)=>binary('*',x,y),div=(x:Range,y:Range)=>binary('/',x,y);
const times=(x:Range,k:number)=>mul(x,[k,k]);
const norm=(x:Range)=>Math.max(Math.abs(x[0]),Math.abs(x[1]));
function power(x:Range,k:number):Range{
  if(!k)return one;
  const a=x[0]**k,b=x[1]**k;
  if(x[0]<=0&&x[1]>=0){
    if(k<0)return unknown;
    if(k%2===0)return [0,Math.max(a,b)];
  }
  return [Math.min(a,b),Math.max(a,b)];
}
function chain(a:Jet,x:Range,d:Range,dd:Range):Jet{
  return {x,d:mul(d,a.d),dd:add(mul(dd,power(a.d,2)),mul(d,a.dd))};
}
function pow(a:Jet,k:number):Jet{
  if(k===0)return {x:one,d:zero,dd:zero};
  if(k===1)return a;
  return chain(a,power(a.x,k),times(power(a.x,k-1),k),times(power(a.x,k-2),k*(k-1)));
}
function combine(op:string,a:Jet,b:Jet):Jet{
  if(op==='+'||op==='-')return {x:binary(op,a.x,b.x),d:binary(op,a.d,b.d),dd:binary(op,a.dd,b.dd)};
  if(op==='/')return combine('*',a,pow(b,-1));
  return {x:mul(a.x,b.x),d:add(mul(a.x,b.d),mul(a.d,b.x)),
    dd:add(add(mul(a.x,b.dd),mul(a.dd,b.x)),times(mul(a.d,b.d),2))};
}
function apply(op:string,a:Jet):Jet{
  const x=a.x,y=unary(op,x);
  switch(op){
    case '+':return a;
    case '-':return {x:y,d:times(a.d,-1),dd:times(a.dd,-1)};
    case 'abs':return x[0]>=0?a:x[1]<=0?apply('-',a):{x:y,d:unknown,dd:unknown};
    case 'sin':return chain(a,y,unary('cos',x),times(y,-1));
    case 'cos':return chain(a,y,times(unary('sin',x),-1),times(y,-1));
    case 'exp':return chain(a,y,y,y);
    case 'log':case 'ln':return chain(a,y,div(one,x),times(power(x,-2),-1));
    case 'sqrt':return chain(a,y,times(div(one,y),.5),times(power(y,-3),-.25));
    case 'sinh':case 'cosh':return chain(a,y,unary(op==='sinh'?'cosh':'sinh',x),y);
    case 'tan':case 'tanh':{
      const k=op==='tan'?1:-1,d=add(one,times(power(y,2),k));
      return chain(a,y,d,times(mul(y,d),2*k));
    }
    case 'atan':case 'atanh':{
      const k=op==='atan'?1:-1,d=div(one,add(one,times(power(x,2),k)));
      return chain(a,y,d,times(mul(x,power(d,2)),-2*k));
    }
    case 'asin':case 'acos':case 'asinh':case 'acosh':{
      const k=op==='asin'||op==='acos'?-1:1;
      const s=op==='acosh'?sub(power(x,2),one):add(one,times(power(x,2),k));
      const d=div(op==='acos'?[-1,-1]:one,unary('sqrt',s));
      return chain(a,y,d,times(mul(x,power(d,3)),-k));
    }
    default:return {x:y,d:unknown,dd:unknown};
  }
}
const constant=(x:number):Jet=>({x:[x,x],d:zero,dd:zero});

// Compile an iterative postfix program once. A long left-associated sum
// must not recurse through either construction or evaluation.
function program(root:Expr,values:Map<Expr,number>){
  const local=(node:Expr,x:Range,y:Range,du:number,dv:number):Jet=>{
    const other=node.op==='local'&&node.axis===1,k=other?dv:du;
    return {x:other?y:x,d:[k,k],dd:zero};
  };
  if(root.op==='local')return (x:Range,y:Range=x,du=1,dv=0)=>local(root,x,y,du,dv);
  if(values.has(root)){
    const c=constant(values.get(root)!);
    return ()=>c;
  }
  const pending:Expr[]=[root],ops:Expr[]=[];
  while(pending.length){
    const node=pending.pop()!;
    ops.push(node);
    if(node.op==='binary')pending.push(node.a,node.b);
    else if(node.op==='power'||node.op==='unary')pending.push(node.a);
  }
  ops.reverse();
  return (u:Range,v:Range=u,du=1,dv=0)=>{
    const stack:Jet[]=[];
    for(const node of ops){
      switch(node.op){
        case 'local':stack.push(local(node,u,v,du,dv));break;
        case 'unary':stack.push(apply(node.operator,stack.pop()!));break;
        case 'power':stack.push(pow(stack.pop()!,node.exponent));break;
        case 'binary':{
          const b=stack.pop()!;
          stack.push(combine(node.operator,stack.pop()!,b));
          break;
        }
        default:stack.push(constant(values.get(node)??NaN));
      }
    }
    return stack[0];
  };
}
// For a linear phase, |(sin(a*t+b))''| and |(cos(a*t+b))''|
// never exceed a². Compute this once per map. The domain and phase
// guards still run on every ambiguous interval.
function simpleCurvature(node:Expr,values:Map<Expr,number>){
  function slope(e:Expr,depth=0):number{
    if(depth>24)return NaN;
    if(e.op==='local')return 1;
    if(values.has(e))return 0;
    if(e.op==='unary'&&(e.operator==='-'||e.operator==='+'))return slope(e.a,depth+1);
    if(e.op==='binary'){
      if(e.operator==='+'||e.operator==='-')return slope(e.a,depth+1)+slope(e.b,depth+1);
      if(e.operator==='*'){
        if(values.has(e.a))return Math.abs(values.get(e.a)!)*slope(e.b,depth+1);
        if(values.has(e.b))return Math.abs(values.get(e.b)!)*slope(e.a,depth+1);
      }
    }
    return NaN;
  }
  if(node.op==='unary'&&(node.operator==='sin'||node.operator==='cos'))return slope(node.a)**2;
  return Number.isFinite(slope(node))?0:NaN;
}
// Directional interval jets enclose all derivatives on the same rectangle.
// Polarization recovers the mixed term. A coordinate depending on just
// one axis has identically zero mixed derivative.
export function surfaceBound(coords:readonly Expr[],values:Map<Expr,number>,frame?:readonly (readonly number[])[],unitWeight=false){
  const programs=coords.map(x=>program(x,values));
  const sum=(v:Jet[])=>v.reduce((a,b)=>combine('+',a,b));
  return (a:number,b:number,c:number,d:number)=>{
    const direction=(du:number,dv:number)=>{
      const v=programs.map(f=>f([a,b],[c,d],du,dv));
      const w=v.length===4&&!unitWeight?(frame?sum(v):v[3]):undefined;
      return [0,1,2].map(j=>{
        const x=frame?sum(v.map((q,i)=>combine('*',q,constant(frame[i][j])))):v[j];
        return w?combine('/',x,w):x;
      });
    };
    const x=direction(1,0),y=direction(0,1);
    const pure=(j:Jet)=>j.d[0]===0&&j.d[1]===0;
    const coupled=x.map((p,i)=>!pure(p)&&!pure(y[i]));
    let uv=0,diagonal=0;
    if(coupled.includes(true)){
      const plus=direction(1,1),minus=direction(1,-1);
      uv=Math.hypot(...plus.map((p,i)=>coupled[i]?norm(sub(p.dd,minus[i].dd))/4:0));
      const constantDerivative=(row:Jet[])=>row.every(p=>Number.isFinite(p.d[0])&&p.d[0]===p.d[1]&&norm(p.dd)===0);
      if(constantDerivative(minus))diagonal=1;
      else if(constantDerivative(plus))diagonal=-1;
    }
    const second=(row:Jet[])=>Math.hypot(...row.map(p=>norm(p.dd)));
    return {box:x.map(p=>p.x),u:x.map(p=>p.d),v:y.map(p=>p.d),uu:second(x),uv,vv:second(y),diagonal};
  };
}

export function arcBound(coords:readonly Expr[],values:Map<Expr,number>,frame?:readonly (readonly number[])[],unitWeight=false){
  if(coords.length===3&&!frame){
    const m=Math.hypot(...coords.map(x=>simpleCurvature(x,values)));
    if(Number.isFinite(m))return (l:number,r:number)=>m*(r-l)**2/8;
  }
  const programs=coords.map(x=>program(x,values));
  const sum=(v:Jet[])=>v.reduce((a,b)=>combine('+',a,b));
  return (l:number,r:number)=>{
    const args:Range=[l,r],v=programs.map(f=>f(args));
    const w=v.length===4&&!unitWeight?(frame?sum(v):v[3]):undefined;
    let m=0;
    for(let j=0;j<3;j++){
      const a=frame?sum(v.map((q,i)=>combine('*',q,constant(frame[i][j])))):v[j];
      const d2=norm((w?combine('/',a,w):a).dd);
      m+=d2*d2;
    }
    return Math.sqrt(m)*(r-l)**2/8;
  };
}
