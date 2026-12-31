import type {DisplayVector3 as V,ExactComplexInput} from '@projective3d/contracts';

// Display coordinates only. Construction requests always carry chart parameters,
// never roots, basis vectors or a line fitted to pixels.
export type Row=readonly number[];
export type ChartPoint=readonly [number,number,number,number];
export type Section={i:number;j:number;k:number;h:number};
export type Sample={x:number;y:number;z:number;branch:number;swap?:boolean;p:number[];parameters?:string[]};
export const minors=['12','13','14','23','24','34'];
export const axes=['xyz','yzx','xzy'];
const parts=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];
export function wedge(a:V,b:V){
  const A=[...a,1],B=[...b,1];
  return parts.map(([u,v])=>A[u]*B[v]-A[v]*B[u]);
}
export function toPlane([s,t,u,v]:ChartPoint,chart:number):[V,V]{
  return chart===1?[[0,s,t],[1,u,v]]:chart===2?[[s,0,t],[u,1,v]]:[[s,t,0],[u,v,1]];
}
// This is only a viewing choice for a line with no authored chart.
export function preferredChart(a:V,b:V){
  const deltas=[2,0,1].map(i=>Math.abs(a[i]-b[i]));
  return deltas.indexOf(Math.max(...deltas));
}
export function fromPlane(a:V,b:V,chart:number):ChartPoint|undefined{
  const [i,j,k]=[...axes[chart]].map(c=>'xyz'.indexOf(c));
  const d=b[k]-a[k];
  if(!d)return;
  const at=(s:number,t:number)=>a[s]+(b[s]-a[s])*(t-a[k])/d;
  const q=[at(i,0),at(j,0),at(i,1),at(j,1)] as const;
  return q.every(Number.isFinite)?q:undefined;
}
export function endpoints(p:Row):[V,V]|undefined{
  const [x,y,z]=[-p[2],-p[4],-p[5]],m=[p[3],-p[1],p[0]],s=Math.hypot(x,y,z);
  if(!s||!Number.isFinite(s))return;
  const a:V=[(y*m[2]-z*m[1])/s/s,(z*m[0]-x*m[2])/s/s,(x*m[1]-y*m[0])/s/s];
  return a.every(Number.isFinite)?[a,[a[0]+x/s,a[1]+y/s,a[2]+z/s]]:undefined;
}
export const klein=(p:Row)=>p[0]*p[5]-p[1]*p[4]+p[2]*p[3];
const dot=(a:Row,b:Row)=>a.reduce((s,c,i)=>s+c*b[i],0);
const plus=(a:Row,b:Row,t=1)=>a.map((c,i)=>c+t*b[i]);
export function parameters(q:ChartPoint,chart:number,rows:readonly Row[],free=0){
  const [s,t,u,v]=q;
  const val=(a:number,b:number)=>wedge(...toPlane([s,t,a,b],chart));
  const c=val(0,0),a=plus(val(1,0),c,-1),b=plus(val(0,1),c,-1);
  const system=rows.map(r=>[dot(r,a),dot(r,b),-dot(r,c)]);
  if(!rows.length)return q;
  const [A,B,C]=system[0];
  if(rows.length===1){
    const next:ChartPoint=free?[s,t,(C-B*v)/A,v]:[s,t,u,(C-A*u)/B];
    if(next.every(Number.isFinite))return next;
    return;
  }
  for(const [D,E,F] of system.slice(1)){
    const det=A*E-B*D;
    if(!det)continue;
    const next:ChartPoint=[s,t,(C*E-F*B)/det,(A*F-C*D)/det];
    if(next.every(Number.isFinite))return next;
  }
}
export function section(basis:readonly Row[],i:number,j:number,k:number):Section{
  return {i,j,k,h:basis.findIndex((_,n)=>n!==i&&n!==j&&n!==k)};
}
export function roots(basis:readonly Row[],{i,j,k,h}:Section,x:number,y:number):Sample[]{
  if(h<0||!basis[h])return [];
  const p=plus(plus(basis[h],basis[i],x),basis[j],y),v=basis[k];
  const a=klein(v),c=klein(p),b=klein(plus(p,v))-a-c,d=b*b-4*a*c;
  const values=!a?(b?[-c/b]:[]):d<0?[]:d===0?[-b/(2*a)]:[(-b+Math.sqrt(d))/(2*a),(-b-Math.sqrt(d))/(2*a)];
  return values.map((z,n)=>({x,y,z:z===0?0:z,branch:n+1,p:plus(p,v,z)})).filter(r=>Number.isFinite(r.z));
}
// Choose a chart with many real samples and few poles, retaining a visible
// affine part of the line family. Rank tests are made in the kernel.
export function bestSection(basis:readonly Row[]){
  let best=section(basis,2,3,5),score=-1;
  if(basis.length===6)return best;
  for(let i=0;i<basis.length;i++)for(let j=i+1;j<basis.length;j++)for(let k=0;k<basis.length;k++){
    if(k===i||k===j)continue;
    const cut=section(basis,i,j,k);
    let value=0;
    for(const x of [-1,0,1])for(const y of [-1,0,1]){
      const rows=roots(basis,cut,x,y).filter(r=>Math.abs(r.z)<=3);
      if(rows.length)value+=rows.some(r=>endpoints(r.p))?2:1;
    }
    // A linear height avoids a fold or a gap where two sheets merge.
    if(value&&klein(basis[k])===0)value+=.5;
    if(value>score){score=value;best=cut;}
  }
  return best;
}
// The slider uses integral divisions and dyadic ranges. Preserve the chosen
// grid index as a rational parameter even for e.g. the 1/3 and 2/3 ticks.
export function tick(i:number,n:number,range:number){
  let a=(2*i-n)*Math.max(1,range),b=n*Math.max(1,1/range);
  let r=Math.abs(a),s=b;
  while(s)[r,s]=[s,r%s];
  a/=r;b/=r;
  return b===1?String(a):a+'/'+b;
}
// In a two-plane chart the Plücker column is linear in v, even though
// the complex is quadratic. Only the rational grid and branch are sent
// to the worker, which solves and verifies the exact member independently.
function quadraticDots(q:readonly Row[],chart:number,t:number,x:number,y:number,range:number,params:string[]){
  const [start,end]=toPlane([x,t,y,0],chart),p=wedge(start,end);
  // Wedge with the ideal direction of the second chart coordinate.
  const axis=chart===0?1:2,A=[...start,1];
  const v=parts.map(([i,j])=>(j===axis?A[i]:0)-(i===axis?A[j]:0));
  const Qv=q.map(row=>dot(row,v)),Qp=q.map(row=>dot(row,p));
  const a=dot(v,Qv),b=dot(p,Qv),c=dot(p,Qp);
  const norm=(r:Row)=>r.reduce((s,k,i)=>s+Math.abs(k)*q[i].reduce((w,e,j)=>w+Math.abs(e*r[j]),0),0);
  const roots:number[]=[];
  if(a===0){
    if(b!==0)roots.push(-c/(2*b));
  }else{
    const d=b*b-a*c;
    if(d<0)return [];
    if(d===0)roots.push(-b/a);
    else{
      const z=-b-Math.sign(b||1)*Math.sqrt(d);
      roots.push(...b<0?[z/a,c/z]:[c/z,z/a]);
    }
  }
  return roots.flatMap((z,i)=>{
    if(!Number.isFinite(z)||Math.abs(z)>range*2)return [];
    const point=plus(p,v,z);
    if(Math.abs(dot(point,q.map(row=>dot(row,point))))>1e-10*norm(point))return [];
    return [{x,y,z,p:point,branch:i+1,parameters:[params[0],tick(32+t*8,64,4),params[1],String(chart)]}];
  });
}

