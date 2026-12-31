import type {Row} from './core.ts';

// A cyclic permutation puts the polar axis last. Reverse both v and
// the polar axis for the opposite chart to retain handedness.
function axes(pole:number){
  if(!Number.isInteger(pole)||pole<0||pole>5)throw new Error('无效的投影极点');
  const i=pole>>1;
  return {i,j:(i+1)%3,k:(i+2)%3,s:pole%2?-1:1};
}
export function contactNormal(u:number,v:number,pole=0):[number,number,number]{
  const {i,j,k,s}=axes(pole),n:[number,number,number]=[0,0,0],d=1+u*u+v*v;
  n[i]=2*u/d;n[j]=s*2*v/d;n[k]=s*(1-2/d);
  return n;
}
export function contactUV(n:Row,pole=0):[number,number]|undefined{
  const {i,j,k,s}=axes(pole),z=s*n[k];
  const d=z>0?(n[i]**2+n[j]**2)/(1+z):1-z;
  if(d>0)return [n[i]/d,s*n[j]/d];
}
export function sphereAt(c:Row,r:number){
  const [x,y,z]=c;
  return [x,y,z,1,x*x+y*y+z*z-r*r,r];
}
export function contactSphere(base:Row,u:number,v:number,r:number,pole:number){
  if(!base[3]||!base[5])throw new Error('请选择非零半径的基准球');
  const radius=base[5]/base[3];
  if(r===radius)throw new Error('基准球自身没有唯一接触方向');
  const n=contactNormal(u,v,pole);
  return sphereAt(n.map((x,i)=>base[i]/base[3]+(radius-r)*x),r);
}
