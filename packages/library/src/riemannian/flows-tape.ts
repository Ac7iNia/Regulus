import type {NumericMode} from '@projective3d/contracts';
import {dd,type DD} from '../numeric/dd.ts';
import {JetProgram,type JetInstruction,type JetOrder} from '../numeric/jet-program.ts';

type Instruction=Exclude<JetInstruction,{op:'power'}>;
type Slots=readonly number[];

// Compile ordinary spatial derivatives once. At integration time only the
// resulting scalar field is evaluated, or lifted into a time Taylor series.
export class FlowTape {
  private code:Instruction[]=[];
  private ids=new Map<string,number>();
  private factors:number[]=[];
  private derivatives:number[][]=[];
  private domain=new Set<number>();
  readonly zero=this.constant(0);
  readonly one=this.constant(1);

  private emit(key:string,node:Instruction){
    const cached=this.ids.get(key);
    if(cached!==undefined)return cached;
    const slot=this.code.push(node)-1;
    this.ids.set(key,slot);
    return slot;
  }
  constant(x:number|DD,literal?:string){
    const value=typeof x==='number'?dd(x):x;
    // Distinct decimal sources can round to the same words. Do not allow
    // such a collision to trigger a symbolic cancellation on the tape.
    if(Number.isSafeInteger(value.hi)&&!value.lo&&String(value.hi)===literal)literal=undefined;
    return this.emit('c'+value.hi+','+value.lo+','+(literal??''),{op:'constant',value,literal});
  }
  locals(n:number,offset=0){
    return Array.from({length:n},(_,i)=>this.emit('x'+(i+offset),{op:'local',axis:i+offset}));
  }
  private unary(operator:string,a:number){
    return this.emit(operator+'('+a+')',{op:'unary',operator,a});
  }
  private binary(operator:string,a:number,b:number){
    return this.emit(a+operator+b,{op:'binary',operator,a,b});
  }
  neg(a:number){
    return a===this.zero?a:this.unary('-',a);
  }
  add(a:number,b:number){
    return a===this.zero?b:b===this.zero?a:this.binary('+',a,b);
  }
  sub(a:number,b:number){
    return a===b?this.zero:b===this.zero?a:a===this.zero?this.neg(b):this.binary('-',a,b);
  }
  mul(a:number,b:number){
    if(a===this.zero||b===this.zero)return this.zero;
    return a===this.one?b:b===this.one?a:this.binary('*',a,b);
  }
  div(a:number,b:number){
    if(b===this.one)return a;
    const result=this.binary('/',a,b);
    if(a!==this.zero)return result;
    this.domain.add(result);
    return this.zero;
  }
  positive(a:number){return this.unary('sqrt',a);}
  dot(x:Slots,y:Slots){
    return x.reduce((s,a,i)=>this.add(s,this.mul(a,y[i])),this.zero);
  }

  // A unary register has just one value operand. Its b slot is the factor
  // used by lowerJet's chain rule, possibly a *later* instruction (sqrt,
  // sin/cos), or the register itself (exp). Link these after substitution.
  inline(program:JetProgram,x:Slots){
    const {registers}=program,ids:number[]=[];
    for(const r of registers){
      const a=ids[r.a],b=ids[r.b];
      switch(r.op){
        case 'constant':ids.push(this.constant(dd(r.high,r.low),r.literal));break;
        case 'local':
          if(x[r.a]===undefined)throw new RangeError('坐标分量数不足');
          ids.push(x[r.a]);break;
        case '+':ids.push(this.add(a,b));break;
        case '-':
          if(a===b)this.domain.add(a);
          ids.push(this.sub(a,b));break;
        case '*':
          // Retain the operand suppressed by simplification, e.g. 0*(1/u).
          if(a===this.zero||b===this.zero)this.domain.add(a===this.zero?b:a);
          ids.push(this.mul(a,b));break;
        case '/':ids.push(this.div(a,b));break;
        case 'neg':ids.push(this.neg(a));break;
        default:ids.push(this.unary(r.op,a));
      }
    }
    registers.forEach((r,i)=>{
      if(r.b<0||this.code[ids[i]].op!=='unary'||['+','-','*','/'].includes(r.op))return;
      this.factors[ids[i]]=this.mul(this.constant(r.sign),ids[r.b]);
    });
    return program.results.map(i=>ids[i]);
  }

