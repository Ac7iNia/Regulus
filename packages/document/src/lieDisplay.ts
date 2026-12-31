import {insideClips} from '@projective3d/contracts';
import type {Appearance,ConstructionDefinition,ConstructionResult,DisplayCircle,DisplayFace,DisplayLabel,DisplayMap,
  DisplayPoint,DisplaySegment,DisplaySphere,DisplaySurfaceStyle,DisplayVector3 as Vec,SphereFamilyData} from '@projective3d/contracts';

export type LieElement=
  |{kind:'sphere';center:Vec;radius:number}
  |{kind:'plane';normal:Vec;offset:number}
  |{kind:'infinity'};

/** View coordinates only. Keep the signed radius, including a point sphere.
 * An ill-conditioned chart is omitted, never reclassified as a plane. */
export function lieElement(row:readonly number[]):LieElement|undefined{
  if(row.length!==6||!row.every(Number.isFinite))return;
  const [x,y,z,w,q,r]=row;
  if(!w&&!r)return !x&&!y&&!z&&q?{kind:'infinity'}:undefined;
  const pivot=w||-r;
  const [a,b,c,,h,t]=row.map(v=>v?v/pivot:0),center:Vec=[a,b,c];
  const norm2=a*a+b*b+c*c;
  const residual=Math.abs(norm2-(w?h:0)-t*t)/Math.max(1,norm2,t*t);
  const scale=Math.max(1,Math.abs(a),Math.abs(b),Math.abs(c),Math.abs(h),Math.abs(t),
    w&&r?Math.max(1,Math.sqrt(norm2))/Math.abs(t):1);
  if(!(scale*(residual+128*Number.EPSILON)<=1e-9))return;
  return w?{kind:'sphere',center,radius:t}:{kind:'plane',normal:center,offset:h/2};
}

export function lieMembers(f:SphereFamilyData):readonly (readonly number[])[]{
  return f.solutions??f.sampleRows??[];
}
export type FamilySamples=(f:SphereFamilyData)=>readonly (readonly number[])[];

type Layers={points:DisplayPoint[];faces:DisplayFace[];spheres:DisplaySphere[];circles:DisplayCircle[];segments:DisplaySegment[];maps:DisplayMap[];labels:DisplayLabel[]};
const along=(p:Vec,n:Vec,d:number):Vec=>[p[0]+d*n[0],p[1]+d*n[1],p[2]+d*n[2]];
const scaled=(p:readonly number[],d:number):Vec=>[p[0]*d,p[1]*d,p[2]*d];
const cross=([a,b,c]:Vec,[x,y,z]:Vec):Vec=>[b*z-c*y,c*x-a*z,a*y-b*x];
const axes:readonly Vec[]=[[1,0,0],[0,1,0],[0,0,1]];
function planeAxes(n:Vec):readonly [Vec,Vec]{
  const [a,b,c]=n;
  const u:Vec=Math.abs(c)<.9?[-b,a,0]:[0,-c,b];
  const side=scaled(u,1/Math.hypot(...u));
  return [side,cross(n,side)];
}

// In a (+,+,-) point series the metric dual of w is a*A + b*B - t*T.
// Its norm is -1/R² for a circle. At infinity its spatial part vanishes
// and the two directions of the affine section collapse onto one line.
function pointSeries(f:SphereFamilyData){
  if(f.type!=='series'||f.signature[0]!==2||f.signature[1]!==1||
    f.basis.length!==3||f.basis.some(v=>v[5]!==0))return;
  const [A,B,T]=f.basis,a=A[3],b=B[3],t=T[3];
  if(!t)return;
  const p=scaled(T,1/t),u=along(scaled(A,1),p,-a),v=along(scaled(B,1),p,-b);
  const n=cross(u,v),area=Math.hypot(...n),s=t*t-a*a-b*b;
  const offset=along(scaled(u,a),v,b);
  const error=(f.residual+128*Number.EPSILON)*Math.max(1,a*a+b*b+t*t);
  if(![...p,...offset,area,s,error].every(Number.isFinite))return;
  if(s>error&&area>error){
    const center=along(p,offset,-1/s),radius=1/Math.sqrt(s),normal=scaled(n,1/area);
    if([...center,radius,...normal].every(Number.isFinite))return {center,radius,normal};
  }else if(Math.abs(s)<=error&&area<=error&&Math.hypot(...offset)<=error){
    const direction=Math.hypot(...u)>Math.hypot(...v)?u:v;
    const length=Math.hypot(...direction);
    if(length>0)return {endpoints:[p,along(p,direction,1/length)] as const};
  }
}

