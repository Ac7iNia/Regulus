type XY=[number,number];
type Projection=(u:number,v:number)=>XY|undefined;

// PDF lists the perimeter first, then the four inner controls in the
// same winding order. Keep row-major indexing while evaluating the map.
export const pdfOrder=[0,1,2,3,7,11,15,14,13,12,8,4,5,6,10,9];

function basis(t:number){
  const s=1-t;
  return [s*s*s,3*s*s*t,3*t*t*s,t*t*t];
}

export function evaluatePatch(net:XY[],u:number,v:number):XY{
  const a=basis(u),b=basis(v);
  let x=0,y=0;
  for(let j=0;j<4;j++)for(let i=0;i<4;i++){
    const p=net[j*4+i],w=a[i]*b[j];
    x+=p[0]*w;y+=p[1]*w;
  }
  return [x,y];
}

// One-sided third-order difference on the *projected* interval. On either
// end point inward, so P + F'(0)/3 also gives Q - F'(1)/3 at the other end.
function handle(p:XY,project:(t:number)=>XY|undefined):XY|undefined{
  const h=1/64,a=project(h),b=project(2*h),c=project(3*h);
  if(!a||!b||!c)return;
  const at=(k:number)=>p[k]+(18*(a[k]-p[k])-9*(b[k]-p[k])+2*(c[k]-p[k]))/(18*h);
  return [at(0),at(1)];
}

// Solve min || A X A^T - E ||_F, with the boundary fixed. A is the pair
// of interior cubic Bernstein basis functions at the three fitting knots.
const knots=[.25,.5,.75];
const inverse=(()=>{
  const a=knots.map(t=>basis(t)[1]),b=a.slice().reverse();
  const aa=a.reduce((s,t)=>s+t*t,0),ab=a.reduce((s,t,i)=>s+t*b[i],0);
  const row=a.map((t,i)=>(aa*t-ab*b[i])/(aa*aa-ab*ab));
  return [row,row.slice().reverse()];
})();
function fitInterior(net:XY[],project:Projection){
  const residual:XY[]=[];
  for(const v of knots)for(const u of knots){
    const p=project(u,v);
    if(!p)return false;
    const [x,y]=evaluatePatch(net,u,v);
    residual.push([p[0]-x,p[1]-y]);
  }
  for(let j=0;j<2;j++)for(let i=0;i<2;i++){
    const p=net[5+j*4+i];
    for(let y=0;y<3;y++)for(let x=0;x<3;x++){
      const q=residual[y*3+x],w=inverse[i][x]*inverse[j][y];
      p[0]+=w*q[0];p[1]+=w*q[1];
    }
  }
  return true;
}

// The two partial derivatives are convex combinations of the forward
// differences on the control net. A common strict sign for every pair
// also bounds all averaged partials on a segment inside the rectangle.
function regular(net:XY[],sign:number){
  for(let i=0;i<15;i++)if(i%4!==3){
    const x=net[i+1][0]-net[i][0],y=net[i+1][1]-net[i][1];
    for(let j=0;j<12;j++){
      const dx=net[j+4][0]-net[j][0],dy=net[j+4][1]-net[j][1];
      if(!((x*dy-y*dx)*sign>0))return false;
    }
  }
  return true;
}

export function patchControls(type:6|7,project:Projection,[a,b,c,d]:XY[],sign:number){
  const net:XY[]=[];
  net[0]=a;net[3]=b;net[15]=c;net[12]=d;
  // Both incident cells use the same increasing parameter for a shared
  // edge. This keeps endpoint and control coordinates bit-identical.
  for(const t of [0,1]){
    const h=12*t,v=3*t;
    const l=handle(net[h],s=>project(s,t)),r=handle(net[h+3],s=>project(1-s,t));
    const p=handle(net[v],s=>project(t,s)),q=handle(net[v+12],s=>project(t,1-s));
    if(!l||!r||!p||!q)return;
    net[h+1]=l;net[h+2]=r;net[v+4]=p;net[v+8]=q;
  }
  // Degree-elevate the Coons blend into a bicubic net. For Type 7 the
  // remaining fit changes only the four unconstrained interior controls.
  for(let j=1;j<=2;j++)for(let i=1;i<=2;i++){
    const u=i/3,v=j/3;
    const blend=(k:number)=>
      (1-u)*net[4*j][k]+u*net[4*j+3][k]+(1-v)*net[i][k]+v*net[12+i][k]
      -(1-v)*((1-u)*a[k]+u*b[k])-v*((1-u)*d[k]+u*c[k]);
    net[4*j+i]=[blend(0),blend(1)];
  }
  if(type===7&&!fitInterior(net,project))return;
  if(regular(net,sign))return net;
}
