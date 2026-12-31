import {regionClipLimit,type ConstructionDefinition as Def,type DisplayMap,type DisplayRegion,
  type DisplaySnapshot,type DisplaySurface,type DisplayVector3 as Vec,type RegionClip} from '@projective3d/contracts';
import {buildDefinition} from '@projective3d/basic';
import {along,cross,dot,times,unit} from './guideGeometry.ts';
import {planeRings,sphereArcs} from './sectionRings.ts';

export interface SectionDraft {
  shape:'plane'|'sphere';axis:number;side:1|-1;center:Vec;radius:number;normal?:Vec;
}
export const position=(draft:SectionDraft)=>draft.shape==='plane'?draft.center[draft.axis]:draft.radius;
export function placed(d:SectionDraft,t:number):SectionDraft{
  const value=Math.round(Math.max(d.shape==='sphere'?.01:-100,Math.min(100,t))*100)/100;
  return d.shape==='plane'?{...d,center:d.center.map((x,i)=>i===d.axis?value:x) as [number,number,number]}:
    {...d,radius:value};
}
const axisVector=(axis:number,magnitude:number):Vec=>[axis===0?magnitude:0,axis===1?magnitude:0,axis===2?magnitude:0];
// The stored offset is n·X, not the distance to the origin. Keep decimal
// coefficients exact in the construction. Only the display uses unit vectors.
export function sectionFrame(d:SectionDraft){
  const coefficients=d.normal??axisVector(d.axis,1),normal=unit(coefficients);
  if(!normal)throw new Error('法向量不能为零');
  const step=times(coefficients,1/dot(coefficients,coefficients));
  const offset=position(d)/Math.hypot(...coefficients);
  const origin=times(normal,offset);
  const u=d.normal?unit(cross(normal,Math.abs(normal[2])<.9?[0,0,1]:[1,0,0]))!:axisVector((d.axis+1)%3,1);
  return {coefficients,normal,step,offset,origin,u,v:cross(normal,u)};
}
const sideOf=(d:SectionDraft):RegionClip['region']=>d.shape==='plane'?
  d.side===1?'positive':'negative':d.side===1?'inside':'outside';

export function sectionObject(definitions:readonly Def[],target:string,boundary:string,region:RegionClip['region'],action:'restrict'|'extract',closed=true){
  const surface=definitions.find(d=>d.id===target),shape=definitions.find(d=>d.id===boundary);
  if(!surface||!shape)throw new Error('裁剪对象已变化');
  const restrict=action==='restrict';
  const tool=restrict?'Restrict_'+shape.kind+'Sides':'Intersectsurface_'+shape.kind;
  const args=restrict?[region==='negative'||region==='outside'?'-1':'1',closed?'1':'0']:[];
  const [created]=buildDefinition(tool,[surface,shape],args,definitions);
  const next=restrict?created:{...created,appearance:{...created.appearance,color:'#ed8124',size:1.4}};
  return {definitions:[...definitions,next],selection:next.id};
}

// Always build from the live definitions. No GPU hit, mesh coordinate or
// contour vertex enters an equation. A single document.replace owns undo.
export function applySection(source:readonly Def[],target:string,d:SectionDraft,action:'keep'|'extract',slider:boolean){
  const definitions=source.slice(),index=source.findIndex(item=>item.id===target);
  const original=definitions[index],prior=original?.appearance?.regionClips??[];
  if(!original||prior.length>=regionClipLimit)throw new Error('请先移除一个裁剪对象');
  const sphere=d.shape==='sphere',t=position(d);
  let parameter=String(t);
  if(slider){
    const min=sphere?.01:-100;
    const [control]=buildDefinition('Slider',[],[String(min),'100','1/100'],definitions);
    definitions.push({...control,parameters:{...control.parameters,tick:Math.round((t-min)*100)}});
    parameter=control.name;
  }
  let shape:Def;
  if(sphere){
    const [center]=buildDefinition('Point',[],d.center.map(String),definitions);
    definitions.push({...center,appearance:{visible:false}});
    [shape]=buildDefinition('SphereRadius',[center],[parameter],definitions);
  }else [shape]=buildDefinition('HomogeneousPlane',[],[...sectionFrame(d).coefficients.map(String),'-('+parameter+')'],definitions);
  definitions.push({...shape,appearance:{visible:false}});
  const region=sideOf(d);
  definitions[index]={...original,appearance:{...original.appearance,regionClips:[...prior,{id:shape.id,region}]}};
  return action==='extract'?sectionObject(definitions,target,shape.id,region,action):{definitions,selection:target};
}

