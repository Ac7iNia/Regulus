import {circleRows,lieRow,member,polar} from '@projective3d/basic/lie';
import {supportsSphereSpace,type ConstructionDefinition as Definition,type ConstructionResult,
  type DisplaySnapshot,type DisplayVector3 as V,type SphereFamilyData,type SphereSettings} from '@projective3d/contracts';
import {displaySnapshot,inheritedStyleFor,lieElement,lieMembers,type SessionState} from '@projective3d/document';
import {objectColors} from '@projective3d/library';
import {chartUV,contactImages,type ChartImage} from './sphereChartContact.ts';
import {add,dot,roundoff,scale,sphereChartSection,type Row} from './sphereChartSection.ts';

type Valid=Extract<ConstructionResult,{status:'valid'}>;
const noNormals:readonly number[]=[];
function sphereRow(result:Valid){
  try{return lieRow(result.value);}
  catch{
    // The view has no kernel for reading algebraic coefficients. Only an
    // ordinary real ball has an unambiguous positive display lift here.
    const ball=result.sphere;
    if(result.value.kind!=='sphere'||result.value.approximate||!ball||!(ball.radius>=0))return;
    const {center,radius:r}=ball,row=[...center,1,dot(center,center)-r*r,r];
    if(row.every(Number.isFinite))return row;
  }
}

export function sphereChartBase(state:SessionState,base?:string):number[]|undefined{
  const result=base&&state.results.get(base);
  if(!result||result.status!=='valid'||!['sphere','lieSphere'].includes(result.value.kind))return;
  const row=sphereRow(result);
  if(row?.[3]&&row[5])return row;
}

function contactPoint(base:Row,pole:number,center:V,radius:number,noise=0):V|undefined{
  const delta=base[5]-radius;
  const offset=add(center,base,-1),distance=Math.hypot(...offset);
  const error=(roundoff+noise)*Math.max(Math.abs(base[5]),Math.abs(radius),distance,
    Math.hypot(...center),Math.hypot(base[0],base[1],base[2]));
  if(!(Math.abs(delta)>error&&Math.abs(distance-Math.abs(delta))<=error))return;
  const uv=chartUV(scale(offset,Math.sign(delta)/distance),pole);
  if(uv)return [uv[0],uv[1],radius];
}

function finiteImages(f:SphereFamilyData,rho:number,base:Row|undefined,pole:number):ChartImage[]{
  const points:V[]=[];
  for(const row of lieMembers(f)){
    const member=lieElement(row);
    if(member?.kind!=='sphere')continue;
    const {center,radius:r}=member;
    // An ordinary Apollonius solution stores one unoriented carrier.
    for(const radius of f.unions&&r?[r,-r]:[r]){
      if(!base){
        const error=(roundoff+f.residual)*Math.max(1,Math.abs(radius),Math.abs(rho));
        if(Math.abs(rho-radius)<=error){points.push(center);break;}
      }else{
        const p=contactPoint(base,pole,center,radius,f.residual);
        if(p)points.push(p);
      }
    }
  }
  return points.length?[{kind:'points',points}]:[];
}

// Retain at most the last contact chart per immutable evaluation result.
// A local eye switch or an unrelated edit can reuse the same mesh buffers.
const contactCache=new WeakMap<Valid,{base:Row;pole:number;shapes:ChartImage[]}>();
function images(result:Valid,rho:number,base:Row|undefined,pole:number):ChartImage[]{
  const old=base&&contactCache.get(result);
  if(base&&old&&old.pole===pole&&old.base.every((x,i)=>x===base[i]))return old.shapes;
  const v=result.value,f=v.sphereFamily;
  let rows:readonly Row[];
  if(f){
    if(f.type==='all'||f.type==='empty')return [];
    if(f.type==='finite')return finiteImages(f,rho,base,pole);
    rows=polar(f.basis);
  }else if(v.kind==='line'||v.kind==='segment'||v.kind==='circle'){
    // A sphere containing a circle/line is orthogonal to every point lift.
    rows=circleRows(v);
  }else{
    const a=sphereRow(result);
    if(!a)return [];
    if(!base&&a[3]){
      // Use the signed difference directly. Completing the square here
      // would lose small nonzero radii far from the origin.
      const center=scale(a,1/a[3]),radius=Math.abs(a[5]/a[3]-rho);
      return radius?[{kind:'sphere',center,radius}]:[{kind:'points',points:[center]}];
    }
    rows=[a];
  }
  if(base){
    const shapes=contactImages(rows,base,pole);
    // The contact condition yields the vertical pencil. Its actual member
    // also needs a point with the source ID for chart selection and dragging.
    if(!f&&rows.length===1&&rows[0][3]){
      const a=rows[0],p=contactPoint(base,pole,scale(a,1/a[3]),a[5]/a[3]);
      if(p)shapes.push({kind:'points',points:[p]});
    }
    contactCache.set(result,{base,pole,shapes});
    return shapes;
  }
  const slice=sphereChartSection(rows,rho);
  return slice?[slice]:[];
}

function visible(d:Definition,name:string):Definition{
  return {...d,name,appearance:{...d.appearance,visible:true}};
}

