import {Box3,Frustum,Matrix3,Matrix4,Sphere,Vector3,type OrthographicCamera,type PerspectiveCamera} from 'three/webgpu';
import {clipSegment,type DisplayRegion,type DisplaySegment,type DisplaySnapshot,type DisplaySurface,type DisplayVector3} from '@projective3d/contracts';
import {clipPolygon,facePolygon} from './planePatch.ts';

export interface ObstacleRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export const ARROW_HALF_SIZE = 14;
export const ARROW_OBSTACLE_GAP = 8;

type Camera=OrthographicCamera|PerspectiveCamera;
type Scene=Omit<DisplaySnapshot,'revision'>;
type Piece={id:string;ownerId?:string};
type Limit={bounds?:number;clip?:readonly DisplayRegion[]};
type Carrier={start:Vector3;direction:Vector3;lo:number;hi:number};

// A line may cross the image even when both of its defining points are
// outside. Intersect its entire parameter interval with all six view planes.
function visibleLine(frustum:Frustum,{start,direction,lo,hi}:Carrier){
  for(const plane of frustum.planes){
    const a=plane.distanceToPoint(start),b=plane.normal.dot(direction);
    if(!b){if(a<0)return false;continue;}
    if(b>0)lo=Math.max(lo,-a/b);
    else hi=Math.min(hi,-a/b);
    if(lo>hi)return false;
  }
  return true;
}

function carrier(edge:DisplaySegment,bound:number):Carrier|undefined{
  const start=new Vector3(...edge.endpoints[0]),direction=new Vector3(...edge.endpoints[1]).sub(start);
  const length=direction.length();
  if(!length)return;
  direction.normalize();
  const lo=edge.extent==='line'?-Infinity:0;
  const hi=edge.extent==='line'||edge.extent==='ray'?Infinity:length;
  const clip=regions(edge,bound);
  if(!clip.length)return {start,direction,lo,hi};
  // The first region bounds the interval. Clip it against *all* regions.
  const local=clip.find(c=>c.shape!=='plane'&&!c.outside);
  if(!local||local.shape==='plane')return {start,direction,lo,hi};
  const mid=new Vector3(...local.center).sub(start).dot(direction),r=local.radius*2;
  const a=Math.max(lo,mid-r),b=Math.min(hi,mid+r);
  if(!(a<b))return;
  const cut=clipSegment(start.clone().addScaledVector(direction,a).toArray(),start.clone().addScaledVector(direction,b).toArray(),clip);
  if(cut)return {start:new Vector3(...cut[0]),direction,lo:0,hi:new Vector3(...cut[1]).distanceTo(new Vector3(...cut[0]))};
}

function regions(piece:Limit,global:number):readonly DisplayRegion[]{
  const radius=Math.min(global,piece.bounds??Infinity);
  if(!Number.isFinite(radius))return piece.clip??[];
  return [...piece.clip??[],{shape:'box',center:[0,0,0],radius}];
}

// A definite real quadric can be bounded without sampling the surface.
// For other types rely only on the actual display region.
function quadricBox({coefficients:c}:DisplaySurface){
  const q=new Matrix3().set(c[0],c[4]/2,c[5]/2,c[4]/2,c[1],c[7]/2,c[5]/2,c[7]/2,c[2]);
  if(c[0]*c[1]<=c[4]**2/4||c[0]*q.determinant()<=0)return;
  const b=new Vector3(c[6]/2,c[8]/2,c[9]/2);
  const p=b.clone().negate().applyMatrix3(q.invert()),r=-c[3]-b.dot(p);
  const size=[0,4,8].map(i=>2*Math.sqrt(r*q.elements[i]));
  if(size.every(Number.isFinite))return new Box3().setFromCenterAndSize(p,new Vector3(...size));
}

