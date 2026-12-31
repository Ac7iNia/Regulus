import type {Equation} from '@projective3d/contracts';
import {numeric} from './polynomial.ts';
import {groupSegments} from './contour.ts';

// Preview only. The kernel has already certified a smooth (2,2) complete
// intersection. Find a well-conditioned split member of its real pencil,
// parameterize one ruling by RP^1 and solve a binary quadratic on each line.
// All tolerances below govern display, never rank or membership predicates.
type Vector=number[];
type Matrix=Vector[];
const axes=[0,1,2,3];
const dot=(a:Vector,b:Vector)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3];
const mix=(a:Vector,b:Vector,x:number,y:number)=>a.map((v,i)=>x*v+y*b[i]);
const apply=(m:Matrix,v:Vector)=>m.map(r=>dot(r,v));
const form=(m:Matrix,u:Vector,v:Vector)=>dot(u,apply(m,v));
const norm=(p:Vector)=>Math.hypot(p[0],p[1],p[2]);
const inner=(a:Matrix,b:Matrix)=>a.reduce((s,row,i)=>s+dot(row,b[i]),0);
const normalize=(a:Matrix)=>{
  const n=Math.sqrt(inner(a,a));
  return a.map(row=>row.map(x=>x/n));
};
function matrix(e:Equation){
  const m=axes.map(()=>[0,0,0,0]);
  for(const {powers,coefficient} of e.terms){
    const i=powers.findIndex(Boolean),j=powers.findLastIndex(Boolean);
    const k=numeric(coefficient)/2;
    m[i][j]+=k;m[j][i]+=k;
  }
  return m;
}

// Joint least-squares center of the two affine gradients. Translating and
// balancing first keeps the quality independent of distance from the origin.
function condition(pair:Matrix[]){
  const rows=pair.flatMap(m=>{
    const s=Math.max(...m.slice(0,3).map(norm));
    return m.slice(0,3).map(r=>r.map(x=>x/s));
  });
  const normal=[0,1,2].map(i=>axes.map(j=>rows.reduce((s,r)=>s+r[i]*r[j],0)));
  for(let k=0;k<3;k++){
    const pivot=normal[k][k];
    if(!(pivot>0))return;
    normal[k]=normal[k].map(x=>x/pivot);
    for(let i=0;i<3;i++)if(i!==k)normal[i]=mix(normal[i],normal[k],1,-normal[i][k]);
  }
  const center=[...normal.map(r=>-r[3]),1];
  const translated=pair.map(m=>{
    const h=apply(m,center);
    return axes.map(i=>axes.map(j=>i===3&&j===3?dot(h,center):i===3?h[j]:j===3?h[i]:m[i][j]));
  });
  const size=Math.max(...translated.map(m=>{
    const s=Math.max(...m.slice(0,3).map(norm));
    return Math.max(Math.sqrt(Math.abs(m[3][3])/s),norm(m[3])/s);
  }));
  if(!(size>0&&Number.isFinite(size)))return;
  const [a,b]=translated.map(m=>normalize(m.map((r,i)=>r.map((x,j)=>x*(i===3?1:size)*(j===3?1:size)))));
  const c=inner(a,b);
  return {a,b:normalize(b.map((r,i)=>mix(r,a[i],1,-c))),center,size};
}

// Jacobi rotations on a symmetric 4x4. Return columns scaled to diagonal
// form (+1,+1,-1,-1), with the smallest absolute eigenvalue as a score.
function split(m:Matrix){
  // The sum of the two middle eigenvalues is continuous and odd under M -> -M.
  const v:Matrix=axes.map(i=>axes.map(j=>i===j?1:0));
  for(let it=0;it<64;it++){
    let p=0,q=1;
    for(let i=0;i<4;i++)for(let j=i+1;j<4;j++)
      if(Math.abs(m[i][j])>Math.abs(m[p][q])){p=i;q=j;}
    if(Math.abs(m[p][q])<2e-16)break;
    const d=m[q][q]-m[p][p],x=2*m[p][q];
    const t=x/(d+(d<0?-1:1)*Math.hypot(d,x)),c=1/Math.hypot(1,t),s=c*t;
    for(const r of m)[r[p],r[q]]=[c*r[p]-s*r[q],s*r[p]+c*r[q]];
    for(let j=0;j<4;j++){
      [m[p][j],m[q][j]]=[c*m[p][j]-s*m[q][j],s*m[p][j]+c*m[q][j]];
      [v[p][j],v[q][j]]=[c*v[p][j]-s*v[q][j],s*v[p][j]+c*v[q][j]];
    }
    m[p][q]=m[q][p]=0;
  }
  const order=axes.slice().sort((i,j)=>m[j][j]-m[i][i]);
  const middle=m[order[1]][order[1]]+m[order[2]][order[2]];
  const score=Math.min(m[order[1]][order[1]],-m[order[2]][order[2]]);
  if(!(score>1e-10))return {middle};
  const [p,q,r,s]=order.map(i=>v[i].map(x=>x/Math.sqrt(Math.abs(m[i][i]))));
  // (u-tv, v+tu, u+tv, v-tu), in these diagonal coordinates.
  return {middle,score,lines:[mix(p,r,1,1),mix(q,s,1,-1),mix(q,s,1,1),mix(p,r,-1,1)]};
}

