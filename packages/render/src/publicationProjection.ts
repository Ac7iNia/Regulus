import type {LightOptions} from './publicationLighting';
import {Frustum,Matrix4,PerspectiveCamera,Vector3,type OrthographicCamera} from 'three/webgpu';
import {clipSegments,insideClips,strokeDashArray,type DisplaySegment,type DisplaySnapshot,
  type DisplayVector3 as Vec,type ViewOptions,type DisplayMap} from '@projective3d/contracts';
import {pointRadius,strokeRadius,unitsPerPixel} from './screen-size.ts';
import {hollowRadius,pointFacets} from './pointGlyph.ts';
import {clipPolygon} from './planePatch.ts';
import {publicationLayers,type LayerIssue} from './publicationSurfaces.ts';
import {strokeOrder} from './publicationStrokeOrder.ts';
import type {VectorInk} from './publicationLines.ts';
import {curveTangent,diskSteps,publicationCircle} from './publicationDetail.ts';
import {gridAxes,gridVisibility} from './referenceGrid.ts';
import {crossingGaps,type Clearance,type Strand} from './strokeGaps.ts';
import type {Crop} from './publication';

type Camera=PerspectiveCamera|OrthographicCamera;
type XY=[number,number];
type Edge=Omit<DisplaySegment,'id'|'endpoints'>&{id?:string};
const visibilityBudget=65536;

// The depth stack can change twice between neighbouring probes. Partition
// the stroke at quadric silhouettes and at crossings of the actual surface.
// These events only guide sampling. The ordinary ray test still decides
// which clipped layers are present and whether a stroke is on its carrier.
function quadricCuts(snapshot:DisplaySnapshot,camera:Camera,
  p:Vector3,q:Vector3,dp:number,dq:number){
  const cuts:number[]=[],eye=camera instanceof PerspectiveCamera;
  const d=q.clone().sub(p),v=eye?p.clone().sub(camera.position):new Vector3().setFromMatrixColumn(camera.matrixWorld,2);
  const delta=eye?d:new Vector3();
  function add(t:number){
    if(!(t>0&&t<1))return;
    if(cuts.length>=visibilityBudget-1)throw Error('线段可见性事件超出出版预算');
    cuts.push(eye?t*dq/((1-t)*dp+t*dq):t);
  }
  function roots(a:number,b:number,c:number){
    // a t² + 2 b t + c. Use the root product near an endpoint.
    if(!a){if(b)add(-c/(2*b));return;}
    const disc=b*b-a*c;
    if(!(disc>=0))return;
    const r=-b-(b<0?-1:1)*Math.sqrt(disc);
    add(r/a);
    if(disc>0)add(c/r);
  }
  for(const sphere of snapshot.spheres??[]){
    const center=new Vector3(...sphere.center),R=sphere.radius**2;
    const offset=p.clone().sub(center);
    roots(d.lengthSq(),offset.dot(d),offset.lengthSq()-R);
    // Squared distance from the centre to the eye ray equals R.
    const h=eye?center.sub(camera.position):offset;
    const x=h.clone().cross(v),y=eye?h.cross(d):d.clone().cross(v);
    roots(y.lengthSq()-R*delta.lengthSq(),x.dot(y)-R*v.dot(delta),x.lengthSq()-R*v.lengthSq());
  }
  for(const surface of snapshot.surfaces??[]){
    const f=surface.coefficients;
    function polar(a:Vector3,w:number,b:Vector3,t:number){
      return f[0]*a.x*b.x+f[1]*a.y*b.y+f[2]*a.z*b.z+f[3]*w*t+
        .5*(f[4]*(a.x*b.y+a.y*b.x)+f[5]*(a.x*b.z+a.z*b.x)+f[6]*(a.x*t+w*b.x)+
          f[7]*(a.y*b.z+a.z*b.y)+f[8]*(a.y*t+w*b.y)+f[9]*(a.z*t+w*b.z));
    }
    const a=polar(d,0,d,0),b=polar(p,1,d,0),c=polar(p,1,p,1);
    roots(a,b,c);
    // On X=P+tD the silhouette is B(E,X)^2-Q(E)Q(X)=0, with
    // E the finite camera centre or its orthographic direction.
    const e=eye?camera.position:v,w=eye?1:0;
    const u=polar(e,w,d,0),h=polar(e,w,p,1),s=polar(e,w,e,w);
    roots(u*u-s*a,u*h-s*b,h*h-s*c);
  }
  return cuts.sort((a,b)=>a-b);
}

