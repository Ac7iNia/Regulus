import type {ConstructionDefinition,ConstructionResult,GeometryValue,KernelPort,NumericCertificate,ScalarValue} from '@projective3d/contracts';
import {output} from '@projective3d/library';
import {apply,normalize,pairs,product,projectiveValue,transformLine,transpose,wedge} from './numeric-projective.ts';
import {checkedInverse,dual,matrixNorm,projectiveInput} from './numeric-polarity.ts';
import {mapInputs,worldAction} from './numeric-map-action.ts';
import {exactZero,knownZeros,structuralZeros} from './numeric-map-horizon.ts';
import {formMatrix,pullback,readMatrix,skew,type Matrix,type Row} from './numeric-map-matrix.ts';
import {linearSpan,spanFamily,spanTools} from './numeric-map-span.ts';
import {familyData,kernelBasis,resolvedLine,secants,section,through,type Family} from './numeric-line-section.ts';
import {affineSection,basisMember,quadraticComplex,quadraticFamily} from './numeric-line-quadratic.ts';
import {NumericCheck,uncertain} from './numeric-vector.ts';
import {DomainError,numberOf} from './quantities.ts';

export const lineTools=new Set([...spanTools,'SpecialComplex','LineCongruence','Regulus','Transversals','Transversals1',
  'Transversals2','Transversals3','Transversals5','ComplexThrough','ComplexMatrix','BaryComplexMatrix','BaryComplexMatrixPoints',
  'FamilyNullPlane','FamilyNullPole','FamilyNullLine','FirstAxis','FirstMember','MemberThrough','OppositeRegulus',
  'CongruenceComplexes','IntersectFamilies','TransformFamily','MapImageFamily','MapStrictImageFamily','MapPreimageFamily','BaryTransformFamily','BaryTransformFamilyPoints',
  'BattagliniComplex','BattagliniComplexSphere','BattagliniComplexSpheres']);
export const lineParameters=new Set(['LineComplex','BaryLineComplex','BaryLineComplexPoints','Axis','MemberLine',
  'FreeLine','FreeLineChart','MemberThroughXY','MemberThroughChart','MemberPartial','MemberPartialChart',
  'ReyeComplex','ReyeComplexPoints','QuadraticSectionLine','ConicMember','SectionLine','SectionLineKlein','PencilMember','PlaneMember']);

function nullAtInfinity(family:GeometryValue,x:GeometryValue){
  // For a nonsingular alternating form the pole of w=0 is
  // J=(f23,-f13,f12,0). Check x=J, x(J)=0 or J wedge x=0 by support.
  const f=family.lineFamily?.constraints[0]?.map(exactZero)??knownZeros(family),z=knownZeros(x);
  if(!f||!z)return false;
  const j=[f[3],f[1],f[0],true];
  if(x.kind==='point')return pairs.every(([a,b])=>(j[a]||z[b])&&(j[b]||z[a]));
  if(x.kind==='plane')return j.every((zero,i)=>zero||z[i]);
  return pairs.every(([a,b],i)=>z[i]||j.every((zero,k)=>zero||k===a||k===b));
}
function polarity(f:Family,family:GeometryValue,x:GeometryValue,kernel:KernelPort,check:NumericCheck){
  if(f.constraints.length!==1)return uncertain();
  const m=skew(f.constraints[0]),{inv}=checkedInverse(m,check);
  const p=normalize(projectiveInput(x,kernel,check));
  if(x.kind==='line'||x.kind==='segment'){
    const l=dual(transformLine(m,p));
    const back=dual(transformLine(m,l)),scale=product(back,p)/product(p,p);
    if(!(Math.abs(scale)>check.resolution))return uncertain();
    check.measure(...back.map((v,i)=>v/scale-p[i]));
    return check.finish(output(kernel,projectiveValue('line',l,check,2*matrixNorm(m)**2,undefined,nullAtInfinity(family,x))));
  }
  const plane=x.kind==='point',map=plane?m:inv;
  const q=apply(map,p);
  check.measure(product(p,q),...apply(plane?inv:m,q).map((v,i)=>v-p[i]));
  return check.finish(output(kernel,projectiveValue(plane?'plane':'point',q,check,matrixNorm(map),undefined,nullAtInfinity(family,x))));
}

