import type {ConstructionDefinition,ConstructionResult,GeometryValue,KernelPort} from '@projective3d/contracts';
import {dd,ddAdd,ddSub,ddMul,ddDiv,numericCertificate,propagateCertificate,type DD} from '@projective3d/library';
import {ddBasis,words,high,add,sub,mul,dot,cross,length,scale,unitRound,origin,one,zero,type Triple} from './numeric-dd-basic-source.ts';
import {bounded,shapeCondition,trusted,uncertain} from './numeric-vector.ts';
import {finiteBasis,isIdealPoint,pointCoordinates} from './numeric-projective.ts';

export const correspondenceTools=new Set(['NearPoint','NearPointPoints','FarPoint','FarPointPoints']);

const abs=(x:DD)=>Math.abs(x.hi);
const sum=(xs:DD[])=>xs.reduce(ddAdd,zero);
const combine=(ps:readonly Triple[],weights:DD[])=>ps.reduce((p,v,i)=>add(p,mul(v,weights[i])),origin);

// Only certified inputs reach this path. Keep the four scalar branch labels
// exact, independently of the precision used for the positions.
export function numericalCorrespondence(d:ConstructionDefinition,inputs:readonly GeometryValue[],
    kernel:KernelPort):ConstructionResult{
  const far=d.tool.name.startsWith('Far'),raw=d.parameters.scalars;
  const index=raw?.length===1&&kernel.evaluate({protocolVersion:1,op:'real',source:raw[0]});
  const literal=index&&index.status==='exact'?(index.value as {exact?:string}).exact:undefined;
  if(!literal||!(far?/^[123]$/:/^[1234]$/).test(literal))
    return {status:'invalid',reason:far?'遐对应点序号须为 1 至 3':'迩对应点序号须为 1 至 4'};
  if(!inputs.every(trusted))return uncertain();
  const branch=Number(literal),input=inputs.at(-1)!,frame=inputs.slice(0,-1);
  const flipped=(i:number)=>far?i===0||i===branch:i===branch-1;
  // A display hint must never override the mathematical coordinates or
  // silently turn a finite point into an ideal direction.
  if(!input.approximate&&!input.coordinates)return uncertain();
  const source:GeometryValue=input.approximate?input:{
    kind:'point',points:[input.coordinates!],coordinates:input.coordinates};
  const ideal=isIdealPoint(source);
  if(input.approximate){
    if(ideal){
      const h=source.previewHomogeneous!;
      if(source.previewPoint||source.numericComponents||!h.every(Number.isFinite)||
          Math.max(...h.map(Math.abs))!==1)return uncertain();
    }else if(!source.previewPoint)return uncertain();
  }
  let extended=d.parameters.precisionMode==='dd'&&!ideal;
  // Do not manufacture low words from displayed coordinates. The same short
  // DD solve also reduces cancellation for certified f64 inputs.
  function read(v:GeometryValue):readonly Triple[]{
    if(extended){
      try{return ddBasis(v);}catch(e){
        if(!(e instanceof RangeError))throw e;
        extended=false;
      }
    }
    return finiteBasis(v,kernel).map(p=>words(p.map(x=>dd(x))));
  }
  const vertices=frame.flatMap(read);
  if(vertices.length!==4)return uncertain();
  const p=ideal?words(pointCoordinates(source,kernel).slice(0,3).map(x=>dd(x))):read(source)[0];
  const h=ideal?zero:one,unit=extended?unitRound:Number.EPSILON;
  const errors=inputs.map(v=>v.precision?.errorBound??0);
  const resolution=errors.reduce((a,b)=>a+b,32*unit);
  const shape=shapeCondition(vertices.map(high));
  if(!(shape*resolution<1))return uncertain();

  // Translate to vertex A before solving for affine weights. The gradients
  // are also the first three columns of the inverse homogeneous frame.
  const [a,b,c,e]=vertices,u=sub(b,a),v=sub(c,a),w=sub(e,a);
  const det=dot(u,cross(v,w)),inv=ddDiv(one,det);
  const gradients=[cross(v,w),cross(w,u),cross(u,v)].map(g=>mul(g,inv));
  gradients.unshift(sub(origin,gradients.reduce(add,origin)));
  const weights=(x:Triple,t:DD)=>{
    const y=sub(x,mul(a,t)),r=gradients.slice(1).map(g=>dot(g,y));
    return [ddSub(t,sum(r)),...r];
  };
  const lambda=weights(p,h),absolute=lambda.reduce((s,t)=>s+abs(t),0);
  const signed=lambda.map((x,i)=>flipped(i)?ddSub(zero,x):x);
  const den=sum(signed),size=Math.max(...vertices.map(scale));
  const gainW=gradients.reduce((s,g)=>s+length(g),0)*(scale(p)+size*absolute);
  // A rounded zero is not proof that the image is an ideal point.
  if(!(abs(den)>resolution*(absolute+gainW)))return uncertain();
  const q=mul(combine(vertices,signed),ddDiv(one,den)),previewPoint=high(q);
  if(!bounded(previewPoint))return uncertain();

  // For Q = sum(s_i lambda_i V_i)/den, dQ/dP is
  // J = sum(s_i (V_i-Q) grad(lambda_i)^t)/den.
  // dQ/dV_i = lambda_i (s_i I/den - J). Use Frobenius bounds to avoid
  // treating a well-localized source as uncertain merely because Q is large.
  const offsets=vertices.map(x=>sub(x,q));
  const columns=[0,1,2].map(j=>combine(offsets,gradients.map((g,i)=>
    ddDiv(flipped(i)?ddSub(zero,g[j]):g[j],den))));
  const jacobian=Math.hypot(...columns.map(length));
  const anchorGains=lambda.map(x=>abs(x)*(jacobian+1/abs(den))*size/scale(q));
  const gains=frame.length===1?[anchorGains.reduce((s,x)=>s+x,0)]:anchorGains;
  gains.push(jacobian*scale(p)/scale(q));
  const sourceDefect=length(sub(combine(vertices,lambda),p))/scale(p);
  const defect=(point:Triple)=>Math.max(sourceDefect,...weights(point,one).map((x,i)=>
    abs(ddSub(ddMul(x,den),signed[i]))/absolute));
  const residual=defect(q);
  const excess=gains.reduce((s,g,i)=>s+Math.max(0,g-1)*errors[i],0);
  const condition=Math.max(1,shape,absolute*size/(abs(den)*scale(q)),...gains);
  const bound=excess+condition*(residual+32*unit);
  const precision=numericCertificate('dd',residual,bound);
  const ddResult=extended&&propagateCertificate(inputs.map(v=>v.precision),precision).certified;
  // Recheck the delivered point after discarding low words.
  const rounded=ddResult?0:defect(words(previewPoint.map(x=>dd(x))));
  const actual=ddResult?precision:numericCertificate('f64',rounded,bound+rounded+Number.EPSILON);
  if(!propagateCertificate(inputs.map(v=>v.precision),actual).certified)return uncertain();
  return {status:'valid',value:{kind:'point',points:[],approximate:true,precision:actual,
    previewPoint,...ddResult&&{numericComponents:q}},display:[previewPoint]};
}