// Display-only isolines. Reuse the actual mesh for higher degree surfaces.
// For analytic quadrics, instead sample F on the moving cross-section.
function curveMap(target:string,vertices:number[],indices:number[],clip:DisplayMap['clip'],bounds?:number):DisplayMap{
  return {id:target+'#cut-preview',ownerId:target,kind:'curve',vertices,indices,normals:[],clip,bounds,
    overlay:true,carriers:[target],color:'#ed8124',size:1.65};
}
function contour(target:string,v:DisplayMap['vertices'],indices:DisplayMap['indices'],values:Float64Array,
    clip:DisplayMap['clip'],bounds?:number):DisplayMap{
  const vertices:number[]=[],lines:number[]=[];
  function edge(a:number,b:number){
    const t=values[a]/(values[a]-values[b]);
    lines.push(vertices.length/3);
    for(let j=0;j<3;j++)vertices.push(t===1?v[3*b+j]:v[3*a+j]+t*(v[3*b+j]-v[3*a+j]));
  }
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2],x=values[a]<0,y=values[b]<0,z=values[c]<0;
    if(x===y&&y===z)continue;
    if(x!==y)edge(a,b);
    if(y!==z)edge(b,c);
    if(z!==x)edge(c,a);
    const k=vertices.length-6;
    if(vertices[k]===vertices[k+3]&&vertices[k+1]===vertices[k+4]&&vertices[k+2]===vertices[k+5]){
      vertices.length=k;
      lines.length-=2;
    }
  }
  return curveMap(target,vertices,lines,clip,bounds);
}
function meshContour(m:DisplayMap,d:SectionDraft){
  if(d.shape==='sphere'){
    const {vertices,indices}=sphereArcs(m,d.center,d.radius);
    return curveMap(m.id,vertices,indices,m.clip,m.bounds);
  }
  const v=m.vertices,values=new Float64Array(v.length/3);
  const n=d.normal??axisVector(d.axis,1),t=position(d);
  for(let i=0;i<v.length;i+=3)values[i/3]=n[0]*v[i]+n[1]*v[i+1]+n[2]*v[i+2]-t;
  return planeRings(m,sectionFrame(d),contour(m.id,v,m.indices,values,m.clip,m.bounds));
}
// An entire ellipse can fit between four samples. Complete the square in
// the cutting plane, retaining the regular sampler for unbounded sections.
function ellipseContour(m:DisplaySurface,{origin,u,v}:ReturnType<typeof sectionFrame>){
  const c=m.coefficients,linear:Vec=[c[6],c[8],c[9]];
  const quadratic=(r:Vec,s:Vec)=>c[0]*r[0]*s[0]+c[1]*r[1]*s[1]+c[2]*r[2]*s[2]+
    (c[4]*(r[0]*s[1]+r[1]*s[0])+c[5]*(r[0]*s[2]+r[2]*s[0])+c[7]*(r[1]*s[2]+r[2]*s[1]))/2;
  const a=quadratic(u,u),b=quadratic(u,v),h=quadratic(v,v),det=a*h-b*b;
  if(!(det>Number.EPSILON*16*Math.abs(a*h)))return;
  const p=dot(linear,u)/2+quadratic(origin,u),q=dot(linear,v)/2+quadratic(origin,v);
  const f=c[3]+dot(linear,origin)+quadratic(origin,origin);
  const x=(b*q-h*p)/det,y=(b*p-a*q)/det,t=-(f+x*p+y*q);
  const r=Math.sqrt(t/a),s=Math.sqrt(t*a/det),skew=-b/a*s;
  if(!Number.isFinite(r+s+skew+x+y)||!(r>0&&s>0))return;
  const limit=Math.min(10,m.bounds);
  if(Math.abs(x)+Math.hypot(r,skew)>limit||Math.abs(y)+s>limit)return;
  return closedContour(m,w=>along(origin,u,x+r*Math.cos(w)+skew*Math.sin(w),v,y+s*Math.sin(w)));
}
function closedContour(m:DisplaySurface,point?:(angle:number)=>Vec):DisplayMap{
  const n=128,vertices:number[]=[],indices:number[]=[];
  if(point)for(let i=0;i<n;i++){
    vertices.push(...point(i*2*Math.PI/n));
    indices.push(i,(i+1)%n);
  }
  return curveMap(m.id,vertices,indices,m.clip,m.bounds);
}
// On the cutting sphere write X = center + p, |p|² = radius². An
// isotropic quadratic becomes a plane in p, even for a sub-grid ring.
function sphereContour(m:DisplaySurface,d:SectionDraft){
  const c=m.coefficients,a=c[0];
  if(a!==c[1]||a!==c[2]||c[4]||c[5]||c[7])return;
  const q=d.center,r=d.radius,linear:Vec=[c[6],c[8],c[9]];
  const n=along(linear,q,2*a),normal=unit(n);
  if(!normal)return closedContour(m);
  const offset=-(a*(dot(q,q)+r*r)+dot(linear,q)+c[3])/Math.hypot(...n);
  const distance=Math.abs(offset);
  if(!(distance<r))return closedContour(m);
  const radius=Math.sqrt((r-distance)*(r+distance));
  const origin=along(q,normal,offset);
  const u=unit(cross(normal,Math.abs(normal[2])<.9?[0,0,1]:[1,0,0]))!,v=cross(normal,u);
  return closedContour(m,w=>along(origin,u,radius*Math.cos(w),v,radius*Math.sin(w)));
}
function analyticContour(m:DisplaySurface,d:SectionDraft){
  const frame=d.shape==='plane'?sectionFrame(d):undefined;
  const closed=frame?ellipseContour(m,frame):sphereContour(m,d);
  if(closed)return closed;
  const n=96,count=(n+1)**2,v=new Float64Array(3*count),values=new Float64Array(count),indices=new Uint32Array(6*n*n);
  const c=m.coefficients,r=Math.min(10,m.bounds);
  for(let i=0;i<=n;i++)for(let j=0;j<=n;j++){
    const k=i*(n+1)+j,t=3*k;
    if(frame){
      v.set(along(frame.origin,frame.u,r*(2*i/n-1),frame.v,r*(2*j/n-1)),t);
    }else{
      const u=i/n*2*Math.PI,w=(j/n-.5)*Math.PI;
      v[t]=d.center[0]+d.radius*Math.cos(u)*Math.cos(w);
      v[t+1]=d.center[1]+d.radius*Math.sin(u)*Math.cos(w);
      v[t+2]=d.center[2]+d.radius*Math.sin(w);
    }
    const x=v[t],y=v[t+1],z=v[t+2];
    values[k]=c[0]*x*x+c[1]*y*y+c[2]*z*z+c[3]+c[4]*x*y+c[5]*x*z+c[6]*x+c[7]*y*z+c[8]*y+c[9]*z;
    if(i<n&&j<n)indices.set([k,k+1,k+n+1,k+1,k+n+1,k+n+2],6*(i*n+j));
  }
  return contour(m.id,v,indices,values,m.clip,m.bounds);
}

