import {useEffect,useState} from 'react';
import type {AlgebraValue} from '@projective3d/basic/algebra';
import type {HomogeneousInput} from '@projective3d/contracts';

// Orthographic study preview only. All membership, coincidence and metric
// decisions were made exactly in the evaluator, before this conversion.
type Vec=number[];
function number(text:string){
  const [a,b='1']=text.split('/');
  return Number(a)/Number(b);
}
const add=(p:Vec,q:Vec)=>p.map((v,i)=>v+q[i]);
const scale=(p:Vec,t:number)=>p.map(v=>v*t);
const dot=(p:Vec,q:Vec)=>p.reduce((s,v,i)=>s+v*q[i],0);
const cross=([a,b,c]:Vec,[x,y,z]:Vec)=>[b*z-c*y,c*x-a*z,a*y-b*x];
const unit=(p:Vec)=>scale(p,1/Math.hypot(...p));
const right=unit([1,-.64,0]),up=unit(cross([.64,1,.52],right));

function scene(orbit:AlgebraValue){
  const source=orbit.point as AlgebraValue;
  const vertices=(source.vertices as HomogeneousInput[]).map(v=>{
    const a=v.map(z=>number(typeof z==='string'?z:z[0]));
    return scale(a.slice(0,3),1/a[3]);
  });
  const center=scale(vertices.reduce(add),.25);
  const corners=vertices.map(v=>add(v,scale(center,-1)));
  const points=(orbit.points as AlgebraValue[]).map(v=>{
    const weights=(v.entries as AlgebraValue[][]).map(([z])=>z.imaginary==='0'?number(String(z.real)):NaN);
    const sum=weights.reduce((a,b)=>a+b,0);
    return corners.map((p,i)=>scale(p,weights[i]/sum)).reduce(add);
  });
  const radius=Math.max(...corners.concat(points).map(v=>Math.hypot(...v)));
  if(!Number.isFinite(radius)||!radius)return;
  const project=(v:Vec)=>[100+dot(v,right)*76/radius,84-dot(v,up)*76/radius];
  return {points,corners,project};
}

// The two nontrivial even cycle types are a 120-degree rotation around
// the fixed vertex and a half turn around the opposite edge midpoints.
function rotation(corners:Vec[],p:number[]){
  const moved=p.flatMap((x,i)=>x===i+1?[]:[i]);
  if(moved.length===3){
    const i=moved[0],j=p[i]-1;
    const axis=unit(corners[p.findIndex((x,i)=>x===i+1)]);
    return {axis,angle:Math.sign(dot(axis,cross(corners[i],corners[j])))*Math.PI*2/3};
  }
  if(moved.length===4&&p.every((x,i)=>p[x-1]===i+1)){
    return {axis:unit(add(corners[0],corners[p[0]-1])),angle:Math.PI};
  }
}

export function OrbitPreview({orbit}:{orbit:AlgebraValue}){
  const [choice,setChoice]=useState(1);
  const [time,setTime]=useState<number>();
  useEffect(()=>{setTime(undefined);},[orbit]);
  const playing=time!==undefined;
  useEffect(()=>{
    if(!playing)return;
    const start=performance.now();
    let frame=requestAnimationFrame(draw);
    function draw(now:number){
      const t=(now-start)/900;
      if(t>=1){setTime(undefined);return;}
      setTime(t);
      frame=requestAnimationFrame(draw);
    }
    return ()=>cancelAnimationFrame(frame);
  },[playing]);
  const data=scene(orbit);
  if(!data)return null;
  const {points,corners,project}=data;
  const selected=Math.min(choice,points.length-1);
  const perm=(orbit.representatives as number[][])[selected];
  const motion=orbit.regular===true&&rotation(corners,perm);
  let current=points[selected];
  if(motion&&time!==undefined){
    const {angle,axis}=motion,x=points[0],c=Math.cos(time*angle),s=Math.sin(time*angle);
    current=add(add(scale(x,c),scale(cross(axis,x),s)),scale(axis,dot(axis,x)*(1-c)));
  }
  const [x,y]=project(current);
  return <details>
    <summary style={{cursor:'pointer'}}>预览轨道与不动点</summary>
    <svg viewBox="0 0 200 168" role="img" aria-label="轨道投影" style={{width:'100%',maxHeight:200}}>
      {corners.map((v,i)=>corners.slice(i+1).map((w,j)=>{
        const [x1,y1]=project(v),[x2,y2]=project(w);
        return <line key={i+'-'+j} x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--line)"/>;
      }))}
      <path stroke="var(--ink)" d="M95 84h10m-5-5v10"><title>全群不动点</title></path>
      {points.map((p,i)=>{
        const [cx,cy]=project(p);
        return <circle key={i} cx={cx} cy={cy} r="3" fill="var(--accent)"/>;
      })}
      <circle cx={x} cy={y} r="5" fill="var(--red)"/>
    </svg>
    <select aria-label="预览轨道像" value={selected} onChange={e=>{setChoice(Number(e.target.value));setTime(undefined);}}>
      {points.map((_,i)=><option key={i} value={i}>像点 {i+1}</option>)}
    </select>
    {motion&&typeof window!=='undefined'&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches&&
      <button onClick={()=>setTime(playing?undefined:0)}>{playing?'停止':'演示旋转'}</button>}
  </details>;
}