function lineChart(name:string,args:ScalarValue[],f:Family|undefined,check:NumericCheck){
  const index=name==='MemberThroughChart'?2:name==='MemberPartialChart'?3:4;
  const quadratic=name==='QuadraticSectionLine';
  const chart=quadratic?args[3]?.exact:name.endsWith('Chart')?args[index]?.exact:'0';
  const which=name==='MemberPartialChart'?args[4]?.exact:'0';
  if(!chart||!['0','1','2'].includes(chart)||which!=='0'&&which!=='1')return uncertain();
  const at=(a:number,b:number,h:number,w=1)=>chart==='1'?[h,a,b,w]:chart==='2'?[a,h,b,w]:[a,b,h,w];
  const [s,t,u,v]=args.map(numberOf),p=at(s,t,0);
  if(!f)return wedge(p,at(u,v,1));
  if(name.startsWith('MemberThrough'))return through(p,f.constraints,check);
  // With one coordinate free the Pluecker vector is affine in that
  // coordinate. Keep the unnormalized wedge scale until after solving.
  const base=wedge(p,which==='0'?at(u,0,1):at(0,u,1));
  const delta=wedge(p,which==='0'?at(0,1,0,0):at(1,0,0,0));
  if(quadratic){
    if(!f.quadratic)return uncertain();
    return affineSection(base,delta,args[4].exact,check,f.quadratic);
  }
  const slopes=apply(f.constraints,delta),best=Math.max(...slopes.map(Math.abs));
  if(!(best>check.resolution*Math.hypot(...delta)))return uncertain();
  const i=slopes.findIndex(x=>Math.abs(x)===best);
  const root=-product(f.constraints[i],base)/slopes[i];
  check.amplify(4*Math.hypot(...delta)/best);
  return base.map((x,j)=>x+root*delta[j]);
}

