import {Color,OrthographicCamera,Vector3,type PerspectiveCamera} from 'three/webgpu';
import type {PublicationGradient} from '@projective3d/contracts';
import type {Sheet} from './pointVisibility';
import type {Crop} from './publication';
import {shade} from './publicationLighting.ts';

type RGB=[number,number,number];
const bytes=(v:RGB)=>v.map(c=>255*(c<=.0031308?12.92*c:1.055*c**(1/2.4)-.055)) as RGB;
function checked(type:PublicationGradient['type'],coords:PublicationGradient['coords'],
  sample:(t:number)=>RGB):PublicationGradient|undefined{
  const stops:PublicationGradient['stops']=[];
  // Check interpolation in the same encoded sRGB space as the browser.
  function push(t:number,v:RGB){
    stops.push([t,'#'+v.map(c=>Math.round(c).toString(16).padStart(2,'0')).join('')]);
  }
  function visit(a:number,b:number,u:RGB,v:RGB,level:number):boolean{
    for(const f of [.2,.5,.8]){
      const w=bytes(sample(a+(b-a)*f));
      if(w.some((c,i)=>Math.abs(c-((1-f)*Math.round(u[i])+f*Math.round(v[i])))>1)){
        if(level===16||stops.length>=512)return false;
        const m=(a+b)/2,q=bytes(sample(m));
        return visit(a,m,u,q,level+1)&&visit(m,b,q,v,level+1);
      }
    }
    push(b,v);return true;
  }
  const u=bytes(sample(0));
  push(0,u);
  if(visit(0,1,u,bytes(sample(1)),0))return {type,coords,stops};
}

// These are one-dimensional fields by construction. Do not infer a
// radial field by just comparing a few interpolated colors on a mesh.
export function svgGradient(surface:Sheet,camera:OrthographicCamera|PerspectiveCamera,
  width:number,height:number,crop:Crop){
  if(!(camera instanceof OrthographicCamera)||surface.wireframe)return;
  const normal=new Vector3().setFromMatrixColumn(camera.matrixWorld,2).normalize();
  const tint=new Color(surface.color??'#7797c7').toArray() as RGB;
  const matrix=camera.projectionMatrix.elements;
  if('center' in surface&&(!surface.shading||surface.shading==='diffuse')){
    if(Math.abs(normal.dot(new Vector3(-.3,-.5,.8).normalize()))<1-1e-12)return;
    const r=surface.radius*width*matrix[0]/2;
    if(!(r>0)||Math.abs(height*matrix[5]-width*matrix[0])>1e-10)return;
    const c=new Vector3(...surface.center).project(camera);
    return checked('radial',[(1+c.x)*width/2-crop.left,(1-c.y)*height/2-crop.top,r,0],
      t=>tint.map(v=>v*(.55+.45*Math.sqrt(1-t*t))) as RGB);
  }
  if(!('vertices' in surface)||'indices' in surface||surface.shading!=='height')return;
  const [a,b,c]=surface.vertices.map(p=>new Vector3(...p));
  const n=b.sub(a).cross(c.sub(a)).normalize(),dot=n.dot(normal);
  if(Math.abs(dot)<1e-10)return;
  function z(x:number,y:number){
    const p=new Vector3(2*(crop.left+x)/width-1,1-2*(crop.top+y)/height,0).unproject(camera);
    return p.z+normal.z*(n.dot(a)-n.dot(p))/dot;
  }
  const base=z(0,0),dx=z(crop.width,0)-base,dy=z(0,crop.height)-base;
  const lo=Math.max(-14,base+Math.min(0,dx)+Math.min(0,dy));
  const hi=Math.min(14,base+Math.max(0,dx)+Math.max(0,dy));
  const u=dx/crop.width,v=dy/crop.height,s=u*u+v*v;
  if(!(lo<hi&&s>1e-18))return;
  const at=(h:number):[number,number]=>[(h-base)*u/s,(h-base)*v/s];
  return checked('linear',[...at(lo),...at(hi)],t=>shade(n.toArray(),0,'height',lo+t*(hi-lo),tint).rgb);
}
