import {integrationReplay,type NumericBall} from './ball.ts';
import type {Register} from './jet-nd.ts';
import type {JetProgram} from './jet-program.ts';
import type {OdeOptions} from './ode.ts';

// The validated tape is a private, pre-solve snapshot. Only registers
// created here may carry a radius. A literal or caller-supplied object
// cannot override it, even if its displayed midpoint happens to agree.
const sources=new WeakMap<Register,NumericBall>();
export const constantEnclosure=(register:Register)=>sources.get(register);

const binary=(op:string)=>op==='+'||op==='-'||op==='*'||op==='/';
const levels=[384n,768n,1152n] as const;

/** Fold only state- and time-independent registers. The floating solver
 * uses their DD words. The independent Taylor solve consumes the complete
 * ball at each use. No trajectory sample or rounded intermediate is fed
 * back into the wider arithmetic. */
export function prepareConstants(program:JetProgram,budget:OdeOptions['budget']){
  const fixed:boolean[]=[];
  let count=0,needed=false;
  for(const {op,a,b,literal} of program.registers){
    const constant=op==='constant'||op!=='local'&&!!fixed[a]&&(!binary(op)||fixed[b]);
    fixed.push(constant);
    if(constant){
      ++count;
      if(op!=='constant'||literal!==undefined)needed=true;
    }
  }
  if(!needed)return;
  if(count>2048)throw new RangeError('高精度常量重算超过寄存器预算');
  const charge=Math.ceil(count/128);
  const expired=()=>budget?.deadlineMs!==undefined&&performance.now()>budget.deadlineMs;
  for(const bits of levels){
    if(budget){
      if(expired()||!(budget.remaining>=charge))throw new RangeError('高精度常量重算超过预算');
      budget.remaining-=charge;
    }
    const replay=integrationReplay(bits),slots:number[]=[],registers:Register[]=[];
    let uncertain=false;
    try{
      for(const [i,r] of program.registers.entries()){
        if(!fixed[i]){registers.push(r);continue;}
        const {op,a,b,high,low,literal}=r;
        if(!Number.isFinite(high)||!Number.isFinite(low))throw new RangeError('常量非有限');
        // Evaluate every guard, even on registers absent from the outputs.
        const slot=op==='constant'?literal===undefined?replay.words(high,low):replay.literal(literal):
          binary(op)?replay.binary(op,slots[a],slots[b]):replay.unary(op==='neg'?'-':op,slots[a]);
        slots[i]=slot;
        const value=replay.value(slot);
        // Even a small absolute residual can dominate a future divisor.
        // For a true zero, allow the final tiny outer interval to pass
        // to the Taylor guards; those still reject division through zero.
        const scale=bits===1152n&&!value.mid.hi?1:Math.abs(value.mid.hi);
        if(value.radius>1e-30*scale)uncertain=true;
        const register={op:'constant',a:-1,b:-1,sign:1,high:value.mid.hi,low:value.mid.lo};
        Object.freeze(value.mid);
        sources.set(register,Object.freeze(value));
        registers.push(register);
        if(expired())throw new RangeError('高精度常量重算超过预算');
      }
    }catch(error){
      // A divisor may straddle zero only because of an upstream lost
      // digit. True singularities fail again at the final precision.
      if(!(error instanceof RangeError)||bits===1152n||expired())throw error;
      continue;
    }
    if(uncertain){
      if(bits===1152n)throw new RangeError('常量误差超过高精度重算预算');
      continue;
    }
    for(const r of registers)Object.freeze(r);
    Object.freeze(program.results);
    Object.assign(program,{registers:Object.freeze(registers)});
    Object.freeze(program);
    return {elevated:bits>384n};
  }
}