// Clip the original pen, not a background-coloured patch. Work in its
// (distance, signed offset) frame so the two lips follow the front ink.
// Rounded joins, dash phase, transparency and surface clips remain native.
function clippedStrand(start:number,end:number,radius:number,cuts:Clearance[],
  project:(s:number,h:number)=>XY,emit:(a:number,b:number,clips:XY[][])=>void){
  let active=[[new Vector3(start-radius,-radius),new Vector3(end+radius,-radius),
    new Vector3(end+radius,radius),new Vector3(start-radius,radius)]];
  const done:Vector3[][]=[];
  for(const [lo,hi,slope] of cuts){
    const next:Vector3[][]=[];
    for(const poly of active){
      // Sorted lower extents let us finish separated pieces immediately.
      if(poly.every(p=>p.x<lo-radius*Math.abs(slope))){done.push(poly);continue;}
      const a=clipPolygon(poly,p=>lo-p.x+slope*p.y);
      const b=clipPolygon(poly,p=>p.x-slope*p.y-hi);
      if(a.length>=3)next.push(a);
      if(b.length>=3)next.push(b);
    }
    active=next;
  }
  for(const group of [done,active])for(const poly of group){
    let left=Infinity,right=-Infinity;
    const loop=poly.map(p=>{
      left=Math.min(left,p.x);right=Math.max(right,p.x);
      return project(p.x,p.y);
    });
    // An end cap alone can remain when the centre is just inside the cut.
    // Keep enough original shaft to paint that cap, masked by this piece.
    const sliver=Math.min(radius,end-start);
    emit(Math.max(start,Math.min(end-sliver,left)),Math.min(end,Math.max(start+sliver,right)),[loop]);
  }
}

// Publication uses document colors, never selection tints or material highlights.
// Curves retain the display map's disjoint pairs. All clipping is display-only.
export function illustration(snapshot:DisplaySnapshot,camera:Camera,width:number,height:number,view:ViewOptions,
  axes:readonly DisplaySegment[],spacing:number,target:Vector3,crop:Crop={left:0,top:0,width,height},scale=1){
  // Legacy viewport callers expect centre-transmission markers on top.
  return project(snapshot,camera,width,height,view,axes,spacing,target,crop,scale,false);
}

export function publicationIllustration(snapshot:DisplaySnapshot,camera:Camera,width:number,height:number,view:ViewOptions,
  axes:readonly DisplaySegment[],spacing:number,target:Vector3,crop:Crop={left:0,top:0,width,height},scale=1,
  diagnose?:(issue:LayerIssue)=>void,pointScale=1,lighting=false,light?:LightOptions,beforeSurfaces?:(()=>void)){
  return project(snapshot,camera,width,height,view,axes,spacing,target,crop,scale,true,diagnose,pointScale,lighting,light,beforeSurfaces);
}