type SectionSource={rank?:number;preview?:{basis:readonly Row[];quadratic?:readonly Row[];linearSpan?:true};
  parametric?:(x:number,y:number,params:string[])=>Sample[]};
export function samples(f:SectionSource,cut:Section,n:number,range:number,chart=0,t=.5){
  const basis=f.preview?.basis??[],mesh:Sample[][][]=[],list:Sample[]=[];
  // A star, field or pencil supplies its chart structurally, without
  // inferring the exact rank of any numerical section.
  const linear=f.rank===0||f.preview?.linearSpan===true;
  const at=(i:number,div=n)=>(2*i-div)*range/div;
  const form=f.preview?.quadratic;
  const quadratic=form?(x:number,y:number,params:string[])=>quadraticDots(form,chart,t,x,y,range,params):undefined;
  const atPair=f.parametric??quadratic;
  if(atPair)for(let a=0;a<=n;a++){
    mesh[a]=[];
    for(let b=0;b<=n;b++){
      const dots=atPair(at(a),at(b),[tick(a,n,range),tick(b,n,range)]);
      mesh[a][b]=dots;list.push(...dots);
    }
  }
  if(basis.length>=4)for(let a=0;a<=n;a++){
    mesh[a]=[];
    for(let b=0;b<=n;b++){
      const dots=roots(basis,cut,at(a),at(b)).filter(s=>Math.abs(s.z)<=range*2)
        .map(s=>({...s,parameters:[tick(a,n,range),tick(b,n,range)]}));
      mesh[a][b]=dots;list.push(...dots);
    }
  }
  if(basis.length===3&&!linear){
    // An affine conic in P². Solve for the second coordinate in both
    // directions to include components parallel to one of the axes.
    const zero=[0,0,0,0,0,0];
    for(const swap of [false,true])for(let a=0;a<=n*6;a++){
      const x=at(a,n*6);
      for(const r of roots([...basis,zero],{i:swap?1:0,j:3,k:swap?0:1,h:2},x,0)){
        if(Math.abs(r.z)<range*2)list.push({...r,swap,x:swap?r.z:x,y:swap?x:r.z,z:0,parameters:[tick(a,n*6,range)]});
      }
    }
  }
  if(basis.length===3&&linear)for(let a=0;a<=n;a++)for(let b=0;b<=n;b++){
    const x=at(a),y=at(b);
    list.push({x,y,z:0,p:plus(plus(basis[2],basis[0],x),basis[1],y),branch:1,parameters:[tick(a,n,range),tick(b,n,range)]});
  }
  if(basis.length===2&&linear)for(let a=0;a<=n*3;a++){
    const x=at(a,n*3);
    list.push({x,y:0,z:0,p:plus(basis[1],basis[0],x),branch:1,parameters:[tick(a,n*3,range)]});
  }
  return {mesh,list,basis,cut,n,range,rank:f.rank,quadratic,linear,...f.parametric&&{parametric:f.parametric}};
}
export type Mesh=ReturnType<typeof samples>;
export type Dot={x:number;y:number;z:number};
export type Projection=(p:Dot)=>[number,number,number];
export function projectPlot(yaw:number,pitch:number,range:number):Projection{
  const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(pitch),d=Math.sin(pitch),s=123/range;
  // Screen Y points down. The third component increases towards the viewer.
  return ({x,y,z})=>[200+(a*x+b*y)*s,200+((b*x-a*y)*d-z*c)*s,(b*x-a*y)*c+z*d];
}
export function orbit(yaw:number,pitch:number,dx:number,dy:number,height:number):[number,number]{
  const radians=2*Math.PI/Math.max(1,height);
  return [yaw-dx*radians,Math.max(-1.56,Math.min(1.56,pitch+dy*radians))];
}
export function zoomPlot(view:{x:number;y:number;scale:number},x:number,y:number,factor:number){
  const scale=Math.max(.18,Math.min(32,view.scale*factor));
  return {...view,scale,x:x+(view.x-x)*scale/view.scale,y:y+(view.y-y)*scale/view.scale};
}

