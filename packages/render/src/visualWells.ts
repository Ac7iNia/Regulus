import type {DisplayMap,DisplayVector3 as Vec} from '@projective3d/contracts';

type Terms=NonNullable<DisplayMap['polynomial']>;
type Frame={origin:Vec;u:Vec;v:Vec};
const add=(o:Vec,d:Vec,t:number):Vec=>[o[0]+d[0]*t,o[1]+d[1]*t,o[2]+d[2]*t];

// Coefficients of F(origin + u X + v Y [+ w Z]). Keep the degree ≤ 12
// in a base-13 sparse table. These doubles are only used for display.
function compose(terms:Terms,origin:Vec,axes:Vec[]):Terms{
  const sum=new Map<number,number>();
  for(const {powers,c} of terms){
    let row=new Map([[0,c]]);
    for(let i=0;i<3;i++)for(let j=0;j<powers[i];j++){
      const next=new Map<number,number>();
      for(const [k,v] of row){
        if(origin[i])next.set(k,(next.get(k)??0)+origin[i]*v);
        for(let d=0,step=1;d<axes.length;d++,step*=13)if(axes[d][i])
          next.set(k+step,(next.get(k+step)??0)+axes[d][i]*v);
      }
      row=next;
    }
    for(const [k,v] of row)sum.set(k,(sum.get(k)??0)+v);
  }
  return Array.from(sum,([k,c])=>({c,powers:[k%13,Math.floor(k/13)%13,Math.floor(k/169)]})).filter(t=>t.c!==0);
}

function derivatives(terms:Terms,[x,y,z]:Vec,plane:boolean){
  let f=0,scale=0,p=0,q=0,r=0,a=0,b=0,c=0,d=0,e=0,h=0;
  for(const {powers:[i,j,k],c:t} of terms){
    const X=x**i,Y=y**j,Z=z**k,dx=i?i*x**(i-1):0,dy=j?j*y**(j-1):0,dz=k?k*z**(k-1):0;
    const val=t*X*Y*Z;
    f+=val;scale+=Math.abs(val);
    p+=t*dx*Y*Z;q+=t*X*dy*Z;r+=t*X*Y*dz;
    if(i>1)a+=t*i*(i-1)*x**(i-2)*Y*Z;
    if(j>1)d+=t*j*(j-1)*X*y**(j-2)*Z;
    if(k>1)h+=t*k*(k-1)*X*Y*z**(k-2);
    b+=t*dx*dy*Z;c+=t*dx*Y*dz;e+=t*X*dy*dz;
  }
  if(plane)h=a<0?-1:1;
  return {f,scale,p,q,r,a,b,c,d,e,h};
}

// Multi-start Newton only proposes centres. Neither convergence nor the
// sign at one sample is sufficient evidence for adding a closed patch.
function stationary(terms:Terms,x:Vec,plane:boolean){
  for(let step=0;step<24;step++){
    const data=derivatives(terms,x,plane),{p,q,r,a,b,c,d,e,h}=data;
    const A=d*h-e*e,B=c*e-b*h,C=b*e-c*d,D=a*h-c*c,E=b*c-a*e,H=a*d-b*b;
    const det=a*A+b*B+c*C;
    if(!det||!Number.isFinite(det))return;
    const delta:Vec=[(p*A+q*B+r*C)/det,(p*B+q*D+r*E)/det,(p*C+q*E+r*H)/det];
    if(Math.hypot(...delta)<=1e-12*Math.max(1,...x.map(Math.abs)))return {x,data};
    x=add(x,delta,-1);
    if(!(Math.max(...x.map(Math.abs))<=128))return;
  }
}