export function numericalFamily(d:ConstructionDefinition,values:readonly GeometryValue[],kernel:KernelPort,
  args:ScalarValue[]=[],refs:readonly GeometryValue[]=[],local?:NumericCertificate):ConstructionResult{
  const name=d.tool.name,check=new NumericCheck([...values,...refs],local);
  const {chart,objects}=mapInputs(name,values,kernel,check),[a,b]=objects;
  const family=(previewLineFamily:Family)=>check.finish({status:'valid',display:[],
    value:{kind:'lineFamily',points:[],approximate:true,previewLineFamily}});
  const line=(l:Row,rows:Matrix=[])=>{
    const p=resolvedLine(l,rows,check);
    return check.finish(output(kernel,projectiveValue('line',p,check)));
  };
  const pull=(row:Row,m:Matrix)=>{
    const r=transformLine(transpose(m),row);
    check.amplify(matrixNorm(transpose(m))**2/Math.max(...r.map(Math.abs)));
    return normalize(r);
  };
  if(name.includes('LineComplex')||name.includes('ComplexMatrix')){
    let row:Row;
    if(a){
      const q=formMatrix(readMatrix(a,kernel,true),true,check);
      row=pairs.map(([i,j])=>q[i][j]);
    }else{
      if(args.length!==6||new Set(args.filter(v=>v.exact!=='0').map(v=>v.dimension)).size>1)
        throw new DomainError('线丛需要六个同量纲系数');
      const raw=args.map(numberOf);
      check.amplify(1/Math.max(...raw.map(Math.abs)));
      row=normalize(raw);
    }
    const data=section([chart?pull(row,chart.inverse):row],check);
    if(!a&&!chart)structuralZeros.set(data,args.map(x=>x.exact==='0'));
    return family(data);
  }
  if(args.some(v=>v.dimension!==0))throw new DomainError('直线族参数要求纯数');
  if(spanTools.has(name))return family(spanFamily(name,objects,kernel,check));
  if(name.startsWith('ReyeComplex')||name.startsWith('BattagliniComplex'))
    return family(quadraticComplex(objects,args,kernel,check));
  if(name.startsWith('FreeLine'))return line(lineChart(name,args,undefined,check));
  if(name.includes('TransformFamily')||/^Map(?:StrictImage|Image|Preimage)Family$/.test(name)){
    if(a.plane&&name!=='MapImageFamily')return {status:'invalid',reason:'平面对应不能作用于空间直线族'};
    const h=worldAction(a,chart,kernel,check,name==='MapPreimageFamily'),f=familyData(b,kernel);
    check.amplify(h.condition);
    if(f.quadratic){
      const inverse=pairs.map(([i,j])=>wedge(h.inv[i],h.inv[j]));
      const forward=pairs.map(([i,j])=>wedge(h.world[i],h.world[j]));
      const q=pullback(f.quadratic,inverse),back=pullback(q,forward),s=matrixNorm(f.quadratic);
      check.amplify(s*matrixNorm(inverse)**2/matrixNorm(q));
      f.quadratic.forEach((row,i)=>check.measure(...row.map((x,j)=>(back[i][j]-x)/s)));
      return family(quadraticFamily(q,check));
    }
    if(f.basis&&f.basis.length>=2&&(f.linearSpan||b.lineFamily?.rank===0))
      return family(linearSpan(f.basis.map(p=>transformLine(h.world,p)),check));
    const rows=f.constraints.map(row=>pull(row,h.inv));
    return family(section(rows,check,f.axes?.map(p=>normalize(transformLine(h.world,p)))));
  }
  if(a.kind==='lineFamily'||a.kind==='kleinQuadric'){
    const f=familyData(a,kernel),rows=f.constraints;
    if(name==='QuadraticSectionLine')return line(lineChart(name,args,f,check));
    if(f.quadratic)return uncertain();
    if(name==='PencilMember'||name==='PlaneMember'){
      if(!f.basis||f.basis.length!==args.length+1||!f.linearSpan&&a.lineFamily?.rank!==0)return uncertain();
      const basis=f.basis,weights=[...args.map(numberOf),1];
      const p=apply(transpose(basis),weights);
      check.amplify(matrixNorm(basis)*Math.hypot(...weights)/Math.hypot(...p));
      return line(p,rows);
    }
    if(name==='ConicMember'||name.startsWith('SectionLine')){
      if(f.linearSpan||a.lineFamily?.rank===0)return uncertain();
      return line(basisMember(f,args,check),rows);
    }
    if(name.startsWith('FamilyNull'))return polarity(f,a,b,kernel,check);
    if(name==='IntersectFamilies'||name==='CongruenceComplexes'){
      const second=familyData(b,kernel);
      if(second.quadratic)return uncertain();
      const other=second.constraints;
      if(name==='CongruenceComplexes'&&(rows.length!==1||other.length!==1))return uncertain();
      return family(section([...rows,...other],check));
    }
    if(name==='OppositeRegulus'){
      if(rows.length!==3)return uncertain();
      return family(section(kernelBasis(rows,check).map(dual),check));
    }
    if(name==='MemberThrough')return line(through(projectiveInput(b,kernel,check),rows,check),rows);
    if(name.startsWith('MemberThrough')||name.startsWith('MemberPartial'))return line(lineChart(name,args,f,check),rows);
    const axis=name.endsWith('Axis');
    const choices=axis?f.axes??(rows.length===2?secants(rows.map(dual),[],check):undefined):f.members;
    const index=name.startsWith('First')?'1':args[0]?.exact;
    if(!index||!['1','2'].includes(index)||!choices?.[Number(index)-1])return uncertain();
    return line(choices[Number(index)-1],axis?[]:rows);
  }
  const lines=objects.map(v=>normalize(projectiveInput(v,kernel,check)));
  if(name==='ComplexThrough')return family(section(kernelBasis(lines,check),check));
  const axes=lines.length===1||lines.length===2&&Math.abs(product(lines[0],dual(lines[1])))>check.resolution?lines:undefined;
  return family(section(lines.map(dual),check,axes));
}
