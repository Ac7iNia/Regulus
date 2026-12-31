import type {ConstructionDefinition,ConstructionResult,GeometryValue,KernelPort} from '@projective3d/contracts';
import {dd,ddAdd as plus,ddSub as minus,ddMul as times,ddDiv as div,output,solveDD,type DD} from '@projective3d/library';
import {cross,ddBasis,direction,dot,length,mul,norm,one,rational,scale,sub,unitRound,words,zero,type Triple} from './numeric-dd-basic-source.ts';
import {abs,attempt,finish,fitDirection,inner,mean,neg,offset,point,readWords,simpleRoot,sourceError,sq,two} from './numeric-dd-fit.ts';
import {svdSmall} from './numeric-fit.ts';
import {checkFitPivot,fitPivot,negligibleTerms} from './numeric-branch.ts';

type Form=readonly DD[];
// Retain the local error scale while this numerical representative lives.
// An independently supplied world form has no such conditioning information.
const localForms=new WeakMap<Form,{origin:Triple;radius:DD;q:Form;error:number}>();
function terms([x,y,z]:Triple,w=one){
  return [sq(x),sq(y),sq(z),sq(w),times(x,y),times(x,z),times(x,w),times(y,z),times(y,w),times(z,w)];
}
const at=(q:Form,p:Triple)=>inner(q,terms(p));
const gradient=(q:Form,[x,y,z]:Triple,w=one):Triple=>[
  inner([times(two,q[0]),q[4],q[5],q[6]],[x,y,z,w]),
  inner([q[4],times(two,q[1]),q[7],q[8]],[x,y,z,w]),
  inner([q[5],q[7],times(two,q[2]),q[9]],[x,y,z,w])
];
// The middle coefficient of Q(p+t*d), independent of its scale.
function mixed([x,y,z]:Triple,[a,b,c]:Triple){
  return [times(two,times(x,a)),times(two,times(y,b)),times(two,times(z,c)),zero,
    plus(times(x,b),times(y,a)),plus(times(x,c),times(z,a)),a,plus(times(y,c),times(z,b)),b,c];
}

// Sensitivity in the unit world coefficient chart. The worst singular
// direction need not be excited by the one uncertain point. For A = U S V^T
// with balanced rows, ||A^+ e_i|| = ||(A_i V) / S²||. Weight each RHS
// perturbation by that column norm (and undo the row balancing once).
function pointSensitivity(inputs:readonly GeometryValue[],anchors:readonly Triple[],q:Form){
  const rows=anchors.map(p=>terms(p).map(t=>t.hi)),spectrum=svdSmall(rows);
  if(!spectrum?.converged)return Infinity;
  const {singularValues:s,rowScales,right}=spectrum;
  if(!(s[8]-s[9]>64*Number.EPSILON*s[0]))return Infinity;
  const size=Math.hypot(...q.map(abs));
  let estimate=0;
  for(const [i,p] of anchors.entries()){
    const influence=Math.hypot(...right.slice(0,9).map((v,k)=>
      rows[i].reduce((t,x,j)=>t+x*v[j],0)/(rowScales[i]*s[k])**2));
    const v=inputs[i],h=v.coordinates??v.points[0];
    // Small integer numerators and denominators are exactly loaded.
    // Include the two quotient evaluations and affine division in DD.
    const small=!v.approximate&&h?.every(x=>/^[+-]?\d{1,15}(?:\/\d{1,15})?$/.test(typeof x==='string'?x:x[0]));
    const radius=(small?2*unitRound:sourceError(v))*scale(p);
    const backward=abs(at(q,p))+length(gradient(q,p))*radius;
    estimate+=influence*backward/size;
  }
  return estimate;
}

function fit(inputs:readonly GeometryValue[],lines:boolean,kernel:KernelPort){
  if(inputs.length!==(lines?3:9))return;
  const bases=inputs.map(ddBasis),center=mean(bases.flat());
  const axes=lines?bases.map(direction):[];
  const anchors=bases.map(([p],i)=>lines?offset(p,axes[i],dot(sub(center,p),axes[i])):p);
  const origin=mean(anchors),relative=anchors.map(p=>sub(p,origin));
  const radius=norm(relative.reduce((a,b)=>length(a)>length(b)?a:b));
  const local=relative.map(p=>mul(p,div(one,radius)));
  let separation=1;
  if(lines)for(let i=0;i<3;i++)for(let j=0;j<i;j++)
    separation=Math.min(separation,abs(dot(cross(axes[i],axes[j]),sub(local[i],local[j]))));
  if(!(separation>0))return;
  const rows=lines?local.flatMap((p,i)=>[terms(p),mixed(p,axes[i]),terms(axes[i],zero)]):local.map(p=>terms(p));
  const {q,residual,estimate}=fitDirection(rows);
  // First-order perturbations of each original constraint at the solution,
  // including the lever arm from an endpoint to the chosen line anchor.
  const errors=local.flatMap((p,i)=>{
    const [a,b]=bases[i],e=sourceError(inputs[i]),g=length(gradient(q,p));
    if(!lines)return [g*scale(a)*e/radius.hi];
    const d=axes[i],directionError=e*(scale(a)+scale(b))/length(sub(b,a));
    // The point at the nominal parameter remains on the perturbed line.
    // Its uncertainty is an interpolation of the two endpoint uncertainties.
    const t=dot(sub(anchors[i],a),d).hi/length(sub(b,a));
    const anchorError=e*(Math.abs(1-t)*scale(a)+Math.abs(t)*scale(b))/radius.hi;
    const h=length(gradient(q,d,zero));
    return [g*anchorError,h*anchorError+g*directionError,h*directionError];
  });
  const condition=Math.max(1,scale(origin)/radius.hi,1/separation);
  const bound=Math.max(estimate(errors),condition*Math.max(...inputs.map(sourceError)));
  const shift=mul(origin,div(neg(one),radius)),world=q.slice();
  [world[6],world[8],world[9]]=mul(gradient(q,shift),radius);
  world[3]=times(at(q,shift),sq(radius));
  const largest=world.reduce((x,y)=>abs(x)>abs(y)?x:y);
  // Maintain the same oriented equation as the ordinary affine +/- slots.
  const first=world[fitPivot(world.map(x=>x.hi),unitRound)];
  if(!first)return;
  const divisor=first.hi*largest.hi<0?neg(largest):largest;
  const components=world.map(x=>div(x,divisor)),previewQuadric=components.map(x=>x.hi);
  // Re-evaluate the expanded, normalized world form at the original points.
  // Two supplied endpoints and a point beyond them check the entire line.
  let defect=residual;
  const probes=bases.flatMap(([p,r],i)=>lines?[p,r,offset(anchors[i],axes[i],plus(radius,norm(sub(p,r))))]:[p]);
  checkFitPivot(previewQuadric,unitRound,(prefix,limit)=>
    probes.every(p=>negligibleTerms(previewQuadric,terms(p).map(abs),prefix,limit)));
  for(const x of probes){
    const size=radius.hi**2+length(sub(x,origin))**2;
    const gain=abs(largest)/size;
    const expanded=terms(x);
    defect=Math.max(defect,abs(inner(components,expanded))*gain);
    // A good DD carrier cannot compensate for world coefficients that
    // erase the entire feature when rounded for the analytic renderer.
    const rounded=expanded.reduce((s,t,j)=>s+t.hi*previewQuadric[j],0);
    if(!(Math.abs(rounded)*gain<=1e-9))return;
  }
  const worldError=lines?bound:pointSensitivity(inputs,anchors,components);
  const result=finish(inputs,output(kernel,{kind:'quadric',points:[],approximate:true,previewQuadric}),components,
    defect,worldError+16*unitRound*condition**2);
  if(result)localForms.set(components,{origin,radius,q,error:bound});
  return result;
}

