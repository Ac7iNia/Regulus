import type {ConstructionResult,GeometryValue,ParameterTerm,SurfaceSection} from '@projective3d/contracts';
import {add,coefficient,multiply,numeric,parsePolynomial,plus,sumTerms,times,type Polynomial,type Rational as Q} from './polynomial.ts';
import {compare,difference,divide,encode,negate,one,zero} from './roots.ts';
import {centralQuadric} from './quadric-chart.ts';
import {sectionPreview} from './surface-preview.ts';
import {clippedSection} from './section-clip.ts';
import {parameterAttachment} from './numeric-closest.ts';
import {numericPaths} from './numeric-path.ts';
import type {ParameterPath} from './numeric-parameter.ts';

type Terms=readonly ParameterTerm[];
const degree=(p:Terms)=>Math.max(...p.map(t=>t.powers[0]+t.powers[1]));
const scale=(p:Terms,k:Q)=>p.map(t=>({powers:t.powers,coefficient:encode(times(k,coefficient(t.coefficient)))}));
const bounds=(v:GeometryValue)=>v.parameterMap!.realPlotRanges.map(s=>coefficient(parsePolynomial(s,[])[0]?.coefficient??'0'));

const det=(a:Q,b:Q,c:Q,d:Q)=>difference(times(a,d),times(b,c));
function projection(p:readonly Terms[],axis:number,w:Q){
  return p.slice(0,3).filter((_,i)=>i!==axis).map(poly=>['1,0','0,1','0,0'].map(k=>
    divide(coefficient(poly.find(t=>t.powers.join()===k)?.coefficient??'0'),w)));
}

// Intersect axis-aligned inequalities exactly. Keep only the slanted
// edges which actually cut the remaining parameter rectangle.
function restrictBox(A:Q[],B:Q[],rows:Q[][]){
  const box=A.slice();
  const limits:Q[][]=[];
  for(let i=0;i<2;i++){
    const r=rows[i];
    if(r[0][0]&&r[1][0])continue;
    const j=r[0][0]?0:1;
    for(let k=0;k<2;k++){
      const x=divide(difference(B[2*i+k],r[2]),r[j]);
      const m=2*j+(r[j][0]<0n?1-k:k);
      if(compare(x,box[m])*(m%2?-1n:1n)>0n)box[m]=x;
    }
  }
  for(let i=0;i<2;i++){
    const r=rows[i];
    if(!r[0][0]||!r[1][0])continue;
    for(let k=0;k<2;k++){
      const x=[0,1].reduce((s,j)=>plus(s,times(r[j],box[2*j+(r[j][0]<0n?1-k:k)])),r[2]);
      if(compare(x,B[2*i+k])*(k?1n:-1n)>0n){
        const line=[r[0],r[1],difference(B[2*i+k],r[2])];
        limits.push(k?line:line.map(negate));
      }
    }
  }
  return {box,limits};
}

function compose(poly:Terms,rows:Q[][]):Terms{
  const constant=(value:Q):Polynomial=>new Map([['0,0',{powers:[0,0],value}]]);
  const powers=rows.map(row=>{
    const linear:Polynomial=new Map();
    [[1,0],[0,1],[0,0]].forEach((p,i)=>{if(row[i][0])linear.set(p.join(),{powers:p,value:row[i]});});
    const cache=[constant(one)];
    return (k:number)=>{
      while(cache.length<=k)cache.push(multiply(cache.at(-1)!,linear,8));
      return cache[k];
    };
  });
  let result:Polynomial=new Map();
  for(const {powers:[i,j],coefficient:c} of poly){
    const term=multiply(powers[0](i),powers[1](j),8);
    result=add(result,multiply(term,constant(coefficient(c)),8));
  }
  return [...result.values()].filter(t=>t.value[0]).map(({powers:[i,j],value})=>({
    powers:[i,j],coefficient:encode(value),
  }));
}

