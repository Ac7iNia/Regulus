import {chartEquations} from './lineAtlas.ts';
import {chartPoint,type DisplayModel} from './specialCharts.ts';
import type {Dot} from './lineSpaceMath.ts';
import {surface,type Layer} from './lineLayers.ts';
import type {CardData} from './lineStudy.ts';

// Keep the connectivity and unique world vertices across all camera changes.
export function indexSurface(shape:ReturnType<typeof surface>){
  const vertices:Dot[]=[],ids=new Map<Dot,number>();
  function index(p?:Dot){
    if(!p)return -1;
    let i=ids.get(p);
    if(i===undefined){i=vertices.length;ids.set(p,i);vertices.push(p);}
    return i;
  }
  const strokes=shape.strokes.map(s=>s.points.map(index)),dots=shape.dots.map(index);
  const cells=shape.faces.map(face=>face.map(index));
  return {vertices,strokes,cells,dots};
}

// Convert the exact section's display coefficients by congruence. In
// particular, never fit a quadric to the clipped sampling grid.
function analyticSurface(base:CardData,{f}:Layer,model:DisplayModel,radius:number){
  if(f.dimension!==2||f.type!=='congruence'||f.rank<3||f.quadratic||f.real===false)return;
  const rows=chartEquations(base,f);
  if(rows.length!==1)return;
  const [e,b,c,d,a]=rows[0],special=base.family.type==='special';
  const axes=[chartPoint({x:1,y:0,z:0},model),chartPoint({x:0,y:1,z:0},model),chartPoint({x:0,y:0,z:1},model)];
  const linear=({x,y,z}:Dot)=>b*x+c*y+d*z;
  const bilinear=(u:Dot,v:Dot)=>a*(special?(u.x*v.y+u.y*v.x)/2:u.z*v.z-u.x*v.x-u.y*v.y);
  const [x,y,z]=axes;
  const coefficients=[...axes.map(u=>bilinear(u,u)),e,2*bilinear(x,y),2*bilinear(x,z),linear(x),2*bilinear(y,z),linear(y),linear(z)];
  if(coefficients.every(Number.isFinite))return {coefficients,bounds:radius};
}

type Sampled={base:CardData;layer:Layer;radius:number;scale:number;density:number;useEquation:boolean;analytic?:ReturnType<typeof analyticSurface>;shape:ReturnType<typeof indexSurface>;signature:string};
// Structured cloning changes the identity of every card on a study update.
// Cache one mesh per visible layer. A point crossing a family changes its
// membership list, but not the equation or the projection of that family.
export function layerProjection(transform?:(point:Dot)=>Dot,model?:DisplayModel){
  let previous=new Map<string,Sampled>();
  return function projectLayers<T extends Layer&{id:string}>(base:CardData,layers:T[],radius:number,pixels=0,filled?:(layer:T)=>boolean,wireDensity?:(layer:T)=>number){
    const next=new Map<string,Sampled>();
    const result=layers.map(layer=>{
      const old=previous.get(layer.id);
      const {f,chart}=layer;
      const useEquation=!!model&&f.dimension===2&&!!filled?.(layer);

      const density=f.dimension===2&&!useEquation?wireDensity?.(layer)??1:1;
      const scale=f.dimension===1?pixels:0;
      const signature=old&&old.base===base&&old.layer===layer&&old.radius===radius&&old.scale===scale&&old.density===density&&old.useEquation===useEquation?old.signature:
        JSON.stringify([radius,scale,density,useEquation,base.family.type,base.chart,f.type,f.dimension,f.rank,f.inertia,f.preview,chart,f.members]);
      const same=old?.signature===signature;
      const analytic=same?old.analytic:useEquation&&model?analyticSurface(base,layer,model,radius):undefined;
      const shape=same?old.shape:analytic?{vertices:[],cells:[],dots:[],strokes:[]}:indexSurface(surface(base,layer,radius,scale,density));
      if(transform&&!same)shape.vertices=shape.vertices.map(transform);
      next.set(layer.id,{base,layer,radius,scale,density,useEquation,signature,shape,analytic});
      return {...layer,dimension:f.dimension,shape,analytic};
    });
    previous=next;
    return result;
  };
}