// Refine only around the nearest coarse node while dragging. Each candidate
// comes from a rational subdivision, with the same chart and root convention
// as SectionLine. Neither interpolated vertices nor pixel positions are saved.
export function dragSample(data:Mesh,project:Projection,target:{x:number;y:number},last?:Dot){
  const {basis,cut,linear,n,range}=data;
  const conic=basis.length===3&&!linear;
  const dimensions=data.parametric||data.quadratic||basis.length>=4||basis.length===3&&!conic?2:1;
  let best:Sample|undefined,min=Infinity;
  function consider(p:Sample){
    const [x,y]=project(p);
    const distance=(x-target.x)**2+(y-target.y)**2;
    // Break ties between sheets by proximity to the last accepted point.
    const cost=distance+(last?Math.min(36,6*((last.x-p.x)**2+(last.y-p.y)**2+(last.z-p.z)**2)/(range*range)):0);
    if(cost<min){min=cost;best=p;}
  }
  data.list.forEach(consider);
  if(!best)return;
  const zero=[0,0,0,0,0,0];
  let steps=n*(conic?6:dimensions===1?3:1);
  for(let level=0;level<8;level++){
    steps*=2;
    const swap=!!best.swap;
    const at=(t:number)=>Math.round((t/range+1)*steps/2);
    const ix=at(swap?best.y:best.x),iy=dimensions===1?0:at(best.y);
    for(let i=Math.max(0,ix-1);i<=Math.min(steps,ix+1);i++){
      const x=(2*i-steps)*range/steps;
      for(let j=Math.max(0,iy-1);j<=Math.min(dimensions===1?0:steps,iy+1);j++){
        const y=(2*j-steps)*range/steps;
        const parameters=dimensions===1?[tick(i,steps,range)]:[tick(i,steps,range),tick(j,steps,range)];
        if(data.parametric){
          for(const p of data.parametric(x,y,parameters))consider(p);
        }else if(data.quadratic){
          for(const p of data.quadratic(x,y,parameters))consider(p);
        }else if(basis.length>=4){
          for(const p of roots(basis,cut,x,y))if(Math.abs(p.z)<=2*range)consider({...p,parameters});
        }else if(conic){
          for(const p of roots([...basis,zero],{i:swap?1:0,j:3,k:swap?0:1,h:2},x,0))
            if(Math.abs(p.z)<=range*2)consider({...p,x:swap?p.z:x,y:swap?x:p.z,z:0,swap,parameters});
        }else if(dimensions===2){
          consider({x,y,z:0,branch:1,p:plus(plus(basis[2],basis[0],x),basis[1],y),parameters});
        }else consider({x,y:0,z:0,branch:1,p:plus(basis[1],basis[0],x),parameters});
      }
    }
  }
  return best;
}

