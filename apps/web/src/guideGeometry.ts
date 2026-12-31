import type {DisplayVector3 as Vec} from '@projective3d/contracts';
import type {ConstructionGuide} from '@projective3d/render';

// All of these operations are on transient world-space display coordinates.
// No fitted position, tolerance or sampled curve becomes a tool input.
export const sub=(a:Vec,b:Vec):Vec=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const times=(a:Vec,k:number):Vec=>[a[0]*k,a[1]*k,a[2]*k];
export const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const cross=(a:Vec,b:Vec):Vec=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const along=(p:Vec,u:Vec,x:number,v:Vec=u,y=0):Vec=>[
  p[0]+u[0]*x+v[0]*y,p[1]+u[1]*x+v[1]*y,p[2]+u[2]*x+v[2]*y
];
export const midpoint=(a:Vec,b:Vec):Vec=>[a[0]/2+b[0]/2,a[1]/2+b[1]/2,a[2]/2+b[2]/2];
export function unit(d:Vec){
  const length=Math.hypot(...d);
  if(length>0&&Number.isFinite(length))return [d[0]/length,d[1]/length,d[2]/length] as Vec;
}
export function chain(guide:ConstructionGuide,vertices:Vec[],closed:boolean){
  for(let i=1;i<vertices.length;i++)guide.strokes.push({a:vertices[i-1],b:vertices[i]});
  if(closed&&vertices.length>2)guide.strokes.push({a:vertices.at(-1)!,b:vertices[0]});
}

// A dihedral angle is drawn in a section perpendicular to its edge.
// Omit the preview when the section cannot resolve two separate rays.
export function angleGuide(guide:ConstructionGuide,[a,b,p,q]:Vec[],dihedral:boolean,bisect:boolean){
  guide.strokes.push({a,b});
  if(!p)return;
  guide.strokes.push({a:b,b:p});
  if(dihedral){
    guide.strokes.push({a,b:p});
    if(!q)return;
    guide.strokes.push({a,b:q},{a:b,b:q});
  }
  const axis=dihedral?unit(sub(b,a)):undefined;
  if(dihedral&&!axis)return;
  const o=dihedral?midpoint(a,b):b;
  const section=(x:Vec)=>{
    const d=sub(x,o);
    return axis?sub(d,times(axis,dot(d,axis))):d;
  };
  const r=section(dihedral?p:a),s=section(dihedral?q:p);
  const u=unit(r),v=unit(s);
  const length=Math.min(Math.hypot(...r),Math.hypot(...s));
  if(!u||!v||length<1e-8*Math.hypot(...sub(b,a)))return;
  const normal=cross(u,v),sin=Math.hypot(...normal);
  if(sin<1e-7)return;
  const y=times(cross(normal,u),1/sin),angle=Math.atan2(sin,dot(u,v));
  const radius=.24*length;
  chain(guide,Array.from({length:25},(_,i)=>{
    const t=i*angle/24;
    return along(o,u,radius*Math.cos(t),y,radius*Math.sin(t));
  }),false);
  if(!bisect)return;
  for(const sign of [1,-1]){
    const d=unit(along(u,v,sign));
    if(!d)continue;
    if(!axis)guide.strokes.push({a:o,b:along(o,d,length),extent:'line'});
    else chain(guide,[along(a,d,-length/2),along(b,d,-length/2),along(b,d,length/2),along(a,d,length/2)],true);
  }
}

export function focalConic(guide:ConstructionGuide,[f,g,p]:Vec[],hyperbola:boolean){
  if(!p){
    guide.strokes.push({a:f,b:g});
    return;
  }
  const c=Math.hypot(...sub(g,f))/2,o=midpoint(f,g),u=unit(sub(g,f));
  if(!u)return;
  (guide.helpers??=[]).push({a:f,b:p},{a:g,b:p});
  const op=sub(p,o),x=dot(op,u),perp=sub(op,times(u,x)),y=Math.hypot(...perp);
  const span=Math.max(c,Math.hypot(...op));
  // Collinear samples do not select a unique supporting plane.
  if(!Number.isFinite(span)||Math.min(y,c)<span*1e-6)return;
  const v=times(perp,1/y);
  const sum=(Math.hypot(...sub(p,f))+Math.hypot(...sub(p,g)))/2;
  // Use the product of the half sum and half difference, c |x|, to
  // avoid subtracting nearly equal distances at the perpendicular bisector.
  const a=hyperbola?c*(Math.abs(x)/sum):sum;
  const b=Math.sqrt(hyperbola?c-a:a-c)*Math.sqrt(a+c);
  if(!(b>span*1e-6&&Number.isFinite(b)))return;
  guide.dots.push(o);
  if(!hyperbola){
    const phase=Math.atan2(y/b,x/a),path:Vec[]=[p];
    for(let i=1;i<144;i++){
      const t=phase+2*Math.PI*i/144;
      path.push(along(o,u,a*Math.cos(t),v,b*Math.sin(t)));
    }
    chain(guide,path,true);
    return;
  }
  if(a===0){
    // The displayed distances coincide on the bisector. Leave certification
    // of a double line to the kernel.
    guide.strokes.push({a:o,b:p,extent:'line'});
    return;
  }
  const reach=Math.max(16,8*span);
  const limit=Math.min(Math.acosh(reach/a),Math.asinh(reach/b));
  if(!Number.isFinite(limit))return;
  const cursorIndex=Math.round(80*Math.asinh(y/b)/limit);
  for(const sign of [-1,1]){
    const path:Vec[]=[];
    for(let i=-80;i<=80;i++){
      const t=limit*i/80;
      path.push(i===cursorIndex&&sign===Math.sign(x)?p:along(o,u,sign*a*Math.cosh(t),v,b*Math.sinh(t)));
    }
    chain(guide,path,false);
  }
}

export function parabola(guide:ConstructionGuide,foot:Vec,focus:Vec,u:Vec){
  const offset=sub(focus,foot),v=unit(offset);
  if(!v)return;
  const vertex=midpoint(focus,foot),p=Math.hypot(...offset)/2;
  guide.dots.push(vertex);
  guide.angle={corner:foot,u,v};
  (guide.helpers??=[]).push({a:foot,b:focus});
  // Relative to the vertex, x = 2 p t and y = p t², with y towards the focus.
  const path:Vec[]=[];
  for(let i=-96;i<=96;i++){
    // Keep more samples near the vertex and extend the tails for short
    // focal lengths without spending more vertices on each pointer move.
    const t=Math.sinh(i/24);
    path.push(along(vertex,u,2*p*t,v,p*t*t));
  }
  chain(guide,path,false);
}