/** The world view draws finite solutions and actual point loci only. */
export function sphereFamilyHasDrawing(f:SphereFamilyData):boolean{
  if(f.type!=='finite')return !!pointSeries(f);
  return !!f.solutions?.some(row=>{
    const e=lieElement(row);
    return e&&e.kind!=='infinity';
  });
}

/** All strokes in a family belong to one pickable curve, with independent
 * closed loops. No sampled member enters the construction graph. */
export function appendLie(layers:Layers,d:ConstructionDefinition,r:Extract<ConstructionResult,{status:'valid'}>,
  appearance:Appearance,color:string,size:number,style:DisplaySurfaceStyle&{bounds?:number},samples?:FamilySamples){
  const {id,name}=d,{bounds,clip}=style;
  const family=d.kind==='sphereFamily'?r.value.sphereFamily:undefined;
  if(family?.type==='empty'||family?.type==='all')return;
  const locus=family&&pointSeries(family);
  if(family&&family.type!=='finite'&&!locus&&!samples)return;
  const stroke={id,color,size,bounds,clip,lineStyle:appearance.lineStyle};
  const {labelOffset,labelFontSize}=appearance;
  let anchor:Vec|undefined,facesOnly=false;
  function arrow(a:Vec,b:Vec){
    if(family?.unions)return; // Ordinary Apollonius solutions are unoriented.
    layers.segments.push({...stroke,extent:'segment',arrow:true,endpoints:[a,b]});
  }
  const vertices:number[]=[],indices:number[]=[];
  function loop(count:number,point:(i:number)=>Vec){
    const start=vertices.length/3;
    for(let i=0;i<count;i++){
      vertices.push(...point(i));
      indices.push(start+i,start+(i+1)%count);
    }
  }
  if(locus?.endpoints){
    layers.segments.push({...stroke,extent:'line',endpoints:locus.endpoints});
    anchor=locus.endpoints[0];
  }else if(locus){
    layers.circles.push({...stroke,...locus});
    anchor=along(locus.center,planeAxes(locus.normal)[0],locus.radius);
  }
  // Limit illustrative samples, never the actual finite solution set.
  const rows=locus?[]:family? (family.type==='finite'?family.solutions:samples?.(family))??[]:
    r.value.lieSphere?[r.value.lieSphere]:[];
  for(const [i,row] of rows.entries()){
    if(family&&family.type!=='finite'&&i>=12)break;
    const element=lieElement(row);
    if(!element||element.kind==='infinity')continue;
    if(element.kind==='plane'){
      const {normal:n,offset}=element,p=along([0,0,0],n,offset);
      const [u,v]=planeAxes(n);
      if(family){
        loop(4,k=>along(along(p,u,k<2?-1:1),v,k===0||k===3?-1:1));
      }else{
        const {planeFade,planeGrid,planeBorder}=appearance;
        const [a,b,c]=r.display??[];
        layers.faces.push({id,color,...style,region:'full',planeFade,planeGrid,planeBorder,
          vertices:a&&b&&c?[a,b,c]:[p,along(p,u,1),along(p,v,1)]});
        facesOnly=true;
      }
      arrow(p,along(p,n,.6));
      anchor??=along(p,u,.65);
      continue;
    }
    const {center,radius:signed}=element,radius=Math.abs(signed);
    if(!radius){
      if(insideClips(center,clip)){
        layers.points.push({id:id+'#'+i,ownerId:id,label:name,labelVisible:false,position:center,color,size});
        anchor??=center;
      }
      continue;
    }
    if(family){
      const finite=family.type==='finite',count=finite?96:64;
      for(let j=0;j<(finite?3:2);j++)loop(count,k=>{
        const t=k*2*Math.PI/count;
        return along(along(center,axes[j],radius*Math.cos(t)),axes[(j+1)%3],radius*Math.sin(t));
      });
    }else{
      layers.spheres.push({id,center,radius,color,...style});
      facesOnly=true;
    }
    // Keep both directions outside the surface, even for an opaque sphere.
    const top=along(center,axes[2],radius),tip=along(top,axes[2],Math.min(.7,Math.max(.2,radius*.35)));
    if(signed>0)arrow(top,tip);else arrow(tip,top);
    anchor??=along(center,axes[0],radius);
  }
  if(indices.length)layers.maps.push({...stroke,kind:'curve',vertices,indices,normals:[]});
  if(anchor&&appearance.labelVisible)layers.labels.push({id,text:name,color,position:anchor,offset:labelOffset,labelFontSize,facesOnly});
}