export function memberInput(kind:'kleinQuadric'|'lineFamily',mesh:Mesh,sample:Sample){
  if(!sample.parameters)return;
  const {basis,linear,cut}=mesh,{parameters:[x,y],branch,swap}=sample;
  if(mesh.parametric)return {id:'CongruenceLine',args:[x,y]};
  if(mesh.quadratic)return {id:'QuadraticSectionLine',args:[...sample.parameters,String(branch)]};
  if(basis.length===2)return {id:'PencilMember',args:[x]};
  if(basis.length===3)return linear?{id:'PlaneMember',args:[x,y]}:
    {id:'ConicMember',args:[x,String(branch),swap?'1':'0']};
  return {id:kind==='kleinQuadric'?'SectionLineKlein':'SectionLine',
    args:[String(cut.i+1),String(cut.j+1),String(cut.k+1),x,y,String(branch)]};
}
// Ideal lines have no real 3D endpoints. Their normalized rational Plücker
// components can still place the marker in this real chart.
export function chartMarker(basis:readonly Row[],cut:Section,points:readonly V[]|null|undefined,plucker?:readonly ExactComplexInput[],quadratic?:{chart:number;t:number}){
  if(quadratic){
    const q=points&&points.length>=2&&fromPlane(points[0],points[1],quadratic.chart);
    if(q&&Math.abs(q[1]-quadratic.t)<1e-7)return {x:q[0],y:q[2],z:q[3]};
    return;
  }
  if(points&&points.length>=2)return locate(basis,cut,wedge(points[0],points[1]));
  if(plucker?.length!==6)return;
  const p=plucker.map(entry=>{
    const [re,im]=typeof entry==='string'?[entry,'0']:entry;
    if(im!=='0'||!/^[-+]?\d+(?:\/[1-9]\d*)?$/.test(re))return NaN;
    const [n,d=1]=re.split('/').map(Number);
    return n/d;
  });
  if(p.every(Number.isFinite))return locate(basis,cut,p);
}
export function locate(basis:readonly Row[],cut:Section,p:Row){
  // The coordinate change is for a highlighted marker only.
  const n=basis.length;
  const mat=p.map((v,j)=>[...basis.map(row=>row[j]),v]);
  for(let i=0;i<n;i++){
    const pivot=mat.findIndex((row,r)=>r>=i&&Math.abs(row[i])>1e-12);
    if(pivot<0)return;
    [mat[i],mat[pivot]]=[mat[pivot],mat[i]];
    const s=mat[i][i];
    mat[i]=mat[i].map(v=>v/s);
    for(let r=0;r<mat.length;r++)if(r!==i)mat[r]=plus(mat[r],mat[i],-mat[r][i]);
  }
  if(mat.slice(n).some(row=>Math.abs(row[n])>1e-6*Math.max(...p.map(Math.abs))))return;
  const idx=n<4?[0,1,2,n-1]:[cut.i,cut.j,cut.k,cut.h];
  const scale=mat[idx[3]]?.[n];
  if(!scale||mat.slice(0,n).some((r,i)=>!idx.includes(i)&&Math.abs(r[n]/scale)>1e-6))return;
  const [x,y,z]=idx.map((i,k)=>k>=n-1?0:mat[i][n]/scale);
  return {x,y,z};
}
