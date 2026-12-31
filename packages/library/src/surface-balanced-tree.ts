import type {Equation,SurfaceFocus} from '@projective3d/contracts';
import {balancedShell} from './surface-cube.ts';
import {turningTube} from './surface-tube.ts';
import type {GridStats} from './adaptive-grid.ts';
import {boxShape,heightCurvature,type BoxVector as V} from './surface-box.ts';
import {heightBands} from './surface-height-bands.ts';
import {heightClip} from './surface-height-clip.ts';
import {surfaceGradient} from './surface-gradient.ts';

type Cell={x:number;y:number;width:number;bands:number[];children?:Cell[]};
type Mesh={vertices:number[];indices:number[];normals:number[]};
export type BalanceAudit={boxes:number;depth:number;seams:number;maxRatio:number;error:number;reused?:number;reusedBoxes?:number};
type Bound={bands:number[];ends:boolean;regular:boolean;curvature:number;cost:number};
type Chart={key:string;bounds:Map<number,Bound>;points:Map<number,number[]>};
// Reuse just the previous successful chart in this worker. Depth, density
// and the set of leaves are view decisions, never part of the stored proof.
// Cells lie on a fixed lattice, so their key does not depend on the camera.
let recent:Chart|undefined;

// Sparse octants are grouped by their projected columns. A column can
// stop only if every active box admits the same increasing (or decreasing)
// height axis. Strict signs at the two ends give existence, and the same
// derivative sign at every possible zero gives uniqueness along the fibre.
export function balancedSurface(e:Equation,r:number,n:number,stats?:GridStats,audit?:BalanceAudit,focus?:SurfaceFocus):Mesh|undefined{
  if(e.frame||e.degree<3||e.degree>12||!e.terms.length||e.terms.length>96||
    !Number.isInteger(n)||n<8||n>96||!(r>0&&Number.isFinite(r)))return;
  const field=surfaceGradient(e);
  const axes=[0,1,2].map(k=>({k,d:Math.max(...e.terms.map(t=>t.powers[k]))}))
    .filter(t=>t.d>0).sort((a,b)=>a.d-b.d);
  const size=2048,unit=2*r/size,at=(i:number)=>(i-size/2)*unit;
  const tolerance=.8*r/(n*n);
  const views=focus?[focus,...focus.additional??[]].filter(v=>v.unitsPerPixel>0&&
    Number.isFinite(v.unitsPerPixel)&&v.center.every(Number.isFinite)):[];
  const minWidth=views.length?1:4;
  const limit=Math.min(160000,Math.floor(2_000_000/e.terms.length));
  const shape=boxShape(field);
  let boxes=0;
  for(const {k,d} of axes){
    let depth=0,maxError=0;
    const u=(k+1)%3,v=(k+2)%3;
    const point=(x:number,y:number,z:number):V=>k===2?[x,y,z]:k===1?[y,z,x]:[z,x,y];
    let sign=Math.sign(field.evaluate(...point(0,0,r)));
    // Reject clipping cheaply before exploring an octree. These samples
    // only reject charts. Acceptance uses the full interval tests below.
    if(!sign)continue;
    const ends=(side:number)=>[-r,0,r].every(x=>[-r,0,r].every(y=>sign*field.evaluate(...point(x,y,r))>0&&
      sign*side*field.evaluate(...point(x,y,-r))>0));
    const single=ends(-1);
    const clipped=!single&&!ends(1);
    if(!single&&d<3)continue;
    let multi:ReturnType<typeof heightBands>;
    let clip:ReturnType<typeof heightClip>;
    try{
      if(clipped){
        clip=heightClip(e,field,k,r);
        if(!clip)continue;
        sign=Math.sign(field.evaluate(...point(0,0,2*r)));
      }
      multi=heightBands(e,k,d,r,size,clip?2:1);
    }catch{/* Keep the original grid path. */}
    if(!single&&!multi||multi&&multi.sign!==sign)continue;
    const key=JSON.stringify([k,r,e.degree,e.terms,!!multi]);
    const cached=recent?.key===key?recent:undefined;
    const chart:Chart={key,bounds:new Map(),points:new Map()};
    let reused=0,reusedBoxes=0;
    const leaves=new Set<Cell>();
    function children(cell:Cell){
      const {x,y,width,bands}=cell,h=width/2;
      const halves=bands.flatMap(z=>[z,z+h]);
      cell.children=Array.from({length:4},(_,i)=>({x:x+(i&1)*h,y:y+(i>>1)*h,width:h,bands:halves}));
      return cell.children;
    }
    function bound(cell:Cell,ends:boolean,a:number,b:number,h:number):Bound|undefined{
      const {width}=cell;
      const first=boxes;
      if(multi){
        if((boxes+=d)>limit)return;
        const curvature=multi.bound(cell.x+width/2,cell.y+width/2,h);
        if(curvature===undefined)return;
        return {bands:[],regular:Number.isFinite(curvature),curvature,ends:true,cost:d};
      }
      if(!ends){
        ends=[-1,1].every(side=>{
          const {f,spread}=shape(point(a,b,side*r),point(h,h,0));
          return f*side*sign>spread;
        });
      }
      const active:number[]=[];
      let regular=ends,curvature=0;
      for(const z of cell.bands){
        if(++boxes>limit)return;
        const middle=at(z+width/2);
        let box=shape(point(a,b,middle),[h,h,h]);
        if(Math.abs(box.f)>box.spread)continue;
        // For a linear pencil the lower bound on F_k is independent
        // of height. Evaluate at the central fibre's root, and bound
        // all remaining heights by |F|/min|F_k| before estimating D²h.
        const slope=box.g[k]*sign-box.G[k];
        if(d===1&&slope>0){
          const center=middle-box.f/box.g[k];
          const slice=shape(point(a,b,center),point(h,h,0));
          const width=(Math.abs(slice.f)+slice.spread)/slope;
          const lo=Math.max(middle-h,center-width),hi=Math.min(middle+h,center+width);
          if(hi<lo)continue;
          box=shape(point(a,b,(lo+hi)/2),point(h,h,(hi-lo)/2));
        }
        const {g,G}=box;
        active.push(z);
        const lower=g[k]*sign-G[k];
        if(!(lower>0)){regular=false;continue;}
        curvature=Math.max(curvature,heightCurvature(box,k,lower));
      }
      if(active.length)return {bands:active,regular,curvature,ends,cost:boxes-first};
    }
    function visit(cell:Cell,ends:boolean):boolean{
      const {x,y,width}=cell,a=at(x+width/2),b=at(y+width/2),h=unit*width/2;
      const id=x+size*(y+size*width);
      let info=cached?.bounds.get(id);
      if(info){
        boxes+=info.cost;
        reusedBoxes+=info.cost;
        if(boxes>limit)return false;
      }else info=bound(cell,ends,a,b,h);
      if(!info)return false;
      if(chart.bounds.size<16384&&info.bands.length<=16)chart.bounds.set(id,info);
      const {regular,curvature}=info;
      cell.bands=info.bands;
      // The height axis may be oblique to the view. Use distance to the
      // projected square, never distance to its centre, to keep the entire
      // focus region refined. Outside it relax only to the static tolerance.
      let target=tolerance;
      for(const view of views){
        const d=Math.max(Math.abs(a-view.center[u]),Math.abs(b-view.center[v]))-h;
        const scale=view.unitsPerPixel;
        target=Math.min(target,.18*scale+.004*Math.max(0,d-600*scale));
      }
      // For barycentric interpolation, the sum of coordinate variances
      // over a square of side 2h is <= 2h², including all transition fans.
      const error=curvature*h*h;
      if(regular&&error<=target&&curvature*h<=.18){
        maxError=Math.max(maxError,error);
        leaves.add(cell);
        return true;
      }
      if(width<=minWidth||leaves.size>32000)return false;
      return children(cell).every(child=>visit(child,info.ends));
    }
    const root:Cell={x:0,y:0,width:size,bands:[0]};
    if(!visit(root,false))continue;
    function locate(x:number,y:number){
      if(x<0||y<0||x>=size||y>=size)return;
      let node=root;
      while(node.children){
        const h=node.width/2;
        node=node.children[Number(x>=node.x+h)+2*Number(y>=node.y+h)];
      }
      return node;
    }
    // Enforce 2:1 across sides and corners. Empty height bands remain
    // implicit. Splitting a certified parent inherits its error bound.
    const queue=[...leaves];
    for(let i=0;i<queue.length;i++){
      const fine=queue[i];
      if(!leaves.has(fine))continue;
      const {x,y,width:w}=fine;
      for(const a of [x-.5,x+w/2,x+w+.5])for(const b of [y-.5,y+w/2,y+w+.5]){
        const coarse=locate(a,b);
        if(!coarse||coarse.width<=2*w)continue;
        if(leaves.size>32000)return;
        leaves.delete(coarse);
        for(const child of children(coarse)){leaves.add(child);queue.push(child);}
        queue.push(fine);
      }
    }
    const vertices:number[]=[],indices:number[]=[],normals:number[]=[];
    const ids=new Map<number,number>();
    let invalid=false,maxRatio=1,seams=0;
    function vertex(i:number,j:number){
      const key=i+(size+1)*j;
      const old=ids.get(key);
      if(old!==undefined)return old;
      const saved=cached?.points.get(key);
      if(saved||multi){
        const data=saved??multi?.column(i,j);
        if(!data){invalid=true;return 0;}
        const id=vertices.length/3;
        ids.set(key,id);
        for(let l=0;l<data.length;l+=6){
          vertices.push(data[l],data[l+1],data[l+2]);
          normals.push(data[l+3],data[l+4],data[l+5]);
        }
        if(chart.points.size*data.length<6*16384)chart.points.set(key,data);
        if(saved)reused+=data.length/6;
        return id;
      }
      const p=point(at(i),at(j),0),gradient:number[]=[];
      let lo=-r,hi=r;
      for(let step=0;step<64;step++){
        const f=field.evaluate(...p,gradient,true),q=f/gradient[k];
        if(gradient[k]*sign>0&&Math.abs(q)<=1e-14*r)break;
        if(sign*f<0)lo=p[k];else hi=p[k];
        const s=p[k]-q;
        p[k]=s>lo&&s<hi&&(step<12||d===1)?s:(lo+hi)/2;
      }
      const residual=field.evaluate(...p,gradient,true);
      const length=Math.hypot(...gradient);
      if(!(gradient[k]*sign>0&&Math.abs(residual/gradient[k])<=1e-12*r&&Number.isFinite(length)))invalid=true;
      const id=vertices.length/3;
      ids.set(key,id);vertices.push(...p);
      for(const x of gradient)normals.push(x/length);
      if(chart.points.size<16384)chart.points.set(key,[...p,...normals.slice(-3)]);
      return id;
    }
    function triangle(a:number,b:number,c:number){
      // The highest simple root has the sign of F on the upper face.
      // Reuse exactly the same projected fan on every ordered layer.
      for(let j=(multi?.count??1)-1,orientation=sign;j>=0;j--,orientation=-orientation){
        if(orientation>0)indices.push(a+j,b+j,c+j);else indices.push(a+j,c+j,b+j);
      }
    }
    for(const {x,y,width:w} of leaves){
      depth=Math.max(depth,Math.log2(size/w));
      const h=w/2,ring:number[]=[];
      function side(a:number,b:number,dx:number,dy:number){
        ring.push(vertex(a,b));
        const X=a+dx*h,Y=b+dy*h;
        const neighbour=locate(X+dy*.5,Y-dx*.5);
        if(!neighbour)return;
        const ratio=w/neighbour.width;
        maxRatio=Math.max(maxRatio,ratio,1/ratio);
        if(ratio>1){ring.push(vertex(X,Y));seams++;}
      }
      side(x,y,1,0);side(x+w,y,0,1);side(x+w,y+w,-1,0);side(x,y+w,0,-1);
      if(ring.length===4){
        triangle(ring[0],ring[1],ring[2]);triangle(ring[0],ring[2],ring[3]);
      }else{
        const center=vertex(x+h,y+h);
        for(let j=0;j<ring.length;j++)triangle(center,ring[j],ring[(j+1)%ring.length]);
      }
    }
    if(invalid||maxRatio>2)continue;
    const mesh={vertices,indices,normals};
    const result=clip?clip(mesh):mesh;
    if(!result)continue;
    if(stats){stats.cells+=boxes;stats.depth=Math.max(stats.depth,depth);}
    if(key.length<=32768)recent=chart;
    if(audit)Object.assign(audit,{boxes,depth,maxRatio,seams,error:maxError,reused,reusedBoxes});
    return result;
  }
  if(!views.length)return turningTube(e,r,n,stats,audit)??balancedShell(e,r,n,stats,audit);
}