function ruling(a:Matrix,b:Matrix){
  let best:{score:number;lines:Vector[];other:Matrix}|undefined;
  function probe(angle:number){
    const c=Math.cos(angle),s=Math.sin(angle);
    const {score,lines,middle}=split(a.map((r,k)=>mix(r,b[k],c,s)));
    if(lines&&(!best||score>best.score))best={score,lines,other:a.map((r,k)=>mix(r,b[k],-s,c))};
    return middle;
  }
  const first=probe(0);
  for(let i=1;i<32;i++)probe(i*Math.PI/32);
  // A very narrow split interval can fall between every pair of samples.
  // Bisect toward equal and opposite middle eigenvalues. A simultaneous
  // zero would give a rank <= 2 member, excluded by the smoothness test.
  if(!best){
    let l=0,r=Math.PI;
    for(let j=0;j<48;j++){
      const m=(l+r)/2;
      if((probe(m)<0)===(first<0))l=m;else r=m;
    }
  }
  return best;
}

const value=(p:Vector,t:number)=>p.reduceRight((v,k)=>v*t+k,0);
function product(a:Vector,b:Vector){
  const r=Array<number>(a.length+b.length-1).fill(0);
  for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++)r[i+j]+=a[i]*b[j];
  return r;
}
// Distinct events in a bounded affine chart. Derivative roots partition a
// quartic into monotone intervals and expose tangencies to the ideal plane.
function events(p:Vector):number[]{
  const scale=Math.max(...p.map(Math.abs));
  if(p.length<2||!scale)return [];
  const roots:number[]=[];
  const stops=[-1,...events(p.slice(1).map((a,i)=>a*(i+1))),1];
  for(let i=1;i<stops.length;i++){
    let l=stops[i-1],r=stops[i];
    const a=value(p,l),b=value(p,r);
    if(l!==-1&&Math.abs(a)<scale*1e-13)roots.push(l);
    if((a<0)===(b<0)||!a||!b)continue;
    for(let j=0;j<58;j++){
      const m=(l+r)/2;
      if(m===l||m===r)break;
      if((value(p,m)<0)===(a<0))l=m;else r=m;
    }
    roots.push((l+r)/2);
  }
  return roots;
}

function chart([u,h,v,k]:Vector[],m:Matrix){
  const aa=[form(m,u,u),2*form(m,u,h),form(m,h,h)];
  const ab=[form(m,u,v),form(m,u,k)+form(m,h,v),form(m,h,k)];
  const bb=[form(m,v,v),2*form(m,v,k),form(m,k,k)];
  const ac=product(aa,bb);
  const disc=product(ab,ab).map((x,i)=>x-ac[i]);
  // Eliminate the fiber against W=0 before division. A pole on one sheet
  // must not cut the other, or connect opposite ends through the origin.
  const U=[u[3],h[3]],V=[v[3],k[3]];
  const uv=product(ab,product(U,V)),uu=product(bb,product(U,U));
  const ideal=product(aa,product(V,V)).map((x,i)=>x-2*uv[i]+uu[i]);
  function point(t:number,sign:number,fold:boolean){
    const a=value(aa,t),b=value(ab,t),c=value(bb,t);
    const root=fold?0:sign*Math.sqrt(Math.max(0,value(disc,t)));
    // Equivalent homogeneous pairs. Choose the one without cancellation.
    let x=root-b,y=a;
    if(Math.abs(c)+Math.abs(root+b)>Math.abs(x)+Math.abs(y)){x=c;y=-root-b;}
    const w=mix(mix(u,h,1,t),mix(v,k,1,t),x,y);
    const scale=Math.hypot(...w);
    return w.map(q=>q/scale);
  }
  return {disc,ideal,point};
}

export function quadricPairPreview(world:Equation[],n:number){
  return numericQuadricPairPreview(world.map(matrix),n);
}