function project(snapshot:DisplaySnapshot,camera:Camera,width:number,height:number,view:ViewOptions,
  axes:readonly DisplaySegment[],spacing:number,target:Vector3,crop:Crop,scale:number,
  layered:boolean,diagnose?:(issue:LayerIssue)=>void,pointScale=1,lighting=false,light?:LightOptions,beforeSurfaces?:(()=>void)){
  camera.updateMatrixWorld();
  const cameraMatrix=new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  // All projected pens have round joins and caps. Widen only the four
  // side planes by the physical pen radius. The page's original frame
  // clips the painted shape, including dashes and joins, in every backend.
  const frusta=new Map<number,Frustum>();
  function windowFor(radius:number){
    let window=frusta.get(radius);
    if(!window){
      const w=crop.width+2*radius,h=crop.height+2*radius;
      const matrix=new Matrix4().set(
        width/w,0,0,(width-2*crop.left-crop.width)/w,
        0,height/h,0,(2*crop.top+crop.height-height)/h,
        0,0,1,0,0,0,0,1);
      window=new Frustum().setFromProjectionMatrix(matrix.multiply(cameraMatrix),camera.coordinateSystem);
      frusta.set(radius,window);
    }
    return window;
  }
  const limit=view.region==='unlimited'?Infinity:view.regionSize??10;
  const xy=(p:Vector3):XY=>{
    const q=p.clone().applyMatrix4(cameraMatrix);
    return [(q.x+1)*width/2-crop.left,(1-q.y)*height/2-crop.top];
  };
  function cut(p:Vector3,q:Vector3,extent:DisplaySegment['extent'],padding:number){
    const delta=q.clone().sub(p);
    let lo=extent==='line'?-Infinity:0,hi=extent==='line'||extent==='ray'?Infinity:1;
    for(const plane of windowFor(padding).planes){
      const a=plane.distanceToPoint(p),d=plane.normal.dot(delta);
      if(d>0)lo=Math.max(lo,-a/d);
      else if(d<0)hi=Math.min(hi,-a/d);
      else if(a<0)return;
      if(lo>=hi)return;
    }
    if(!Number.isFinite(lo+hi))return;
    return [lo===0?p:p.clone().addScaledVector(delta,lo),hi===1?q:p.clone().addScaledVector(delta,hi)];
  }
  const bands=publicationLayers(snapshot,camera,width,height,crop,limit,scale,diagnose,lighting,light,pointScale);
  const visibility=bands.visible,solid=view.faces&&visibility.active;
  const eye=camera instanceof PerspectiveCamera;
  const ordering=layered?strokeOrder(eye,pointScale):undefined;
  const strands:Strand[]=[],draws:((cuts?:Clearance[])=>void)[]=[];
  const parameter=(p:number,q:number,t:number)=>eye?t*p/((1-t)*q+t*p):t;
  // Construct the head before cropping the centreline. Its tip can lie
  // outside the page even when a portion of the triangle remains visible.
  function arrowhead(s:Edge,a:Vec,b:Vec,reference:boolean){
    if(!reference&&(b.some(x=>Math.abs(x)>Math.min(limit,s.bounds??Infinity))||!insideClips(b,s.clip)))return;
    const p=new Vector3(...a),q=new Vector3(...b);
    const da=-p.clone().applyMatrix4(camera.matrixWorldInverse).z,dq=-q.clone().applyMatrix4(camera.matrixWorldInverse).z;
    if(dq<camera.near||dq>camera.far)return;
    const dp=Math.max(camera.near,Math.min(camera.far,da));
    if(dp!==da)p.lerp(q,(dp-da)/(dq-da));
    const [x,y]=xy(p),[u,v]=xy(q),length=Math.hypot(u-x,v-y);
    if(!(length>1e-6))return;
    const k=Math.min(.8,15*pointScale*Math.sqrt(s.size??1)/length),dx=(u-x)*k,dy=(v-y)*k;
    let poly=[new Vector3(u,v),new Vector3(u-dx+.42*dy,v-dy-.42*dx),new Vector3(u-dx-.42*dy,v-dy+.42*dx)];
    for(const axis of [0,1]){
      const bound=axis?crop.height:crop.width;
      poly=clipPolygon(poly,p=>p.getComponent(axis));
      poly=clipPolygon(poly,p=>bound-p.getComponent(axis));
    }
    if(poly.length<3)return;
    const arrow:VectorInk={color:s.color??'#4b638e',originId:s.ownerId??s.id,opacity:1,paths:[poly.map(p=>[p.x,p.y])]};
    if(!reference)ordering?.arrow(arrow,[x,y],[u,v],dp,dq);
    if(solid)bands.fragment(arrow,(px,py)=>{
      const t=Math.min(1,Math.max(1-k,((px-x)*(u-x)+(py-y)*(v-y))/length**2));
      return dp+(dq-dp)*parameter(dp,dq,t);
    },s.carriers,unitsPerPixel(camera,height,dq));
    else bands.band(Infinity).push(arrow);
  }
  const fringes:(()=>void)[]=[];
  function edge(s:Edge,a:Vec,b:Vec,reference=false,grid=0,travel=0,
    tangent?:[XY|null,XY|null],restart=false){
    if(s.arrow)arrowhead(s,a,b,reference);
    const startPoint=new Vector3(...a),endPoint=new Vector3(...b);
    // The legacy chart API exports a centreline envelope for geometry
    // analysis. Only publicationIllustration returns painted chart extents.
    const padding=!layered&&'kind' in s?0:strokeRadius*(s.size??1)*pointScale;
    let clipped=cut(startPoint,endPoint,s.extent,padding);
    if(!clipped)return;
    if(!layered&&padding){
      clipped=cut(startPoint,endPoint,s.extent,0)??clipped;
    }else if(tangent&&!view.hiddenLines&&!strokeDashArray(s.lineStyle,s.size)){
      // Protect analytic fit endpoints exactly at the frame. Continue the
      // opaque stroke outside as separate straight chords, excluded from
      // the fit. Keep transparent and dashed paths uninterrupted.
      const interior=cut(startPoint,endPoint,s.extent,0);
      const fringe=(p:Vector3,q:Vector3)=>{
        if(!p.equals(q))fringes.push(()=>edge(s,p.toArray(),q.toArray(),false,0,0,undefined,true));
      };
      if(!interior){fringe(clipped[0],clipped[1]);return;}
      fringe(clipped[0],interior[0]);fringe(interior[1],clipped[1]);
      clipped=interior;
    }
    const radius=Math.min(limit,s.bounds??Infinity);
    if(reference)return strokeSpan(s,a,b,clipped[0],clipped[1],reference,grid,travel,tangent,restart);
    for(const [p,q] of clipSegments(clipped[0].toArray(),clipped[1].toArray(),
      Number.isFinite(radius)?[...s.clip??[],{shape:'box',center:[0,0,0],radius}]:s.clip))
      strokeSpan(s,a,b,new Vector3(...p),new Vector3(...q),reference,grid,travel,tangent,restart);
  }
  function strokeSpan(s:Edge,a:Vec,b:Vec,p:Vector3,q:Vector3,reference:boolean,grid:number,
    travel:number,tangent:[XY|null,XY|null]|undefined,restart:boolean){
    const [x,y]=xy(p),[u,v]=xy(q),length=Math.hypot(u-x,v-y);
    const wholeStart=!tangent||p.equals(new Vector3(...a)),wholeEnd=!tangent||q.equals(new Vector3(...b));
    if(length<1e-6)return;
    const color=s.color??'#4b638e',stroke=2*strokeRadius*(s.size??1),dash=strokeDashArray(s.lineStyle,s.size);
    const originId=s.ownerId??s.id;
    // Anchor finite paths to the original projected endpoint, before
    // page, object and visibility cuts. A pole starts a fresh span.
    const source=new Vector3(...a);
    const hasStart=!eye||source.clone().applyMatrix4(camera.matrixWorldInverse).z<0;
    const [sx,sy]=hasStart?xy(source):[x,y];
    const phase=travel+((x-sx)*(u-x)+(y-sy)*(v-y))/length;
    const requested=solid?Math.ceil(length*scale/(grid?6:.25)):grid?Math.max(1,Math.ceil(length/80)):1;
    const dp=-p.clone().applyMatrix4(camera.matrixWorldInverse).z,dq=-q.clone().applyMatrix4(camera.matrixWorldInverse).z;
    const param=(t:number)=>parameter(dp,dq,t);
    const point=new Vector3();
    function layer(t:number){
      if(!solid)return Infinity;
      const k=param(t),unit=unitsPerPixel(camera,height,dp+(dq-dp)*k);
      return bands.stroke(point.copy(p).lerp(q,k),s.carriers,unit,!reference&&view.hiddenLines);
    }
    function emit(start:number,end:number,key:number,clips?:XY[][]){
      const hidden=key===-Infinity;
      if(hidden&&(reference||!view.hiddenLines))return;
      let alpha=hidden?.72:1;
      if(grid){
        const pos=point.copy(p).lerp(q,param((start+end)/2)),dir=pos.clone().sub(camera.position);
        pos.setComponent(grid-1,pos.getComponent(grid-1)+spacing);
        const [mx,my]=xy(pos);
        const gap=Math.abs((mx-x)*(v-y)-(my-y)*(u-x))/length;
        alpha=Math.round(8*gridVisibility(gap,eye?dir.normalize().z:angle,eye))/8;
        if(!alpha)return;
      }
      const pattern=hidden?'6 5':dash,ink=bands.band(hidden?Infinity:key);
      const prev=ink.at(-1),last=prev?.paths.at(-1),tail=last?.at(-1);
      const at=(t:number):XY=>t===1?[u,v]:[x+(u-x)*t,y+(v-y)*t];
      const a=at(start),b=at(end);
      const ta=start===0&&wholeStart?tangent?.[0]??null:null,tb=end===1&&wholeEnd?tangent?.[1]??null:null;
      const period=pattern?.split(' ').reduce((sum,d)=>sum+Number(d),0);
      const offset=period?((phase+start*length)/pointScale%period+period)%period:undefined;
      if(!clips&&!prev?.clips&&(!restart||start>0)&&last&&tail&&prev?.stroke===stroke&&prev.originId===originId&&prev.color===color&&prev.opacity===alpha&&prev.dash===pattern&&
        Math.hypot(a[0]-tail[0],a[1]-tail[1])<1e-6){
        if(prev.tangents){
          if(start>0)prev.tangents[prev.tangents.length-1]=tb;
          else prev.tangents.push(tb);
        }
        if(start>0)last[last.length-1]=b;
        else last.push(b);
      }else ink.push({color,originId,stroke,opacity:alpha,dash:pattern,dashOffset:offset,paths:[[a,b]],...clips&&{clips},
        ...tangent&&{tangents:[ta,tb]}});
      if(!reference&&!hidden)ordering?.stroke(ink.at(-1)!,dp+(dq-dp)*param(start),dp+(dq-dp)*param(end),start>0);
    }
    function draw(cuts?:Clearance[]){
      function span(start:number,end:number,key:number){
        if(!cuts){emit(start,end,key);return;}
        const dx=(u-x)/length,dy=(v-y)/length;
        clippedStrand(start*length,end*length,stroke*pointScale*.5,cuts,
          (s,h)=>[x+s*dx-h*dy,y+s*dy+h*dx],
          (a,b,clips)=>emit(a/length,b/length,key,clips));
      }
      const events=solid&&!reference&&(snapshot.spheres?.length||snapshot.surfaces?.length)?
        quadricCuts(snapshot,camera,p,q,dp,dq):[];
      const parts=Math.min(visibilityBudget-events.length,requested);
      if(parts<requested)diagnose?.({objectId:originId??'grid',bounds:[Math.min(x,u),Math.min(y,v),Math.max(x,u),Math.max(y,v)],
        reason:'线段可见性细分达到预算上限'});
      let start=0,key=Infinity,previous=-1,left=0,index=0;
      for(let i=1;i<=parts;){
        const right=index<events.length&&events[index]<i/parts?events[index++]:(i++)/parts;
        if(right<=left)continue;
        const sample=(left+right)/2,next=layer(sample);
        left=right;
        let lo=previous,hi=sample;
        previous=sample;
        if(lo<0){key=next;continue;}
        if(next===key&&(!grid||(sample-start)*length<80))continue;
        if(next!==key)for(let j=0;j<9;j++){
          const mid=(lo+hi)/2;
          if(layer(mid)===key)lo=mid;
          else hi=mid;
        }
        const boundary=(lo+hi)/2;
        span(start,boundary,key);
        start=boundary;key=next;
      }
      span(start,1,key);
    }
    if(!view.lineGaps||reference){draw();return;}
    strands.push({x,y,u,v,z:dp,w:dq,radius:stroke/2,phase,style:s.lineStyle,path:'kind' in s?s:undefined});
    draws.push(draw);
  }
  const angle=eye?Math.sign(camera.position.z):camera.matrixWorld.elements[10];
  const flat=gridAxes(view.plane,view.axes,angle);
  if(view.plane&&Math.abs(angle)>1e-5&&spacing>0){
    const range=Math.min(320,Math.ceil(3*Math.max(width,height)/24));
    for(const i of [0,1]){
      const center=Math.round(target.getComponent(i)/spacing);
      for(let n=-range;n<=range;n++){
        const k=center+n,w=k*spacing;
        if(!k&&flat)continue;
        edge({extent:'line',color:k%5?'#e3e7ed':'#c7ced8',size:k%5?.22:.33},
          i?[0,w,0]:[w,0,0],i?[spacing,w,0]:[w,spacing,0],true,i+1);
      }
    }
  }
  if(view.axes)for(const s of axes)edge(flat&&s.id!=='z'?{...s,extent:'line'}:s,...s.endpoints,true);
  if(view.faces){
    // One plane and many planes share the same analytic domains, grid
    // coordinates and visibility logic in line-art and lit modes.
    if(beforeSurfaces)beforeSurfaces();
    else bands.draw(false,pointScale);
  }
  const circles=new Map(snapshot.circles?.map(c=>[c.id,c]));
  const curves=(snapshot.maps??[]).filter(m=>m.kind==='curve'&&!circles.has(m.id));
  const emitted=new Set(curves.map(m=>m.id));
  for(const s of snapshot.segments)if(!s.overlay||!emitted.has(s.id+'#line'))edge(s,...s.endpoints);
  for(const circle of snapshot.circles??[])curves.push(publicationCircle(circle,camera,width,height,layered?2*scale:scale,limit,
    strokeRadius*(circle.size??1)*pointScale));
  const vertex=(m:DisplayMap,i:number):Vec=>[m.vertices[3*i],m.vertices[3*i+1],m.vertices[3*i+2]];
  for(const m of curves){
    const circle=circles.get(m.id),chart=m.curveParameters;
    const tangent=(index:number)=>curveTangent(m,index,circle,cameraMatrix,width,height);
    let travel=0,previous:Vec|undefined;
    for(let i=0;i<m.indices.length-1;i+=2){
      const a=vertex(m,m.indices[i]),b=vertex(m,m.indices[i+1]);
      const restart=!previous||previous.some((v,k)=>v!==a[k])||!!chart&&chart.t[m.indices[i-1]]!==chart.t[m.indices[i]];
      if(restart)travel=0;
      edge(m,a,b,false,0,travel,layered&&(circle||chart)?[tangent(m.indices[i]),tangent(m.indices[i+1])]:undefined,layered&&restart);
      const p=new Vector3(...a),q=new Vector3(...b);
      if(eye&&(p.clone().applyMatrix4(camera.matrixWorldInverse).z>=0||q.clone().applyMatrix4(camera.matrixWorldInverse).z>=0))travel=0;
      else{
        const [x,y]=xy(p),[u,v]=xy(q);
        travel+=Math.hypot(u-x,v-y);
      }
      previous=b;
    }
    for(const draw of fringes)draw();
    fringes.length=0;
  }
  if(draws.length){
    const gaps=crossingGaps(strands,eye,pointScale);
    draws.forEach((draw,i)=>draw(gaps.get(i)));
  }
  const legacyMarkers:VectorInk[]=[];
  const markers=snapshot.points.map(s=>{
    const p=new Vector3(...s.position);
    return {s,p,depth:-p.clone().applyMatrix4(camera.matrixWorldInverse).z};
  });
  markers.sort((a,b)=>b.depth-a.depth);
  for(const {s,p,depth} of markers){
    if(depth<camera.near||depth>camera.far||s.position.some(c=>Math.abs(c)>limit))continue;
    const unit=unitsPerPixel(camera,height,depth);
    const opacity=!layered&&solid?visibility.opacity(camera,p,limit,s.surfaceId,unit):1;
    if(!opacity)continue;
    const [x,y]=xy(p),r=pointRadius*(s.size??1)*pointScale;
    if(x+r<0||x-r>crop.width||y+r<0||y-r>crop.height)continue;
    const paint=(color:string,paths:XY[][])=>{
      const marker:VectorInk={color,originId:s.ownerId??s.id,opacity,paths};
      ordering?.marker(marker,depth,[x,y]);
      if(!layered)legacyMarkers.push(marker);
      else if(solid)bands.fragment(marker,()=>depth,s.surfaceId?[s.surfaceId]:undefined,unit*(r+1));
      else bands.band(Infinity).push(marker);
    };
    if(s.pointShape==='octahedron'){
      const axis=(i:number)=>new Vector3().setFromMatrixColumn(camera.matrixWorld,i).toArray();
      for(const f of pointFacets(x,y,r,s.color,axis(0),axis(1),axis(2)))paint(f.color,[f.path]);
    }else{
      const count=diskSteps(r,scale);
      const circle=(radius:number)=>Array.from({length:count},(_,i):XY=>
        [x+radius*Math.cos(i*2*Math.PI/count),y+radius*Math.sin(i*2*Math.PI/count)]);
      const paths=[circle(r)];
      if(s.pointShape==='hollow')paths.push(circle(r*hollowRadius).reverse());
      paint(s.color,paths);
    }
  }
  const ink=bands.finish();
  return ordering?ordering.order(ink):ink.concat(legacyMarkers);
}