// Prepare once per selection or display revision. Inspect only referenced
// vertices: several branches may share a much larger position buffer.
export function selectionBounds(snapshot:Scene,id:string,faces:boolean,bound=Infinity){
  const owns=(p:Piece)=>p.id===id||p.ownerId===id;
  const dots=snapshot.points.filter(owns),boxes:Box3[]=[],balls:Sphere[]=[],lines:Carrier[]=[],polys:Vector3[][]=[];
  let padding=2;
  function addBox(piece:Limit,box=new Box3().makeEmpty()){
    const regionsToClip=regions(piece,bound).filter(c=>c.shape!=='plane').filter(c=>!c.outside);
    if(box.isEmpty()&&!regionsToClip.length)return;
    if(box.isEmpty()){box.min.setScalar(-Infinity);box.max.setScalar(Infinity);}
    for(const {center,radius} of regionsToClip)
      box.intersect(new Box3().setFromCenterAndSize(new Vector3(...center),new Vector3().setScalar(2*radius)));
    if(!box.isEmpty())boxes.push(box);
  }
  for(const p of dots)padding=Math.max(padding,(p.size??1)*6+2);
  for(const s of snapshot.segments)if(owns(s)&&!s.guide){
    const part=carrier(s,bound);
    if(part)lines.push(part);
    padding=Math.max(padding,(s.size??1)*2);
  }
  for(const f of snapshot.faces)if(faces&&owns(f)&&f.opacity!==0){
    const poly=facePolygon(f,bound);
    if(poly.length>=3)polys.push(poly);
  }
  for(const s of snapshot.surfaces??[])if(faces&&owns(s)&&s.opacity!==0)addBox(s,quadricBox(s));
  function addBall(s:Limit&{center:DisplayVector3;radius:number}){
    const ball=new Sphere(new Vector3(...s.center),s.radius);
    if(regions(s,bound).length)addBox(s,ball.getBoundingBox(new Box3()));
    else balls.push(ball);
  }
  for(const s of snapshot.spheres??[])if(faces&&owns(s)&&s.opacity!==0)addBall(s);
  for(const c of snapshot.circles??[])if(owns(c)&&!snapshot.maps?.some(m=>m.id===c.id))addBall(c);
  for(const m of snapshot.maps??[])if(owns(m)&&(m.kind==='curve'||faces&&m.opacity!==0)){
    const box=new Box3(),p=new Vector3();
    for(let i=0;i<(m.indices.length||m.vertices.length/3);i++)box.expandByPoint(p.fromArray(m.vertices,(m.indices[i]??i)*3));
    if(!box.isEmpty())addBox(m,box);
    padding=Math.max(padding,(m.size??1)*2);
  }
  if(!dots.length&&!lines.length&&!boxes.length&&!balls.length&&!polys.length)return;
  return {dots,lines,boxes,balls,polys,padding};
}

interface ExpandedRect{
  readonly left:number;
  readonly top:number;
  readonly right:number;
  readonly bottom:number;
}

function clamp(v:number,lo:number,hi:number){
  return Math.max(lo,Math.min(hi,v));
}

export function avoidArrowObstacles(
  x:number,y:number,dx:number,dy:number,width:number,height:number,
  obstacles:readonly ObstacleRect[],
  bounds:{minX:number;maxX:number;minY:number;maxY:number},
  gap=ARROW_OBSTACLE_GAP
):{x:number;y:number}{
  const pad=ARROW_HALF_SIZE+gap;
  const expanded:ExpandedRect[]=[];
  for(const r of obstacles){
    if(r.width<=0||r.height<=0)continue;
    expanded.push({left:r.left-pad,top:r.top-pad,right:r.right+pad,bottom:r.bottom+pad});
  }
  if(!expanded.length)return {x,y};
  const eps=1e-6;
  const hits=(px:number,py:number)=>expanded.some(b=>px>b.left+eps&&px<b.right-eps&&py>b.top+eps&&py<b.bottom-eps);
  if(!hits(x,y))return {x,y};
  const cx=width/2,cy=height/2;
  const {minX,maxX,minY,maxY}=bounds;
  const candidates:[number,number][]=[];
  const push=(px:number,py:number)=>{
    if(!Number.isFinite(px+py))return;
    if(px<minX-eps||px>maxX+eps||py<minY-eps||py>maxY+eps)return;
    const clampedX=clamp(px,minX,maxX),clampedY=clamp(py,minY,maxY);
    if(!hits(clampedX,clampedY))candidates.push([clampedX,clampedY]);
  };
  for(const b of expanded){
    if(Math.abs(dx)>1e-9){
      for(const ex of [b.right,b.left]){
        const t=(ex-cx)/dx;
        if(t>0)push(ex,cy+dy*t);
      }
    }
    if(Math.abs(dy)>1e-9){
      for(const ey of [b.bottom,b.top]){
        const t=(ey-cy)/dy;
        if(t>0)push(cx+dx*t,ey);
      }
    }
    push(b.right,clamp(y,minY,maxY));
    push(b.left,clamp(y,minY,maxY));
    push(clamp(x,minX,maxX),b.bottom);
    push(clamp(x,minX,maxX),b.top);
    push(b.right,b.bottom);
    push(b.right,b.top);
    push(b.left,b.bottom);
    push(b.left,b.top);
  }
  if(!candidates.length)return {x:clamp(x,minX,maxX),y:clamp(y,minY,maxY)};
  let best=candidates[0],bestForward=false,bestDist=Infinity;
  for(const c of candidates){
    const forward=(c[0]-cx)*dx+(c[1]-cy)*dy>=-eps;
    const dist=(c[0]-x)**2+(c[1]-y)**2;
    if(forward!==bestForward?forward:dist<bestDist){
      best=c;bestForward=forward;bestDist=dist;
    }
  }
  return {x:best[0],y:best[1]};
}