// A moving eighth point already produces two local symmetric matrices.
// Reuse the display sampler without manufacturing exact coefficients.
export function numericQuadricPairPreview(pair:Matrix[],n:number){
  const frame=condition(pair);
  if(!frame)return;
  const {a,b,center,size}=frame;
  const pencil=ruling(a,b);
  if(!pencil)return;
  const {lines,other}=pencil;
  const [u,h,v,k]=lines;
  const charts=[chart(lines,other),chart([h,u.map(x=>-x),k,v.map(x=>-x)],other)];
  const vertices:number[]=[],indices:number[]=[],seams=new Map<string,number>();
  const tolerance=.009/(n*n);
  const budget=768*n;
  function insert(p:Vector,key?:string){
    const known=key===undefined?undefined:seams.get(key);
    if(known!==undefined)return known;
    const id=vertices.length/3;
    if(id>=budget)throw new Error('二次曲面交线细分超出显示预算');
    for(let j=0;j<3;j++){
      const x=center[j]+size*p[j];
      if(!Number.isFinite(x))throw new Error('二次曲面交线超出显示范围');
      vertices.push(x);
    }
    if(key!==undefined)seams.set(key,id);
    return id;
  }
  for(const [side,{disc,ideal,point}] of charts.entries()){
    const cuts=[-1,...events(disc),...events(ideal),1].sort((x,y)=>x-y)
      .filter((x,i,list)=>!i||x-list[i-1]>1e-13);
    const isFold=(t:number)=>Math.abs(value(disc,t))<=2e-13*Math.max(...disc.map(Math.abs));
    for(let i=1;i<cuts.length;i++){
      const lo=cuts[i-1],hi=cuts[i];
      if(value(disc,(lo+hi)/2)<=0)continue;
      for(const sign of [-1,1]){
        function sample(t:number,fold=false){
          const q=point(t,sign,fold);
          // Stop on an ill-conditioned chart rather than publish a false
          // branch. The caller can still use the independent grid preview.
          if(!q.every(Number.isFinite)||Math.max(Math.abs(form(a,q,q)),Math.abs(form(b,q,q)))>1e-9)
            throw new Error('二次曲面束参数化残差过大');
          return q;
        }
        function end(t:number,toward:number,index:number){
          const fold=isFold(t);
          let q=sample(t,fold);
          const edge=t===-1?side:t===1?1-side:undefined;
          let key:string|undefined=(edge===undefined?'cut'+side+'/'+index:'edge'+edge)+'/'+(fold?0:sign);
          if(Math.abs(q[3])<1e-9){
            // Approach each ideal end independently. Exceed the camera
            // coordinate range without ever storing a vertex with W=0.
            key=undefined;
            let s=toward;
            for(let j=0;j<52;j++){
              const next=(s+t)/2;
              if(next===t)break;
              s=next;
              q=sample(s);
              if(Math.abs(q[3])<Math.min(1e-8,size*1e-10))break;
            }
            t=s;
          }
          const p=q.map(x=>x/q[3]);
          return {t,p,id:insert(p,key)};
        }
        type End=ReturnType<typeof end>;
        function segment(l:End,r:End,depth:number){
          const t=(l.t+r.t)/2,q=sample(t);
          const p=q.map(x=>x/q[3]);
          const d=mix(r.p,l.p,1,-1),offset=mix(p,l.p,1,-1);
          const length=norm(d);
          const fraction=length?Math.min(1,Math.max(0,dot(offset,d)/(length*length))):0;
          const error=norm(mix(offset,d,1,-fraction));
          // For a quadratic the exact deviation on a chord is proportional
          // to s(1-s). Test the chord itself, not just points on the curve.
          const mid=mix(l.p,r.p,.5,.5);
          const scale=Math.max(1,norm(mid));
          const residual=Math.max(Math.abs(form(a,mid,mid)),Math.abs(form(b,mid,mid)));
          // Relative sagitta also controls small loops on a large carrier.
          const target=Math.min(tolerance*scale,.075*length/n);
          if(depth<3||error>Math.max(target,128*Number.EPSILON*scale)||residual>tolerance*scale*scale||
              length>.45*Math.max(1,Math.min(norm(l.p),norm(r.p)))){
            if(depth>=55||t===l.t||t===r.t)throw new Error('二次曲面交线超出显示精度');
            const m={t,p,id:insert(p)};
            segment(l,m,depth+1);segment(m,r,depth+1);
          }else indices.push(l.id,r.id);
        }
        segment(end(lo,hi,i-1),end(hi,lo,i),0);
      }
    }
  }
  if(!indices.length)return;
  const parts=groupSegments(indices,vertices.length/3);
  return {vertices,indices,normals:[],parts};
}
