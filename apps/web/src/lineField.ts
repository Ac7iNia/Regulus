import type {DisplaySegment,DisplayFace,DisplayVector3 as V} from '@projective3d/contracts';
import {endpoints,type Row} from './lineSpaceMath.ts';
export type Guides3D={segments:DisplaySegment[];faces:DisplayFace[]};
export type Field={planes:boolean;rays:boolean;focus:boolean;conjugate:boolean;sweep:boolean;amount:number;radius:number;size:number};
export const defaultField:Field={planes:false,rays:false,focus:false,conjugate:false,sweep:false,amount:.25,radius:2,size:.46};
const cross=(p:Row,q:Row):V=>[p[1]*q[2]-p[2]*q[1],p[2]*q[0]-p[0]*q[2],p[0]*q[1]-p[1]*q[0]];
const unit=(v:V):V=>{const a=Math.hypot(...v);return [v[0]/a,v[1]/a,v[2]/a];};
const add=(p:V,v:V,t=1):V=>[p[0]+t*v[0],p[1]+t*v[1],p[2]+t*v[2]];
export function nullPlane(h:Row,p:V){
  const [a,b,c,d,e,f]=h,[x,y,z]=p;
  return [a*y+b*z+c,-a*x+d*z+e,-b*x-d*y+f,-c*x-e*y-f*z];
}
export function nullLine(h:Row,line:Row){
  // Apply the exterior square of the alternating form, then dualize.
  // No affine endpoints are needed, even for a line at infinity.
  const [a,b,c,d,e,f]=h;
  const A=[[0,a,b,c],[-a,0,d,e],[-b,-d,0,f],[-c,-e,-f,0]];
  const pairs=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];
  const m=(i:number,j:number)=>pairs.reduce((v,[s,t],k)=>v+line[k]*(A[i][s]*A[j][t]-A[i][t]*A[j][s]),0);
  return [m(2,3),-m(1,3),m(1,2),m(0,3),-m(0,2),m(0,1)];
}
export function fieldGuides(out:Guides3D,h:Row,state:Field,point?:V,line?:Row){
  const {segments,faces}=out;
  function segment(a:V,b:V,color:string,size=1,infinite=false){
    segments.push({id:'@field/'+segments.length,guide:true,endpoints:[a,b],extent:infinite?'line':'segment',color,size});
  }
  function patch(p:V,r:number,plane:boolean,rays:boolean,focus=false){
    const normal=nullPlane(h,p),v:V=[normal[0],normal[1],normal[2]];
    if(!Math.hypot(...v))return;
    const n=unit(v),u=unit(cross(n,Math.abs(n[2])>.85?[0,1,0]:[0,0,1])),w=cross(n,u);
    const corner=(i:number,j:number)=>add(add(p,u,r*i),w,r*j);
    const color=focus?'#d46940':'#4099b8';
    if(plane){
      const q=[corner(-1,-1),corner(-1,1),corner(1,1),corner(1,-1)];
      for(let i=0;i<4;i++)segment(q[i],q[(i+1)%4],color,focus?1.2:.65);
      for(const i of [1,2])faces.push({id:'@field/face/'+faces.length,vertices:[q[0],q[i],q[i+1]],region:'patch',
        opacity:focus ? .23 : .14,pickOpacity:0,occlude:false,color});
    }
    if(rays)for(let j=0;j<6;j++){
      const s=Math.sin(j*Math.PI/6),t=Math.cos(j*Math.PI/6);
      segment(corner(-s,-t),corner(s,t),focus?'#ab3972':'#277f88',focus?1.4:.9);
    }
  }
  if(state.planes||state.rays)for(const x of [-1,0,1])for(const y of [-1,0,1])for(const z of [-1,0,1]){
    patch([x*state.radius,y*state.radius,z*state.radius],state.size,state.planes,state.rays);
  }
  if(state.focus&&point)patch(point,state.size*3,true,true,true);
  if(line&&(state.sweep||state.conjugate)){
    const l=nullLine(h,line),a=l&&endpoints(l),m=endpoints(line);
    if(a)segment(...a,'#954ccd',2.1,true);
    if(m&&state.sweep){
      const [p,q]=m,dir:V=[q[0]-p[0],q[1]-p[1],q[2]-p[2]];
      segment(p,q,'#167a97',1.6,true);
      patch(add(p,dir,state.amount*state.radius),state.size*3,true,true,true);
    }
  }
}