export function arrowPosition(selection:ReturnType<typeof selectionBounds>,camera:Camera,target:Vector3,width:number,height:number,
  moved?:DisplayVector3,obstacles:readonly ObstacleRect[]=[]){
  if(!selection||width<120||height<120)return;
  const {dots,lines,boxes,balls,polys,padding}=selection;
  const projection=camera.projectionMatrix.clone();
  projection.elements[0]/=1+2*padding/width;
  projection.elements[5]/=1+2*padding/height;
  const frustum=new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(projection,camera.matrixWorldInverse),camera.coordinateSystem);
  const center=new Vector3(),p=new Vector3();
  for(const dot of dots){
    p.set(...(moved??dot.position));
    if(frustum.containsPoint(p))return;
    center.add(p);
  }
  for(const line of lines){
    if(visibleLine(frustum,line))return;
    const {start,direction,lo,hi}=line;
    const t=Math.min(hi,Math.max(lo,p.copy(target).sub(start).dot(direction)));
    center.add(start).addScaledVector(direction,t);
  }
  for(const box of boxes){
    if(frustum.intersectsBox(box))return;
    center.add(box.getCenter(p));
  }
  for(const ball of balls){
    if(frustum.intersectsSphere(ball))return;
    center.add(ball.center);
  }
  for(const poly of polys){
    if(poly.some(v=>frustum.containsPoint(v)))return;
    let cut=poly;
    for(const plane of frustum.planes){
      cut=clipPolygon(cut,v=>plane.distanceToPoint(v));
      if(!cut.length)break;
    }
    if(cut.length)return;
    p.set(0,0,0);
    for(const v of poly)p.add(v);
    center.add(p.divideScalar(poly.length));
  }
  center.divideScalar(dots.length+lines.length+boxes.length+balls.length+polys.length).applyMatrix4(camera.matrixWorldInverse);
  // Use the camera basis, before dividing by depth. A target to the right
  // and behind the eye still needs a right arrow, not a mirrored left one.
  const dx=center.x*camera.projectionMatrix.elements[0]*width;
  let dy=-center.y*camera.projectionMatrix.elements[5]*height;
  if(!Number.isFinite(dx+dy))return;
  if(Math.abs(dx)+Math.abs(dy)<1e-10)dy=center.z>=0?1:-1;
  const leftMargin=Math.min(width*.32,26),rightMargin=Math.min(width*.32,54);
  const topMargin=Math.min(height*.3,42),bottomMargin=Math.min(height*.3,42);
  const xLimit=dx<0?width/2-leftMargin:width/2-rightMargin;
  const yLimit=dy<0?height/2-topMargin:height/2-bottomMargin;
  const scale=Math.min(
    Math.abs(dx)>1e-12?xLimit/Math.abs(dx):Infinity,
    Math.abs(dy)>1e-12?yLimit/Math.abs(dy):Infinity
  );
  let x=width/2+dx*scale,y=height/2+dy*scale;
  if(x>width-118&&y<143&&width>300&&height>310){
    // The corner compass sits above the overlay.
    x=width-118;y=height/2+dy*(x-width/2)/dx;
  }
  if(obstacles.length){
    const safe=avoidArrowObstacles(x,y,dx,dy,width,height,obstacles,{
      minX:leftMargin,maxX:width-rightMargin,minY:topMargin,maxY:height-bottomMargin
    });
    x=safe.x;y=safe.y;
  }
  return {x,y,angle:Math.atan2(dy,dx)};
}

// A single HTML overlay, never part of picking or publication.
export function selectionArrowLayer(host:HTMLElement){
  const arrow=document.createElement('span');
  arrow.className='offscreen-arrow';
  arrow.hidden=true;arrow.setAttribute('aria-hidden','true');host.append(arrow);
  let cache:{scene:Scene;id:string;faces:boolean;bound:number;bounds:ReturnType<typeof selectionBounds>}|undefined;
  function draw(scene:Scene,id:string|null,faces:boolean,bound:number,camera:Camera,target:Vector3,width:number,height:number,moved?:DisplayVector3,obstacles:readonly ObstacleRect[]=[]){
    if(!id){arrow.hidden=true;cache=undefined;return;}
    if(!cache||cache.id!==id||cache.scene!==scene||cache.faces!==faces||cache.bound!==bound)
      cache={scene,id,faces,bound,bounds:selectionBounds(scene,id,faces,bound)};
    const position=arrowPosition(cache.bounds,camera,target,width,height,moved,obstacles);
    arrow.hidden=!position;
    if(position){
      const {x,y,angle}=position;
      arrow.style.transform=`translate(${x-ARROW_HALF_SIZE}px,${y-ARROW_HALF_SIZE}px) rotate(${angle}rad)`;
      return {x,y,halfWidth:16,halfHeight:16};
    }
  }
  return {draw,dispose:()=>arrow.remove()};
}
