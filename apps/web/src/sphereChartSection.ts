import type {DisplayVector3 as V} from '@projective3d/contracts';

// These reductions are for drawing only. Their round-off bounds never decide
// incidence, membership or the number of solutions of a construction.
export type Row=readonly number[];
export type Plane={normal:V;offset:number};
type Circle={kind:'circle';center:V;radius:number;normal:V};
export type Section=
  |{kind:'points';points:readonly V[]}
  |{kind:'sphere';center:V;radius:number}
  |Circle
  |{kind:'line';endpoints:readonly [V,V]}
  |{kind:'plane';vertices:readonly [V,V,V]};

export const dot=(a:Row,b:Row)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const scale=(a:Row,s:number):V=>[a[0]*s,a[1]*s,a[2]*s];
export const add=(a:Row,b:Row,s=1):V=>[a[0]+s*b[0],a[1]+s*b[1],a[2]+s*b[2]];
const cross=(a:V,b:V):V=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const roundoff=128*Number.EPSILON;
export function tangentAxes(n:V){
  const v=cross(n,Math.abs(n[0])<.8?[1,0,0]:[0,1,0]);
  const u=scale(v,1/Math.hypot(...v));
  return [u,cross(n,u)] as const;
}

// Orthogonally project the sphere center onto the common affine flat.
// Its codimension determines the dimension of the remaining section.
export function section(planes:readonly Plane[],ball?:{center:V;radius:number}):Section|undefined{
  const axes:V[]=[];
  let foot:V=ball?.center??[0,0,0];
  for(const {normal,offset} of planes){
    const size=Math.hypot(...normal);
    if(!Number.isFinite(size)||!Number.isFinite(offset))return;
    if(!size){if(offset)return;continue;}
    let v=scale(normal,1/size);
    const h=offset/size;
    const diff=h-dot(v,foot);
    for(let pass=0;pass<2;pass++)for(const axis of axes)v=add(v,axis,-dot(v,axis));
    const length=Math.hypot(...v);
    if(length<=roundoff){
      if(Math.abs(diff)>roundoff*(Math.abs(h)+Math.hypot(...foot)))return;
      continue;
    }
    const unit=scale(v,1/length);
    foot=add(foot,unit,diff/length);
    if(!foot.every(Number.isFinite))return;
    axes.push(unit);
  }
  const [first,second]=axes;
  if(!ball){
    if(!first)return;
    if(axes.length===3)return {kind:'points',points:[foot]};
    if(second)return {kind:'line',endpoints:[foot,add(foot,cross(first,second))]};
    const [u,v]=tangentAxes(first);
    return {kind:'plane',vertices:[foot,add(foot,u),add(foot,v)]};
  }
  const distance=Math.hypot(...add(foot,ball.center,-1));
  const gap=ball.radius-distance,error=roundoff*(ball.radius+distance);
  if(!Number.isFinite(gap)||gap< -error)return;
  if(gap<=error)return {kind:'points',points:[foot]};
  if(axes.length===3)return;
  if(!first)return {kind:'sphere',...ball};
  const radius=Math.sqrt(gap)*Math.sqrt(ball.radius+distance);
  if(!Number.isFinite(radius))return;
  if(!second)return {kind:'circle',normal:first,center:foot,radius};
  const axis=cross(first,second);
  return {kind:'points',points:[add(foot,axis,radius),add(foot,axis,-radius)]};
}

// B(row, [X,1,|X|²-rho²,rho])=0. Eliminate the one shared
// quadratic term, retaining all linear restrictions including constants.
export function sphereChartSection(rows:readonly Row[],rho:number):Section|undefined{
  if(!Number.isFinite(rho)||!rows.length||rows.some(p=>p.length!==6||!p.every(Number.isFinite)))return;
  const lead=rows.reduce((a,b)=>Math.abs(a[3])>=Math.abs(b[3])?a:b);
  const w=lead[3],constant=(p:Row)=>p[4]/2+rho*p[5];
  if(!w)return section(rows.map(p=>({normal:scale(p,1),offset:constant(p)})));
  const center=scale(lead,1/w);
  const a=dot(center,center),b=2*constant(lead)/w;
  const square=a-b+rho*rho;
  const error=roundoff*(a+Math.abs(b)+rho*rho);
  if(!Number.isFinite(square)||square< -error)return;
  const planes=rows.filter(p=>p!==lead).map(p=>({
    normal:add(p,lead,-p[3]/w),offset:constant(p)-constant(lead)*(p[3]/w)
  }));
  return section(planes,{center,radius:square<=error?0:Math.sqrt(square)});
}
