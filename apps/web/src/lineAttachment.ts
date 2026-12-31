import {atPoint,chartOf,coordinates,decode,inChart,inner,pointAt,sum,weights,type Candidate} from './lineAtlas.ts';
import type {Layer} from './lineLayers.ts';
import {roots,section,type Row} from './lineSpaceMath.ts';
import type {CardData,Study} from './lineStudy.ts';
import {chartPoint,displayPoint,type DisplayModel} from './specialCharts.ts';

// A partial layer must first be materialized by IntersectFamilies. Only
// the member command and its scalar arguments enter the construction.
export type Attachment=Candidate&{intersection?:[string,string]};
type FamilyLayer=Layer&{id:string;partial?:boolean;error?:boolean};
type Parametrization=(args:number[])=>Row|undefined;
const difference=(a:Row,b:Row)=>a.map((v,i)=>v-b[i]);
const finite=(v:Row)=>v.every(Number.isFinite);
const decimal=(v:number)=>v.toFixed(9).replace(/\.?0+$/,'')||'0';

// Bounded local least squares in the displayed chart. The hit can lie on
// a chord or triangle interior. Refine in the family's own parameters,
// never on the mesh. All tolerances here concern cursor feedback only.
function refine(seed:number[],at:Parametrization,project:(p:Row)=>Row|undefined,target:Row){
  function position(args:number[]){
    const p=at(args);
    return p&&project(p);
  }
  let args=seed,point=position(args);
  for(let step=0;step<10&&point;step++){
    const residual=difference(target,point),error=inner(residual,residual);
    if(error<1e-22)break;
    function column(i:number){
      const h=1e-6*Math.max(1,Math.abs(args[i])),next=args.slice();
      next[i]+=h;
      const q=position(next);
      return q&&difference(q,point!).map(x=>x/h);
    }
    const u=column(0),v=args.length===2?column(1):undefined;
    if(!u||args.length===2&&!v)break;
    const a=inner(u,u),x=inner(u,residual);
    if(!a)break;
    let delta=[x/a];
    if(v){
      const b=inner(u,v),c=inner(v,v),y=inner(v,residual),det=a*c-b*b;
      if(!(det>0))break;
      delta=[(x*c-y*b)/det,(y*a-x*b)/det];
    }
    if(!finite(delta))break;
    let improved=false;
    for(let t=1;t>=1/32;t/=2){
      const next=args.map((x,i)=>x+t*delta[i]),q=position(next);
      if(!q)continue;
      const r=difference(target,q);
      if(inner(r,r)<error){point=q;args=next;improved=true;break;}
    }
    if(!improved)break;
  }
  return args;
}

export function lineAttachment(base:CardData,study:Study,layers:readonly FamilyLayer[],model:DisplayModel|undefined,
  slot:number,owner:string,position:Row,preferred?:string):Attachment|undefined{
  if(!base.chart||base.error||position.length!==3||!finite(position)||!Number.isInteger(slot)||slot<0||slot>15||
    base.family.type!=='special'&&base.family.type!=='complex'||base.family.type==='special'&&slot>=4&&slot<8)return;
  owner=owner.replace(/^@layer\//,'').replace(/^@sample\/(.*)\/\d+$/,'$1');
  if(!owner||owner===base.id)return;
  const source=study.cards.find(c=>c.id===owner),layer=layers.find(l=>l.id===owner);
  if(!source?.cut||source.error||layer?.error)return;
  const family=source.cut;
  if(!family.real||family.quadratic||family.dimension<0||family.dimension>2)return;
  const card:CardData={id:owner,family,inside:[],chart:layer?.chart??(source.partial?source.cutChart:source.chart)};
  const native=pointAt(chartPoint(atPoint(position),model));
  const lift=sum(base.chart,weights(base.family.type,native));
  if(!finite(lift))return;
  function project(p:Row){
    const q=inChart(base,p);
    if(q)return pointAt(displayPoint(q,model));
  }
  let best:Attachment|undefined,distance=Infinity;
  function consider(id:string,args:string[],p?:Row){
    if(!p||!finite(p)||preferred&&preferred!==id)return;
    const q=project(p);
    if(!q)return;
    const r=difference(position,q),d=inner(r,r);
    if(d<distance){
      distance=d;
      best={owner,id,args,p};
      if(source?.partial&&!source.family.enumerated)best.intersection=[base.id,owner];
    }
  }
  if(family.type==='finite'){
    // Explicitly enumerated sets support MemberLine but not IntersectFamilies.
    // Retain the original ordinal, even when the visible subset is smaller.
    for(const [i,m] of family.members.entries()){
      const index=source.family.enumerated?source.family.members.indexOf(m):i;
      if(m.real&&index>=0)consider('MemberLine',[String(index+1)],m.preview);
    }
    return best;
  }
  function fit(id:string,seed:number[],at:Parametrization,encode:(args:number[])=>string[]){
    if(!finite(seed)||preferred&&preferred!==id)return;
    const args=refine(seed,at,project,position);
    if(args.some(x=>!Number.isFinite(x)||Math.abs(x)>1e12))return;
    const fixed=args.map(v=>Number(decimal(v)));
    consider(id,encode(fixed),at(fixed));
  }
  const columns=chartOf(card),pairs=columns&&decode(card,lift);
  if(columns&&pairs){
    if(family.type==='star'||family.type==='field'){
      fit('PlaneMember',[...pairs[0]],args=>sum(columns,[...args,1]),args=>args.map(decimal));
    }else if(family.type==='regulus'||family.type==='pencil'||family.type==='congruence'){
      // Each homogeneous pair has its own finite pivot, including [0:1].
      const pivot=pairs.map(([a,b])=>Number(Math.abs(b)>Math.abs(a)));
      const seed=pairs.map((p,i)=>p[1-pivot[i]]/p[pivot[i]]);
      const expand=(args:number[])=>args.flatMap((v,i)=>pivot[i]?[v,1]:[1,v]);
      fit(family.type==='congruence'?'GridMember':'RingMember',seed,
        args=>sum(columns,weights(family.type,expand(args))),args=>expand(args).map(decimal));
    }
  }
  if(best)return best;
  // Some real sections have no real projective parametrization in the
  // atlas. Use the same affine roots and ordering as the Klein section
  // tools. The kernel solves the polynomial again from the exact family.
  const basis=family.preview?.basis,k=basis&&coordinates(basis,lift);
  if(!basis||!k)return;
  if(family.type==='congruence'&&basis.length===4){
    const h=k.reduce((i,x,j)=>Math.abs(x)>Math.abs(k[i])?j:i,0);
    if(!k[h])return;
    for(let z=0;z<4;z++)if(z!==h){
      const [i,j]=[0,1,2,3].filter(t=>t!==z&&t!==h),cut=section(basis,i,j,z);
      for(const branch of [1,2])fit('SectionLine',[k[i]/k[h],k[j]/k[h]],
        ([x,y])=>roots(basis,cut,x,y).find(s=>s.branch===branch)?.p,
        ([x,y])=>[String(i+1),String(j+1),String(z+1),decimal(x),decimal(y),String(branch)]);
    }
  }else if((family.type==='regulus'||family.type==='series')&&k[2]){
    const extended=[...basis,[0,0,0,0,0,0]];
    for(const i of [0,1])for(const branch of [1,2]){
      const cut=section(extended,i,3,1-i);
      fit('ConicMember',[k[i]/k[2]],([x])=>roots(extended,cut,x,0).find(s=>s.branch===branch)?.p,
        ([x])=>[decimal(x),String(branch),String(i)]);
    }
  }
  return best;
}