// For a definite Hessian H use inverse Cholesky coordinates B so
// B^T H B = -2 F(center) I. Bound the *whole* radial Taylor remainder
// before connecting samples. Reject saddles, unresolved offsets and any
// chart which could turn back or hit a second sheet inside the bracket.
export function* visualWells(source:Terms,frame?:Frame){
  if(!source.length||source.some(t=>!Number.isFinite(t.c)||t.powers[0]+t.powers[1]+t.powers[2]>12))return;
  const scale=Math.max(...source.map(t=>Math.abs(t.c)));
  if(!scale)return;
  const factor=2**Math.min(1023,Math.floor(Math.log2(scale)));
  const normalized=source.map(t=>({...t,c:t.c/factor}));
  const terms=frame?compose(normalized,frame.origin,[frame.u,frame.v]):normalized;
  const world=(p:Vec)=>frame?add(add(frame.origin,frame.u,p[0]),frame.v,p[1]):p;
  const seen:Vec[]=[];
  const seeds=[0,-1,1];
  for(const size of [1/16,1,16])for(const i of seeds)for(const j of seeds)for(const k of frame?[0]:seeds){
    const candidate=stationary(terms,[i*size,j*size,k*size],!!frame);
    if(!candidate)continue;
    const {x,data:{a,b,c,d,e,h,f,scale:weight}}=candidate;
    if(seen.some(p=>Math.hypot(p[0]-x[0],p[1]-x[1],p[2]-x[2])<1e-10))continue;
    seen.push(x);
    const center=world(x),sign=Math.sign(a),height=-sign*f;
    const noise=frame?normalized.reduce((s,{c,powers:p})=>s+Math.abs(c*center[0]**p[0]*center[1]**p[1]*center[2]**p[2]),0):weight;
    if(!(height>512*Number.EPSILON*Math.max(weight,noise)))continue;
    const L=Math.sqrt(sign*a),M=sign*b/L,N=sign*c/L,O=Math.sqrt(sign*d-M*M);
    const P=(sign*e-M*N)/O,Q=Math.sqrt(sign*h-N*N-P*P);
    const vector=(u:number,v:number,w:number):Vec=>{
      const z=w/Q,y=(v-P*z)/O;
      return [(u-M*y-N*z)/L,y,z];
    };
    const r=Math.sqrt(2*height),axes=[vector(r,0,0),vector(0,r,0)];
    if(!frame)axes.push(vector(0,0,r));
    const radius=1.5*Math.hypot(...axes.flat());
    if(!(radius>0&&radius<.2*Math.max(1,...center.map(Math.abs))))continue;
    const local=compose(terms,x,axes);
    let error=0,offset=0;
    const diagonal=[0,0,0];
    for(const {c,powers:[i,j,k]} of local){
      const n=i+j+k,value=c*sign/height;
      if(n===2&&Math.max(i,j,k)===2)diagonal[i?0:j?1:2]=value;
      else if(n)error+=Math.abs(value)*Math.max(1.5**n,n*(n-1)*1.5**(n-2));
      else offset=value;
    }
    error+=Math.abs(offset+1);
    for(let i=0;i<axes.length;i++)error+=Math.abs(diagonal[i]-1);
    if(!(error<.5))continue;
    function position(u:number,v:number,w:number){
      // Flip one axis for a local maximum to follow the oriented field.
      const direction=[u*sign,v,w],ray=new Float64Array(13);
      for(const {c,powers:[i,j,k]} of local)ray[i+j+k]+=c*direction[0]**i*v**j*w**k;
      let lo=0,hi=1.5;
      for(let n=0;n<42;n++){
        const t=(lo+hi)/2;
        let value=0;
        for(let j=12;j>=0;j--)value=value*t+ray[j];
        if(value*sign<0)lo=t;else hi=t;
      }
      let p=x;
      for(let j=0;j<axes.length;j++)p=add(p,axes[j],direction[j]*(lo+hi)/2);
      return world(p);
    }
    // A nearby component can lie inside the enclosing sphere of a very
    // long thin ellipse. Replace chords only inside the verified chart.
    function contains(p:Vec){
      const delta:Vec=[p[0]-center[0],p[1]-center[1],p[2]-center[2]];
      const dot=(u:Vec)=>u[0]*delta[0]+u[1]*delta[1]+u[2]*delta[2];
      const [x,y,z]=frame?[dot(frame.u),dot(frame.v),0]:delta;
      return Math.hypot(L*x+M*y+N*z,O*y+P*z,Q*z)<=1.5*r;
    }
    yield {center,radius,position,contains};
  }
}
