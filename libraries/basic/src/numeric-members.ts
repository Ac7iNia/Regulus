import type {ConstructionDefinition,ConstructionResult,DisplayVector3 as Vec,GeometryValue,KernelPort} from '@projective3d/contracts';
import {checkedConstruction,output,tetrahedronFaces} from '@projective3d/library';
import {pointPreview,preview} from './numeric-construction.ts';
import {ddConstruction} from './numeric-dd-geometry.ts';
import {finiteBasis} from './numeric-projective.ts';
import {NumericCheck,add,cross,dot,norm,normal,scaleOf,shapeCondition,sub,trusted,uncertain,unit,validRadius} from './numeric-vector.ts';

export const numericMembers=new Set(['Frame','TriangleAngle','TriangleAngleCosine','TrianglePlane',
  'FaceCenter','Altitude','Insphere','Circumsphere']);

function frame(owners:readonly GeometryValue[],kernel:KernelPort,n:number){
  if(!owners.every(trusted))return uncertain();
  const p=owners.flatMap(v=>finiteBasis(v,kernel)),check=new NumericCheck(owners);
  if(p.length!==n)return uncertain();
  const shape=shapeCondition(p);
  if(!(shape*check.resolution<1))return uncertain();
  check.amplify(shape);
  return {p,shape,check};
}
function scalar(check:NumericCheck,approximation:number,dimension:number){
  return check.finish({status:'valid',display:[],value:{kind:'scalar',points:[],approximate:true,scalar:{approximation,dimension}}});
}
function angle(check:NumericCheck,a:Vec,b:Vec,cosine:boolean){
  const u=unit(a),v=unit(b),c=dot(u,v),s=norm(cross(u,v));
  check.measure(c*c+s*s-1);
  return scalar(check,cosine?Math.min(1,Math.max(-1,c)):Math.atan2(s,c),0);
}

// The exact relation among the three opposite edge products is deliberately
// absent. A small numerical difference cannot grant access to k_op.
export function numericalFeature(owners:readonly GeometryValue[],kernel:KernelPort,key:string){
  const {p,shape,check}=frame(owners,kernel,4);
  check.amplify(6*shape);
  const [a,b,c,d]=p;
  if(key==='V'||key==='V_or'){
    const u=sub(b,a),v=sub(c,a),w=sub(d,a),det=dot(cross(u,v),w);
    if(det===0)return uncertain();
    check.measure(dot(u,cross(v,w))/det-1);
    return scalar(check,(key==='V'?Math.abs(det):det)/6,3);
  }
  const m=/^(a|S|theta|alpha|c)_([1-4]{1,3})$/.exec(key);
  if(!m||new Set(m[2]).size!==m[2].length)return uncertain();
  const [i,j,k]=[...m[2]].map(s=>Number(s)-1);
  if(m[1]==='S'&&m[2].length===1){
    const [x,y,z]=tetrahedronFaces[i].map(index=>p[index]);
    const area=norm(cross(sub(y,x),sub(z,x)));
    check.measure(norm(cross(sub(z,y),sub(x,y)))/area-1);
    return scalar(check,area/2,2);
  }
  if(m[2].length===2){
    const edge=sub(p[j],p[i]);
    if(m[1]==='a')return scalar(check,norm(edge),1);
    if(m[1]==='theta'||m[1]==='c'){
      const [left,right]=p.filter((_,n)=>n!==i&&n!==j).map(x=>cross(edge,sub(x,p[i])));
      return angle(check,left,right,m[1]==='c');
    }
  }
  if(m[2].length===3&&(m[1]==='alpha'||m[1]==='c'))
    return angle(check,sub(p[i],p[j]),sub(p[k],p[j]),m[1]==='c');
  return uncertain();
}

export function numericalMember(d:ConstructionDefinition,owners:readonly GeometryValue[],kernel:KernelPort):ConstructionResult{
  const op=d.tool.name,triangle=op.startsWith('Triangle');
  if(d.parameters.precisionMode==='dd'){
    const extended=ddConstruction(op==='Frame'?{...d,tool:{...d.tool,name:'Tetrahedron'}}:d,owners,[],[]);
    if(extended)return extended;
  }
  const {p,shape,check}=frame(owners,kernel,triangle?3:4);
  const result=(value:GeometryValue)=>check.finish(output(kernel,value));
  if(op==='Frame')return result({kind:'tetrahedron',points:[],approximate:true,previewBasis:p});
  if(op==='TrianglePlane')return result({kind:'plane',points:[],approximate:true,previewBasis:p});
  if(op==='Insphere'||op==='Circumsphere'){
    const inscribed=op==='Insphere';
    const c=preview({...d,kind:'point',tool:{...d.tool,name:inscribed?'Incenter':'Circumcenter'}},owners,[],kernel);
    if(c.status!=='valid'||!c.value.previewPoint||!c.value.precision)return uncertain();
    const center=c.value.previewPoint;
    const radii=inscribed?tetrahedronFaces.map(f=>{
      const vertices=f.map(i=>p[i]);
      return Math.abs(dot(sub(center,vertices[0]),normal(vertices)));
    }):p.map(x=>norm(sub(center,x)));
    const radius=radii[0];
    if(!validRadius(radius))return uncertain();
    const radial=new NumericCheck([...owners,c.value]);
    radial.amplify(2*shape*scaleOf(...p,center)/radius);
    radial.measure(...radii.map(r=>r/radius-1));
    for(const x of center)radial.measure(((x+radius)-x)/radius-1,((x-radius)-x)/radius+1);
    return checkedConstruction(radial.finish(output(kernel,{kind:'sphere',points:[],approximate:true,previewBall:{center,radius}})),[c.value]);
  }
  const i=Number(d.parameters.scalars?.[0])-1;
  if(!Number.isInteger(i)||!p[i])return uncertain();
  const rest=p.filter((_,j)=>j!==i);
  const [a,b,c]=rest;
  if(triangle){
    check.amplify(2*shape);
    return angle(check,sub(a,p[i]),sub(b,p[i]),op==='TriangleAngleCosine');
  }
  if(op==='FaceCenter'){
    const g=add(add(a,sub(b,a),1/3),sub(c,a),1/3);
    check.measure(norm(add(add(sub(a,g),sub(b,g)),sub(c,g)))/scaleOf(...rest));
    check.amplify(scaleOf(...rest)/scaleOf(g));
    return check.finish(pointPreview(g));
  }
  const n=normal(rest),foot=add(p[i],n,dot(n,sub(a,p[i])));
  check.measure(dot(n,sub(foot,a))/scaleOf(...p),dot(n,unit(sub(a,b))),dot(n,unit(sub(a,c))));
  check.amplify(2*shape*scaleOf(...p)/norm(sub(foot,p[i])));
  return result({kind:'line',points:[],approximate:true,extent:'line',previewBasis:[p[i],foot]});
}
