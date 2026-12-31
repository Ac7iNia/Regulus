import type {PublicationCommand as Command} from '@projective3d/contracts';

export type XY=[number,number];
const dot=(a:XY,b:XY)=>a[0]*b[0]+a[1]*b[1];
const diff=(a:XY,b:XY):XY=>[a[0]-b[0],a[1]-b[1]];
const add=(a:XY,b:XY,k:number):XY=>[a[0]+k*b[0],a[1]+k*b[1]];
export function unit(v:XY):XY{
  const length=Math.hypot(...v);
  return length?[v[0]/length,v[1]/length]:[0,0];
}

// Fit positive handle lengths by least squares with fixed tangent directions.
// Use local coordinates to keep the normal equations stable far from the origin.
function handles(p:XY[],s:number[],i:number,j:number,u:XY,v:XY){
  const a=p[i],delta=diff(p[j],a),length=s[j]-s[i];
  if(!(dot(delta,u)>0&&dot(delta,v)>0))return;
  let uu=0,uv=0,vv=0,du=0,dv=0;
  for(let k=i+1;k<j;k++){
    const t=(s[k]-s[i])/length,w=1-t;
    const residual=add(diff(p[k],a),delta,-t*t*(3-2*t));
    const x=3*t*w*w,y=-3*t*t*w;
    uu+=x*x;uv+=x*y*dot(u,v);vv+=y*y;
    du+=x*dot(residual,u);dv+=y*dot(residual,v);
  }
  const det=uu*vv-uv*uv;
  const h=det>1e-10*uu*vv?(du*vv-dv*uv)/det:length/3;
  const k=det>1e-10*uu*vv?(dv*uu-du*uv)/det:length/3;
  const b=add(a,u,h),c=add(p[j],v,-k);
  // Monotonicity along the endpoint chord rules out folds and loops.
  if(!(h>0&&k>0&&dot(diff(c,b),delta)>0))return;
  // Keep neighbouring fitted spans in opposite half-planes through their
  // common endpoint. Smooth joins turn at most 30 degrees (see graph).
  const first=unit(diff(p[i+1],a)),last=unit(diff(p[j],p[j-1]));
  for(const dir of [u,v,unit(diff(c,b))])
    if(!(dot(dir,first)>.5&&dot(dir,last)>.5))return;
  return [b,c];
}

// Pair each source chord with a full parameter subinterval. The difference
// with its degree-elevated line is a cubic too. The largest Bernstein
// control norm bounds BOTH directed distances, including between vertices.
function check(p:XY[],s:number[],i:number,j:number,b:XY,c:XY){
  const a=p[i],d=p[j],length=s[j]-s[i];
  let start=a,velocity=diff(b,a),error=0,split=i;
  for(let k=i+1;k<=j;k++){
    const t=(s[k]-s[i])/length,w=1-t,dt=(s[k]-s[k-1])/length;
    const end:XY=[w**3*a[0]+3*w*t*(w*b[0]+t*c[0])+t**3*d[0],
      w**3*a[1]+3*w*t*(w*b[1]+t*c[1])+t**3*d[1]];
    const speed:XY=[w*w*(b[0]-a[0])+2*w*t*(c[0]-b[0])+t*t*(d[0]-c[0]),
      w*w*(b[1]-a[1])+2*w*t*(c[1]-b[1])+t*t*(d[1]-c[1])];
    const chord=diff(p[k],p[k-1]),e=diff(end,p[k]);
    const l=add(add(diff(start,p[k-1]),velocity,dt),chord,-1/3);
    const r=add(add(e,speed,-dt),chord,1/3);
    const bound=Math.max(dot(l,l),dot(r,r),dot(e,e));
    if(!Number.isFinite(bound))return {error:Infinity,split:k};
    if(bound>error){error=bound;split=k;}
    start=end;velocity=speed;
  }
  return {error,split};
}

function solve(p:XY[],tangent:XY[],tol:number){
  const out:Command[]=[],s=[0];
  for(let i=1;i<p.length;i++)s.push(s[i-1]+Math.hypot(...diff(p[i],p[i-1])));
  function visit(i:number,j:number,depth:number){
    if(j-i<3||depth>=24){
      for(let n=i+1;n<=j;n++)out.push(['L',...p[n]]);
      return;
    }
    const pair=handles(p,s,i,j,tangent[i],tangent[j]);
    let mid=(i+j)>>1;
    if(pair){
      const [b,c]=pair,{error,split}=check(p,s,i,j,b,c);
      if(error<=tol*tol){
        out.push(['C',...b,...c,...p[j]]);
        return;
      }
      mid=Math.min(j-1,split);
    }
    visit(i,mid,depth+1);visit(mid,j,depth+1);
  }
  visit(0,p.length-1,0);
  return out;
}

// A bounded cache of geometry only. Every job rechecks topology and clipping
// before looking up canonical chains. Keys include actual projected samples,
// analytic directions and effective output tolerance. Never retain a page.
const cache=new Map<string,Command[]>();
let size=0;
export function fitChain(points:XY[],directions:XY[],tol:number){
  const a=points[0],d=points.at(-1)!;
  const reversed=a[0]>d[0]||a[0]===d[0]&&(a[1]>d[1]||a[1]===d[1]&&
    JSON.stringify(points[1])>JSON.stringify(points.at(-2)));
  const p=reversed?points.slice().reverse():points;
  const t=reversed?directions.slice().reverse().map(([x,y]):XY=>[-x,-y]):directions;
  // Do not build a potentially multi-megabyte key just to discard it.
  const key=p.length<=8192?JSON.stringify([p,t,tol]):undefined;
  let commands=key?cache.get(key):undefined;
  if(key&&commands){
    cache.delete(key);
    cache.set(key,commands);
  }
  if(!commands){
    commands=solve(p,t,tol);
    if(key&&key.length<=500000){
      while(size+key.length>2000000){
        const first=cache.keys().next().value!;
        cache.delete(first);size-=first.length;
      }
      cache.set(key,commands);size+=key.length;
    }
  }
  if(!reversed)return commands.map(c=>c.slice() as Command);
  const out:Command[]=[];
  for(let i=commands.length-1;i>=0;i--){
    const cmd=commands[i],prev=commands[i-1];
    const [x,y]=i?prev.slice(-2) as XY:p[0];
    out.push(cmd[0]==='C'?['C',cmd[3],cmd[4],cmd[1],cmd[2],x,y]:['L',x,y]);
  }
  return out;
}
