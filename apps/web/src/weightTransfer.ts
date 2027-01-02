import type {Equation,EvaluationReply} from '@projective3d/contracts';
import {packWeightLift,unpackWeightLift,worldEquation} from '@projective3d/library';
import type {DetailRequest} from './viewDetail.ts';

type Lift=NonNullable<ReturnType<typeof packWeightLift>>;
type Packet=EvaluationReply&{weightLifts?:Map<string,Lift>};
export type DetailPacket=DetailRequest&{weightLift?:Lift};

// The fifth variable h denotes the exact weight sum. Keep every original
// slot, including w, so formula ordering never depends on the current view.
export function compactWeightTerms(e:Equation){
  return packWeightLift(e)?.affine.map(({coefficient,powers})=>({
    coefficient,powers:[...powers,e.degree-powers.reduce((a,b)=>a+b,0)],
  }));
}

export function packDetailRequest(request:DetailRequest):DetailPacket{
  const {source}=request,{value}=source;
  if(source.inputs||value.kind!=='surface'||value.equations?.length!==1)return request;
  const weightLift=packWeightLift(value.equations[0]);
  if(!weightLift)return request;
  return {...request,weightLift,source:{...source,value:{...value,equations:undefined}}};
}

export function unpackDetailRequest(packet:DetailPacket):DetailRequest{
  if(!packet.weightLift)return packet;
  const {weightLift,source,...view}=packet;
  return {...view,source:{...source,value:{...source.value,equations:[unpackWeightLift(weightLift)]}}};
}

// Send the reversible affine lift instead of the dense layer. When
// available, retain an inexpensive world form too. Restore the original
// frame before the document session gets the reply.
export function packWeightReply(reply:EvaluationReply):Packet{
  let weightLifts:Map<string,Lift>|undefined;
  const results=reply.results.map(row=>{
    const [id,r]=row;
    if(r.status!=='valid'||r.value.kind!=='surface'||r.value.equations?.length!==1)return row;
    const e=r.value.equations[0],lift=packWeightLift(e);
    if(!lift)return row;
    let equations;
    if(!lift.denseWorld&&!lift.spatialPower)try{
      const world=worldEquation(e);
      if(world.terms.length*4<lift.termCount)equations=[world];
    }catch{/* A compact affine lift needs no world expansion. */}
    (weightLifts??=new Map()).set(id,lift);
    return [id,{...r,value:{...r.value,equations}}] as const;
  });
  return weightLifts?{...reply,results,weightLifts}:reply;
}

export function unpackWeightReply(packet:Packet):EvaluationReply{
  if(!packet.weightLifts)return packet;
  const {weightLifts,...reply}=packet;
  return {...reply,results:reply.results.map(row=>{
    const [id,r]=row,lift=weightLifts.get(id);
    if(!lift||r.status!=='valid')return row;
    return [id,{...r,value:{...r.value,equations:[unpackWeightLift(lift)]}}] as const;
  })};
}