  // Memoized forward AD on the required subgraph only. Iterating an
  // explicit stack also covers long flat sums of implicit monomials.
  partial(id:number,axis:number){
    const d=this.derivatives[axis]??=[],stack=[id];
    while(stack.length){
      const i=stack.at(-1)!;
      if(d[i]!==undefined){stack.pop();continue;}
      const r=this.code[i];
      if(r.op==='constant'){d[i]=this.zero;continue;}
      if(r.op==='local'){d[i]=axis===r.axis?this.one:this.zero;continue;}
      const a=r.a;
      if(d[a]===undefined){stack.push(a);continue;}
      if(r.op==='unary'){
        const factor=r.operator==='abs'?this.div(a,i):this.factors[i];
        d[i]=r.operator==='-'?this.neg(d[a]):this.mul(factor,d[a]);
        continue;
      }
      const b=r.b;
      if(d[b]===undefined){stack.push(b);continue;}
      switch(r.operator){
        case '+':d[i]=this.add(d[a],d[b]);break;
        case '-':d[i]=this.sub(d[a],d[b]);break;
        case '*':d[i]=this.add(this.mul(d[a],b),this.mul(a,d[b]));break;
        case '/':{
          // d(y*b)=d(a), retaining the original denominator.
          const num=this.sub(d[a],this.mul(i,d[b]));
          d[i]=num===this.zero?this.zero:this.div(num,b);break;
        }
        default:throw new RangeError('未识别的微分运算');
      }
    }
    return d[id];
  }

  // A slope k means f(x+2*pi)=f(x)+2*pi*k for the selected axis.
  // Only prove seams from the defining expressions. A helical z=u or a
  // near-integral frequency must not be mistaken for a closed cylinder.
  periodic(outputs:Slots,axis:number){
    const slope:number[]=[];
    const integer=(i:number)=>{
      const q=this.code[i];
      if(q.op!=='constant')return NaN;
      const v=typeof q.value==='number'?q.value:q.value.lo?NaN:q.value.hi;
      return Number.isSafeInteger(v)?v:NaN;
    };
    for(const r of this.code){
      if(r.op==='constant'){slope.push(0);continue;}
      if(r.op==='local'){slope.push(Number(r.axis===axis));continue;}
      const a=slope[r.a];
      if(r.op==='unary'){
        slope.push(a===0?0:r.operator==='-'?-a:
          (r.operator==='sin'||r.operator==='cos')&&Number.isSafeInteger(a)?0:NaN);
        continue;
      }
      const b=slope[r.b];
      slope.push(a===0&&b===0?0:r.operator==='+'?a+b:r.operator==='-'?a-b:
        r.operator==='*'?a===0?integer(r.a)*b:b===0?integer(r.b)*a:NaN:NaN);
    }
    return [...outputs,...this.domain].every(i=>slope[i]===0);
  }

  // Discard differentiated intermediates unused by this field. Extra
  // roots preserve chart domains even when the final derivative vanishes.
  program(outputs:Slots,dimension:number,order:JetOrder,mode:NumericMode,keep:Slots=[]){
    const used=new Set([...outputs,...keep,...this.domain]),ids:number[]=[],code:JetInstruction[]=[];
    for(let i=this.code.length-1;i>=0;i--)if(used.has(i)){
      const r=this.code[i];
      if(r.op==='binary'||r.op==='unary')used.add(r.a);
      if(r.op==='binary')used.add(r.b);
    }
    this.code.forEach((r,i)=>{
      if(!used.has(i))return;
      ids[i]=code.length;
      code.push(r.op==='unary'?{...r,a:ids[r.a]}:r.op==='binary'?{...r,a:ids[r.a],b:ids[r.b]}:r);
    });
    return new JetProgram(code,outputs.map(i=>ids[i]),dimension,order,mode);
  }
}
