// Display-only enclosure of the position, first derivatives and Hessian.
// Powers are evaluated on demand, never as a dense degree-square tensor.
import {coefficient,fraction,plus,times,type Rational,type PolynomialTerm} from './polynomial.ts';

type Span=readonly [number,number];
type Row=readonly PolynomialTerm[];
const zero:Span=[0,0];
const add=(a:Span,b:Span):Span=>[a[0]+b[0],a[1]+b[1]];
const sub=(a:Span,b:Span):Span=>[a[0]-b[1],a[1]-b[0]];
function mul([a,b]:Span,[c,d]:Span):Span{
  return [Math.min(a*c,a*d,b*c,b*d),Math.max(a*c,a*d,b*c,b*d)];
}
function pow(a:number,b:number,k:number):Span{
  if(!k)return [1,1];
  const x=a**k,y=b**k;
  return [k%2===0&&a<=0&&b>=0?0:Math.min(x,y),Math.max(x,y)];
}
const size=(a:Span)=>Math.max(Math.abs(a[0]),Math.abs(a[1]));
export type PatchHessian=readonly [Span,Span,Span];
export type PatchBounds=(a:number,b:number,c:number,d:number)=>{
  box:Span[];u:Span[];v:Span[];uu:number;uv:number;vv:number;diagonal?:number;
  hessian?:PatchHessian[];
}|undefined;

// Center a univariate row at the mean of its roots before conversion
// to f64. This avoids large cancelling powers near translated folds.
export function patchTerms(row:Row,numeric:(s:string)=>number){
  const raw=()=>({u:0,v:0,terms:row.map(({powers:[i,j],coefficient})=>({i,j,k:numeric(coefficient)}))});
  if(row.length<2||row.length>13||row.some(t=>t.coefficient.length>96))return raw();
  const axis=row.some(t=>t.powers[0])?0:1;
  if(row.some(t=>t.powers[1-axis]))return raw();
  const n=Math.max(...row.map(t=>t.powers[axis]));
  if(n<2||n>12)return raw();
  const p=Array<Rational>(n+1).fill([0n,1n]);
  for(const t of row)p[t.powers[axis]]=coefficient(t.coefficient);
  const [a,b]=p[n-1],[c,d]=p[n];
  if(!a||!c)return raw();
  try{
    const z=fraction(-a*d,b*c*BigInt(n)),s=numeric(z.join('/'));
    for(let i=n-1;i>=0;i--)for(let j=i;j<n;j++)p[j]=plus(p[j],times(z,p[j+1]));
    const terms=p.flatMap((q,i)=>q[0]?[{i:axis?0:i,j:axis?i:0,k:numeric(q.join('/'))}]:[]);
    return {u:axis?0:s,v:axis?s:0,terms};
  }catch{return raw();}
}

// Rare severe cancellation at a univariate root. Evaluate the original
// rational polynomial at the represented binary argument, not its shift.
export function patchSampler(row:Row,numeric:(s:string)=>number){
  const {terms,u,v}=patchTerms(row,numeric);
  const exact=new Map<number,number>();
  return (x:number,y:number)=>{
    let result=0,magnitude=0;
    for(const {i,j,k} of terms){
      const t=k*(x-u)**i*(y-v)**j;
      result+=t;
      magnitude+=Math.abs(t);
    }
    if(!(u||v)||!magnitude||Math.abs(result)>1e-9*magnitude)return result;
    const s=u?x:y;
    if(exact.has(s))return exact.get(s)!;
    if(exact.size>=8192)return NaN;
    const exponent=s?Math.max(-1074,Math.floor(Math.log2(Math.abs(s)))-52):0;
    const a=BigInt(s/2**exponent)<<BigInt(Math.max(0,exponent)),b=1n<<BigInt(Math.max(0,-exponent));
    let value:Rational=[0n,1n];
    for(const t of row){
      const k=BigInt(t.powers[u?0:1]);
      value=plus(value,times(coefficient(t.coefficient),[a**k,b**k]));
    }
    const answer=numeric(value.join('/'));
    exact.set(s,answer);
    return answer;
  };
}

export function rationalPatch(rows:readonly Row[],numeric:(s:string)=>number,w?:Row,frame?:number[][]):PatchBounds{
  const terms=[...rows.slice(0,frame?4:3),w??[{powers:[0,0],coefficient:'1'}]]
    .map(row=>patchTerms(row,numeric));
  const order=[[0,0],[1,0],[0,1],[2,0],[1,1],[0,2]];
  return (a,b,c,d)=>{
    const jets=terms.map(({u:x0,v:y0,terms:row})=>{
      const x:Span[]=[],y:Span[]=[];
      return order.map(([p,q])=>{
      let s=zero;
      for(const {i,j,k} of row){
        if(i<p||j<q)continue;
        const u=x[i-p]??=pow(a-x0,b-x0,i-p),v=y[j-q]??=pow(c-y0,d-y0,j-q);
        const f=k*(p?i:1)*(p===2?i-1:1)*(q?j:1)*(q===2?j-1:1);
        s=add(s,mul([f,f],mul(u,v)));
      }
      return s;
      });
    });
    const [h,hu,hv,huu,huv,hvv]=jets.pop()!;
    if(h[0]<=0&&h[1]>=0)return;
    const inverse:Span=[1/h[1],1/h[0]];
    const box:Span[]=[],u:Span[]=[],v:Span[]=[];
    const hessian:PatchHessian[]=[];
    let uu=0,uv=0,vv=0;
    for(let i=0;i<3;i++){
      const row=frame?order.map((_,k)=>jets.reduce((s,r,j)=>add(s,mul(r[k],[frame[j][i],frame[j][i]])),zero)):jets[i];
      const derivative=(j:number,t:Span)=>mul(sub(row[j],mul(t,box[i])),inverse);
      box.push(mul(row[0],inverse));
      u.push(derivative(1,hu));
      v.push(derivative(2,hv));
      const second=(j:number,t:Span,p:Span,q:Span)=>sub(derivative(j,t),mul(inverse,add(p,q)));
      const A=second(3,huu,mul(hu,u[i]),mul(hu,u[i]));
      const B=second(4,huv,mul(hu,v[i]),mul(hv,u[i]));
      const C=second(5,hvv,mul(hv,v[i]),mul(hv,v[i]));
      hessian.push([A,B,C]);
      uu+=size(A)**2;
      uv+=size(B)**2;
      vv+=size(C)**2;
    }
    return {box,u,v,uu:Math.sqrt(uu),uv:Math.sqrt(uv),vv:Math.sqrt(vv),hessian};
  };
}

export function regular(u:Span[],v:Span[]){
  for(let i=0;i<3;i++){
    const j=(i+1)%3;
    const [l,r]=sub(mul(u[i],v[j]),mul(u[j],v[i]));
    if(l>0||r<0)return true;
  }
  return false;
}