export function sectionPreview(snapshot:DisplaySnapshot,target:string,d:SectionDraft):DisplaySnapshot{
  const frame=d.shape==='plane'?sectionFrame(d):undefined;
  const region:DisplayRegion=frame?{shape:'plane',normal:times(frame.normal,d.side),offset:d.side*frame.offset}:
    {shape:'sphere',center:d.center,radius:d.radius,outside:d.side<0};
  const maps:DisplayMap[]=[];
  const clip=<T extends DisplayMap|DisplaySurface>(m:T)=>({...m,clip:[...m.clip??[],region]});
  for(const map of snapshot.maps??[]){
    if(map.id!==target||map.kind!=='surface'){maps.push(map);continue;}
    maps.push(clip(map),meshContour(map,d));
  }
  const surfaces=snapshot.surfaces?.map(s=>{
    if(s.id!==target)return s;
    maps.push(analyticContour(s,d));
    return clip(s);
  });
  const faces=snapshot.faces.slice(),spheres=snapshot.spheres?.slice()??[];
  const style={id:target+'#cut-guide',color:'#2196ad',opacity:.17,pickOpacity:0,occlude:false};
  if(!frame)spheres.push({...style,center:d.center,radius:d.radius});
  else{
    const {origin:a,u,v,offset}=frame;
    faces.push({...style,vertices:[a,along(a,u,1),along(a,v,1)],region:'full',bounds:Math.max(4,Math.abs(offset)+1),planeBorder:true});
  }
  return {...snapshot,maps,surfaces,faces,spheres};
}
