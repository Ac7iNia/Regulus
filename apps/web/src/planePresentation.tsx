import {useLayoutEffect,useMemo,useRef} from 'react';
import {createPlaneGpu,type PlaneGpu,type PlaneGpuFrame} from '@projective3d/render';
import type {PlaneCamera} from './workspacePlanes';

// The SVG is also the live hit map and the source for vector publication.
// Only suppress its drawing ink once a complete GPU frame is available.
export function PlaneInk({frame,paused=false,onGpu}:{frame:PlaneGpuFrame;paused?:boolean;onGpu:(active:boolean)=>void}){
  const canvas=useRef<HTMLCanvasElement>(null);
  const gpu=useRef<PlaneGpu|null>(null);
  const latest=useRef(frame),hidden=useRef(paused);
  useLayoutEffect(()=>{
    const el=canvas.current!,host=el.parentElement!;
    let live=true;
    const fallback=()=>{if(live){host.dataset.backend='SVG';onGpu(false);}};
    fallback();
    void createPlaneGpu(el,fallback).then(engine=>{
      if(!live){engine.dispose();return;}
      gpu.current=engine;
      if(!hidden.current&&engine.draw(latest.current)){host.dataset.backend='WebGPU';onGpu(true);}
    }).catch(fallback);
    return ()=>{live=false;gpu.current?.dispose();gpu.current=null;delete host.dataset.backend;};
  },[onGpu]);
  useLayoutEffect(()=>{
    latest.current=frame;hidden.current=paused;
    if(paused)return;
    if(gpu.current){
      const host=canvas.current!.parentElement!,backend=gpu.current.draw(frame)?'WebGPU':'SVG';
      if(host.dataset.backend!==backend){host.dataset.backend=backend;onGpu(backend==='WebGPU');}
    }
  },[frame,paused,onGpu]);
  return <canvas ref={canvas} className="plane-ink" aria-hidden="true"/>;
}

// Generate the grid in the very same coordinates as the snapping lattice.
// Emit absolute screen segments so vector output also sees rotated axes.
export function PlaneGrid({width,height,camera,k,units,grid,axes}:{
  width:number;height:number;camera:PlaneCamera;k:number;units:number;grid:boolean;axes:boolean;
}){
  const paths=useMemo(()=>{
    const a=camera.angle??0,s=Math.sin(a),c=Math.cos(a),sign=camera.flipped?-1:1;
    const radius=Math.hypot(width,height)/2+1;
    function line(axis:number,shift:number){
      const u=axis===0?sign*c:-s,v=axis===0?-sign*s:-c;
      const x=width/2+shift*u,y=height/2+shift*v;
      return 'M'+[x-v*radius,y+u*radius]+'L'+[x+v*radius,y-u*radius];
    }
    function lines(n:number){
      let d='';
      const step=units*k*n;
      if(!Number.isFinite(step)||step<1)return d;
      for(const axis of [0,1]){
        const start=-((axis?camera.y:camera.x)%(units*n))*k;
        for(let i=-Math.ceil(radius/step)-1;i<=Math.ceil(radius/step)+1;i++)
          d+=line(axis,start+step*i);
      }
      return d;
    }
    return [lines(1),lines(5),line(0,-camera.x*k)+line(1,-camera.y*k)];
  },[camera,width,height,k,units]);
  return <>
    <g pointerEvents="none" data-publication="plane" display={grid?undefined:'none'}>
      <path d={paths[0]} fill="none" className="sheet-grid" stroke="#dfe4ef" strokeWidth={.7}/>
      <path d={paths[1]} fill="none" className="sheet-grid major" stroke="#dfe4ef" strokeWidth={1}/>
    </g>
    <path pointerEvents="none" data-publication="axes" display={axes?undefined:'none'} d={paths[2]} className="sheet-axis" stroke="#bdc5de" fill="none"/>
  </>;
}