function center(inputs:readonly GeometryValue[],q:Form){
  const matrix=[[times(two,q[0]),q[4],q[5]],[q[4],times(two,q[1]),q[7]],[q[5],q[7],times(two,q[2])]];
  const spectrum=svdSmall(matrix.map(row=>row.map(x=>x.hi)));
  if(!spectrum?.converged)return;
  const least=spectrum.singularValues[2]*Math.min(...spectrum.rowScales);
  if(!(least>0))return;
  const p=words(solveDD(matrix.flat(),[q[6],q[8],q[9]].map(neg)));
  const residual=length(gradient(q,p))/scale(p);
  // A coefficient perturbation changes both the Hessian and the RHS.
  const estimate=(Math.hypot(2*length(p),1)*sourceError(inputs[0])*Math.hypot(...q.map(abs))/scale(p)+residual)/least;
  return point(inputs,p,residual,estimate);
}

function section(inputs:readonly GeometryValue[],q:Form,branch:string){
  if(branch!=='1'&&branch!=='2')return;
  const basis=ddBasis(inputs[0]),[p,end]=basis,d=direction(basis);
  const a=inner(q,terms(d,zero)),b=dot(gradient(q,p),d),c=at(q,p);
  const lineError=sourceError(inputs[0]),surfaceError=sourceError(inputs[1]);
  const directionError=lineError*(scale(p)+scale(end))/length(sub(end,p));
  const noise=surfaceError+directionError*length(gradient(q,d,zero))+16*unitRound;
  const root=simpleRoot(a,b,c,branch,noise);
  if(!root)return;
  const {t}=root;
  const hit=offset(p,d,t),g=gradient(q,hit),s=scale(hit);
  const drift=scale(p)*lineError+abs(t)*directionError;
  const defect=abs(at(q,hit)),slope=abs(dot(g,d));
  const local=inputs[1].numericComponents&&localForms.get(inputs[1].numericComponents);
  const x=local?mul(sub(hit,local.origin),div(one,local.radius)):hit;
  const response=local?local.radius.hi/abs(dot(gradient(local.q,x),d)):1/slope;
  const radius=(defect+length(g)*drift)/slope+Math.hypot(...terms(x).map(abs))*(local?.error??surfaceError)*response;
  const extent=inputs[0].extent;
  if((extent==='segment'||extent==='ray')&&t.hi<=radius||
    extent==='segment'&&minus(norm(sub(end,p)),t).hi<=radius+drift)return;
  const residual=Math.max(defect/(s*s),length(cross(sub(hit,p),d))/s,root.residual);
  return point(inputs,hit,residual,(radius+drift)/s);
}

export function ddQuadric(d:ConstructionDefinition,inputs:readonly GeometryValue[],kernel:KernelPort):ConstructionResult|undefined{
  const name=d.tool.name;
  if(d.parameters.precisionMode!=='dd')return;
  return attempt(()=>{
    if(name==='QuadricPoints'||name==='QuadricLines')return fit(inputs,name==='QuadricLines',kernel);
    if(name!=='QuadricCenter'&&name!=='IntersectLineQuadric')return;
    const surface=inputs[name==='QuadricCenter'?0:1];
    if(!surface.approximate&&name==='IntersectLineQuadric'&&surface.coefficients?.length===10){
      const form=surface.coefficients.map(rational),size=dd(Math.max(...form.map(abs)));
      return section(inputs,form.map(x=>div(x,size)),d.parameters.scalars?.[0]??'');
    }
    if(surface.previewQuadric?.length!==10)return;
    const q=readWords(surface,surface.previewQuadric);
    return name==='QuadricCenter'?center(inputs,q):section(inputs,q,d.parameters.scalars?.[0]??'');
  });
}