// Two independent affine world coordinates determine a unique change
// of parameters. Only then may the third coordinates be subtracted.
function restriction(a:readonly Terms[],b:readonly Terms[],A:Q[],B:Q[]){
  if(degree(a[3])!==0||degree(b[3])!==0)return;
  const w=coefficient(a[3][0].coefficient),t=coefficient(b[3][0].coefficient);
  const nonlinear=[0,1,2].filter(i=>degree(a[i])>1||degree(b[i])>1);
  if(nonlinear.length!==1)return;
  const k=nonlinear[0];
  if(Math.max(degree(a[k]),degree(b[k]))>8)return;
  const [x,y]=projection(a,k,w),[u,v]=projection(b,k,t);
  const d=det(u[0],u[1],v[0],v[1]);
  if(!d[0]||!det(x[0],x[1],y[0],y[1])[0])return;
  x[2]=difference(x[2],u[2]);y[2]=difference(y[2],v[2]);
  const rows=[
    x.map((a,i)=>divide(det(a,u[1],y[i],v[1]),d)),
    y.map((b,i)=>divide(det(u[0],x[i],v[0],b),d)),
  ];
  const domain=restrictBox(A,B,rows);
  const identity=rows.every((r,i)=>r.every((q,j)=>!compare(q,i===j?one:zero)));
  const other=identity?b[k]:compose(b[k],rows);
  return {...domain,poly:sumTerms([scale(a[k],t),scale(other,negate(w))])};
}

export function graphIntersection(inputs:readonly GeometryValue[],paths:ParameterPath[],n:number):ConstructionResult|undefined{
  if(inputs.length!==2||paths.length!==2||inputs.some(v=>v.parameterMap?.variables.length!==2))return;
  const [left,right]=paths;
  if(!left.components||!right.components)return;
  const [A,B]=inputs.map(bounds);
  const forward=restriction(left.components,right.components,A,B);
  if(!forward)return;
  const reverse=forward.limits.length?restriction(right.components,left.components,B,A):undefined;
  const swap=reverse&&reverse.limits.length<forward.limits.length;
  const {box,poly,limits}=swap?reverse:forward,a=swap?right:left;
  if(!a.components||poly.length>45||degree(poly)<2||degree(poly)>8)return;
  const value:GeometryValue={kind:'curve',points:[],approximate:true};
  const unavailable:ConstructionResult={status:'valid',value,display:null,
    displayReason:'当前参数区间未找到稳定的实分支, 不能判定交集为空'};
  if([0,2].some(i=>compare(box[i],box[i+1])>0n))return unavailable;
  if([0,2].some(i=>!compare(box[i],box[i+1])))return;
  if(degree(poly)===2){
    const c=centralQuadric([
      {degree:1,terms:[{powers:[0,0,1,0],coefficient:'1'}]},
      {degree:2,terms:poly.map(({powers:[i,j],coefficient})=>({powers:[i,j,0,2-i-j],coefficient}))},
    ]);
    // Regular conics already have an adaptive predictor. Only replace it
    // for degenerate or parallel sections and definite empty levels.
    if(!c)return;
    if(c.axes.length===2&&c.axes[0].weight[0]*c.axes[1].weight[0]>0n){
      if(c.constant[0]*c.axes[0].weight[0]<0n)return;
      if(c.constant[0]||[0,1].some(i=>compare(c.center[i],box[2*i])<0n||compare(c.center[i],box[2*i+1])>0n))
        return unavailable;
      if(limits.some(([u,v,k])=>compare(plus(times(u,c.center[0]),times(v,c.center[1])),k)>0n))
        return unavailable;
      const p=a.map(numeric(encode(c.center[0])),numeric(encode(c.center[1])));
      if(!p.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e8))return unavailable;
      numericPaths.set(value,{locate:()=>[...p]});
      return {status:'valid',value,display:[[p[0],p[1],p[2]]]};
    }
    if(c.axes.length===2&&c.constant[0])return;
  }
  const section:SurfaceSection={world:a.components,polynomial:poly,contained:false,realParameters:'unknown',
    realPlotRanges:box.map(encode)};
  try{
    const count=Math.max(36,Math.min(144,2*n));
    const path={...a,ranges:box.map(x=>numeric(encode(x)))};
    if(limits.length){
      const {restricted,contacts,sampledMap}=clippedSection(section,path,limits.map(r=>r.map(x=>numeric(encode(x)))),count);
      numericPaths.set(value,{locate:start=>parameterAttachment(restricted,start,section,contacts())});
      return {status:'valid',value,display:[],sampledMap};
    }
    const sampledMap=sectionPreview(section,count);
    numericPaths.set(value,{locate:start=>parameterAttachment(path,start,section)});
    return {status:'valid',value,display:[],sampledMap};
  }catch{return unavailable;}
}