// Only the point chart uses representative members of a pencil or series.
// Keep them local to that chart, outside worker results and the drawing.
const samples=new WeakMap<SphereFamilyData,readonly Row[]>();
function familySamples(f:SphereFamilyData):readonly Row[]{
  if(f.type!=='pencil'&&f.type!=='series')return [];
  const cached=f.sampleRows??samples.get(f);
  if(cached)return cached;
  const split=f.signature[0]===1&&f.signature[1]===1;
  const half=f.type==='pencil'||split;
  const rows:Row[]=[];
  for(let i=0;i<12;i++){
    const angle=Math.PI*(2*i+1)/(half?24:12);
    try{rows.push(member(f,split?[angle,i%2+1]:[angle]));}
    catch{continue;} // One ill-conditioned representative cannot invalidate a family.
  }
  samples.set(f,rows);
  return rows;
}

/** A disposable sphere-space snapshot. The local visibility mask is
 * independent of the ordinary view, and no chart coordinates are editable
 * as world points. All picks still identify the original definition. */
export function sphereSnapshot(state:SessionState,settings:SphereSettings,names:ReadonlyMap<string,string>):DisplaySnapshot{
  const {mode='point',radius=0,pole=0}=settings;
  const hidden=new Set(settings.hidden);
  const base=mode==='contact'?sphereChartBase(state,settings.base):undefined;
  const revision=state.snapshot.revision;
  const enabled=mode==='contact'?!!base:mode==='point'||Number.isFinite(radius);
  const defs=enabled?state.definitions.filter(d=>!d.internal&&!hidden.has(d.id)&&supportsSphereSpace(d.kind,d.tool.name)):[];
  const name=(d:Definition)=>names.get(d.id)??d.name;
  // Point spheres recover the ordinary carriers. Only this chart adds
  // representative strokes to the actual loci and discrete solutions.
  const ordinary=mode==='point'?defs.filter(d=>{
    if(d.kind!=='sphereFamily')return true;
    const r=state.results.get(d.id);
    return r?.status==='valid'&&['pencil','series','finite'].includes(r.value.sphereFamily?.type??'');
  }).map(d=>visible(d,name(d))):[];
  const scene=displaySnapshot(revision,ordinary,state.results,state.defaultStyles,state.frameId,familySamples);
  const points:DisplaySnapshot['points'][number][]=scene.points.map(p=>({...p,draggable:false}));
  const segments=[...scene.segments],faces=[...scene.faces],maps=[...scene.maps??[]],labels=[...scene.labels??[]];
  const spheres=[...scene.spheres??[]],circles=[...scene.circles??[]];
  const byId=new Map(state.definitions.map(d=>[d.id,d])),labeled=new Set(labels.map(l=>l.id));
  const carriers=new Set([...circles,...segments.filter(s=>s.extent==='line')].map(item=>item.id));
  for(const d of defs){
    const {id}=d,result=state.results.get(id);
    if(result?.status!=='valid'||mode==='contact'&&id===settings.base||d.kind==='surface')continue;
    if(mode==='point'&&(!result.value.sphereFamily||result.value.sphereFamily.type==='finite'||carriers.has(id)))continue;
    let shapes:ChartImage[];
    try{shapes=images(result,mode==='radius'?radius:0,base,pole);}
    catch{continue;} // A nonreal or unresolvable carrier has no chart image.
    const a={...inheritedStyleFor(state.defaultStyles,d,byId),...d.appearance};
    const color=a.color??objectColors[d.kind],label=name(d);
    const stroke={id,color,size:a.size,lineStyle:a.lineStyle};
    const surface={id,color,opacity:a.opacity??.7,shading:a.shading,wireframe:a.wireframe,material:a.material,
      wireStyle:a.wireStyle,wireDensity:a.wireDensity,occlude:a.occlude};
    let anchor:V|undefined;
    for(const item of shapes){
      if(item.kind==='points'){
        item.points.forEach((position,i)=>{
          const key=item.points.length===1?id:id+'#'+i;
          points.push({id:key,...key!==id&&{ownerId:id},position,label,color,draggable:false,size:a.size,
            labelVisible:i===0&&!labeled.has(id)&&(a.labelVisible??true),labelOffset:a.labelOffset,labelFontSize:a.labelFontSize});
        });
      }else if(item.kind==='line'){
        segments.push({...stroke,endpoints:item.endpoints,extent:'line'});
        anchor??=item.endpoints[0];
      }else if(item.kind==='plane'){
        faces.push({...surface,vertices:item.vertices,region:'full',planeBorder:a.planeBorder,planeGrid:a.planeGrid,planeFade:a.planeFade});
        anchor??=item.vertices[0];
      }else if(item.kind==='sphere'){
        spheres.push({...surface,center:item.center,radius:item.radius});
        anchor??=add(item.center,[0,0,1],item.radius);
      }else if(item.kind==='circle'){
        circles.push({...stroke,center:item.center,normal:item.normal,radius:item.radius});
        anchor??=item.center;
      }else{
        maps.push({...item,...(item.kind==='curve'?stroke:surface),normals:noNormals});
        const i=3*item.indices[Math.floor(item.indices.length/2)];
        anchor??=[item.vertices[i],item.vertices[i+1],item.vertices[i+2]];
      }
    }
    if(anchor&&a.labelVisible&&!labeled.has(id)&&!shapes.some(s=>s.kind==='points'))
      labels.push({id,color,text:label,position:anchor,offset:a.labelOffset,labelFontSize:a.labelFontSize});
  }
  return {revision,points,segments,faces,spheres,circles,maps,labels,surfaces:scene.surfaces};
}
