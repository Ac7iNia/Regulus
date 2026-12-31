import type {ConstructionDefinition,DisplayVector3 as Vec} from '@projective3d/contracts';
import type {ConstructionGuide} from '@projective3d/render';
import {specialKind,specialLocus} from '@projective3d/basic';

type XY=[number,number];
type Sample={t:number;p:Vec;screen?:XY};

// Freeze the base and camera for the gesture. Chords only locate the nearest
// parameter interval. Both preview and document evaluate the analytic apex.
export function prepareApexDrag(d:ConstructionDefinition,base:readonly Vec[],project:(p:Vec)=>XY|undefined,radius:number){
  const kind=specialKind(d);
  if(!kind)throw Error('无效的特殊四面体顶点');
  const scalars=d.parameters.scalars!;
  const locus=specialLocus(kind,base,scalars[2]==='2');
  let current=Number(d.parameters.scalars![1]);
  const guide:ConstructionGuide={cursor:locus.at(current),kind:'object',dots:[],strokes:[]};
  const intervals:[Sample,Sample][]=[];
  for(const branch of locus.sample(radius,current)){
    let previous:Sample|undefined;
    for(const t of branch){
      let p:Vec;
      try{p=locus.at(t);}catch{previous=undefined;continue;}
      const node={p,t,screen:project(p)};
      if(locus.discrete){
        guide.dots.push(p);
        if(node.screen)intervals.push([node,node]);
      }else if(previous){
        guide.strokes.push({a:previous.p,b:p});
        if(previous.screen&&node.screen)intervals.push([previous,node]);
      }
      previous=node;
    }
  }
  function pick(x:number,y:number){
    let best=Infinity,near=Infinity,selected:[Sample,Sample]|undefined;
    for(const pair of intervals){
      const [a,b]=pair,[u,v]=a.screen!,dx=b.screen![0]-u,dy=b.screen![1]-v;
      const t=Math.min(1,Math.max(0,((x-u)*dx+(y-v)*dy)/(dx*dx+dy*dy||1)));
      const cost=(u+t*dx-x)**2+(v+t*dy-y)**2;
      const travel=Math.abs(current-(a.t+t*(b.t-a.t)));
      if(cost<best-1e-7||Math.abs(cost-best)<=1e-7&&travel<near){
        best=cost;near=travel;selected=pair;
      }
    }
    if(!selected)return;
    const [a,b]=selected;
    let lo=Math.min(a.t,b.t),hi=Math.max(a.t,b.t);
    function distance(t:number){
      try{
        const xy=project(locus.at(t));
        return xy?(xy[0]-x)**2+(xy[1]-y)**2:Infinity;
      }catch{return Infinity;}
    }
    for(let i=0;i<22&&hi>lo;i++){
      const third=(hi-lo)/3;
      if(distance(lo+third)<distance(hi-third))hi-=third;
      else lo+=third;
    }
    const t=[a.t,b.t,(lo+hi)/2].sort((u,v)=>distance(u)-distance(v))[0];
    if(t===current)return;
    const p=locus.at(t);
    current=t;
    return p;
  }
  return {guide,pick,definition:()=>({...d,parameters:{...d.parameters,scalars:[kind,String(current),...scalars.slice(2)]}})};
}
