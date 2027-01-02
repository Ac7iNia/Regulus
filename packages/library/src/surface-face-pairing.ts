import type {Equation} from '@projective3d/contracts';
import {faces} from './surface-rings.ts';
import type {crossingTable} from './surface-crossings.ts';
import {numeric} from './polynomial.ts';
import type {surfaceGradient} from './surface-gradient.ts';

type V=[number,number,number];
type Field=ReturnType<typeof surfaceGradient>;
const midpoint=(a:V,b:V):V=>[(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2];

// Restrict the ORIGINAL homogeneous form to a segment on a shared face.
// The unscaled Bernstein coefficients of (1-t)^i t^j suffice to prove a
// strict sign. Accumulate the corresponding absolute products separately:
// a small value after cancellation is never a certificate of separation.
export function faceSeparator(e:Equation,field:Field){
  const n=e.degree;
  const count=e.terms.length;
  const coefficients=new Float64Array(count),axes=new Uint8Array(count*n);
  let valid=true;
  for(let q=0;q<count;q++){
    const {coefficient,powers}=e.terms[q];
    const c=coefficients[q]=numeric(coefficient);
    let pos=n*q;
    for(let i=0;i<powers.length;i++){
      const k=powers[i];
      if(i>3||!Number.isInteger(k)||k<0||pos+k>n*(q+1)){valid=false;break;}
      axes.fill(i,pos,pos+k);pos+=k;
    }
    if(!valid||!c||!Number.isFinite(c)||pos!==n*(q+1)){valid=false;break;}
  }
  const total=new Float64Array(n+1),size=new Float64Array(n+1);
  const row=new Float64Array(n+1),mag=new Float64Array(n+1);
  const guard=Number.EPSILON*(4*count+16*n+32);
  const same=(x:number,y:number)=>x>=0&&y>=0||x<=0&&y<=0;
  // Inside one closed octant the two endpoint factors of each axis
  // have the same weak sign. All nonzero entries of a single monomial
  // row therefore have one sign at EACH step. Its absolute row equals
  // the separate magnitude recurrence, including the rounding order.
  // Take absolute values before summing different monomials.
  function signedRows(a:V,b:V){
    for(let q=0;q<count;q++){
      row[0]=coefficients[q];
      for(let i=0;i<n;i++){
        const d=axes[n*q+i],x=d===3?1:a[d],y=d===3?1:b[d];
        row[i+1]=row[i]*y;
        for(let j=i;j>=1;j--)row[j]=row[j]*x+row[j-1]*y;
        row[0]*=x;
      }
      for(let i=0;i<=n;i++){total[i]+=row[i];size[i]+=Math.abs(row[i]);}
    }
  }
  function mixedRows(a:V,b:V){
    for(let q=0;q<count;q++){
      const c=coefficients[q];
      row[0]=c;mag[0]=Math.abs(c);
      for(let i=0;i<n;i++){
        const d=axes[n*q+i],x=d===3?1:a[d],y=d===3?1:b[d];
        const u=Math.abs(x),v=Math.abs(y);
        row[i+1]=mag[i+1]=0;
        for(let j=i+1;j>=1;j--){
          row[j]=row[j]*x+row[j-1]*y;
          mag[j]=mag[j]*u+mag[j-1]*v;
        }
        row[0]*=x;mag[0]*=u;
      }
      for(let i=0;i<=n;i++){total[i]+=row[i];size[i]+=mag[i];}
    }
  }
  function segment(a:V,b:V,crossing=false){
    if(!valid||!Number.isFinite(a[0])||!Number.isFinite(a[1])||!Number.isFinite(a[2])||
        !Number.isFinite(b[0])||!Number.isFinite(b[1])||!Number.isFinite(b[2]))return 0;
    total.fill(0);size.fill(0);
    const octant=same(a[0],b[0])&&same(a[1],b[1])&&same(a[2],b[2]);
    if(octant)signedRows(a,b);else mixedRows(a,b);
    let sign=Math.sign(total[0]),changed=false;
    for(let i=0;i<=n;i++){
      const margin=guard*size[i]+Number.MIN_VALUE*128;
      if(sign*total[i]>margin)continue;
      if(!crossing||changed||!(-sign*total[i]>margin))return 0;
      changed=true;
      sign=-sign;
    }
    return changed===crossing?sign:0;
  }
  function clear(a:V,b:V,depth=0):boolean{
    if(segment(a,b))return true;
    if(depth===4)return false;
    const q=midpoint(a,b);
    return clear(a,q,depth+1)&&clear(q,b,depth+1);
  }
  // A bent corridor can have no straight separating chord. Seek a
  // waypoint only after the inexpensive tests failed. Each leg must
  // still pass the original Bernstein sign test on its full length.
  let remaining=4096;
  function detour(a:V,b:V,lo:V,hi:V){
    if(n>4||remaining<=0)return false;
    const order=[4,2,6,1,3,5,7];
    const u=lo.findIndex((x,i)=>x!==hi[i]),v=lo.findLastIndex((x,i)=>x!==hi[i]);
    const p:V=[...lo];
    for(const i of order)for(const j of order){
      if(--remaining<0)return false;
      p[u]=lo[u]+(hi[u]-lo[u])*i/8;p[v]=lo[v]+(hi[v]-lo[v])*j/8;
      if(clear(a,p)&&clear(p,b))return true;
    }
    return false;
  }
  function stationary(a:V,c:V){
    const u=a.findIndex((x,i)=>x!==c[i]),v=a.findLastIndex((x,i)=>x!==c[i]);
    const p=midpoint(a,c),g:number[]=[];
    for(let step=0;step<10;step++){
      field.evaluate(...p,g,true);
      const H=field.hessian(...p);
      const h=H[3*u+u],k=H[3*v+v],m=H[3*u+v],det=h*k-m*m;
      if(!det||!Number.isFinite(det))break;
      const x=p[u]-(k*g[u]-m*g[v])/det,y=p[v]-(h*g[v]-m*g[u])/det;
      if(!(a[u]<x&&x<c[u]&&a[v]<y&&y<c[v]))break;
      if(x===p[u]&&y===p[v])break;
      p[u]=x;p[v]=y;
    }
    return p;
  }
  // Several stationary points can block every single-waypoint cut.
  // Search a face lattice for a polygonal cut. The lattice only proposes
  // legs: every accepted segment must be strictly signed in Bernstein
  // form. Returning no path says nothing about the opposite pairing.
  let work=Math.min(32768,Math.floor(24_000_000/(count*n*n)));
  function corridor(a:V,c:V){
    const u=a.findIndex((x,i)=>x!==c[i]),v=a.findLastIndex((x,i)=>x!==c[i]);
    if(u===v||work<=0)return;
    const side=32,width=side+1,end=width*width-1;
    const parent=new Int16Array(end+1).fill(-1),points:V[]=[],queue=[0];
    parent[0]=0;points[0]=a;points[end]=c;
    const sign=Math.sign(field.evaluate(...a));
    for(let i=0;i<queue.length;i++){
      const j=queue[i],x=j%width,y=Math.floor(j/width);
      for(let t=Math.max(0,y-1);t<=Math.min(side,y+1);t++)
        for(let s=Math.max(0,x-1);s<=Math.min(side,x+1);s++){
          const k=s+t*width;
          if(parent[k]!==-1)continue;
          if(--work<0)return;
          if(!points[k]){
            const p:V=[...a];
            p[u]=s===side?c[u]:a[u]+(c[u]-a[u])*s/side;
            p[v]=t===side?c[v]:a[v]+(c[v]-a[v])*t/side;
            points[k]=p;
            if(!(sign*field.evaluate(...p)>0)){parent[k]=-2;continue;}
          }
          if(!segment(points[j],points[k]))continue;
          parent[k]=j;
          if(k===end){
            const path=[c];
            for(let l=k;l;l=parent[l])path.push(points[parent[l]]);
            return path.reverse();
          }
          queue.push(k);
        }
    }
  }
  function saddle(a:V,b:V,c:V,d:V){
    // A diagonal alone does not count the perimeter roots. This also
    // guards the retry after an unresolved multiple-edge patch.
    if(n>=3&&!simpleBoundary(a,b,c,d))return;
    // A zero-free path between diagonal corners fixes the pairing of
    // four boundary roots by separation. If the straight path fails,
    // seek a face stationary point and verify BOTH legs independently.
    if(clear(a,c))return true;
    if(clear(b,d))return false;
    const p=stationary(a,c);
    if(clear(a,p)&&clear(p,c))return true;
    if(clear(b,p)&&clear(p,d))return false;
    if(detour(a,c,a,c))return true;
    if(detour(b,d,a,c))return false;
    if(n>=3&&work>0){
      if(corridor(a,c))return true;
      if(corridor(b,d))return false;
    }
  }
  // Four alternating endpoints may hide extra roots. A single
  // Bernstein variation on each edge proves four simple crossings.
  function simpleBoundary(a:V,b:V,c:V,d:V){
    function single(x:V,y:V,depth=0):boolean{
      if(segment(x,y,true))return true;
      if(depth===4)return false;
      const p=midpoint(x,y);
      return clear(x,p)&&single(p,y,depth+1)||clear(p,y)&&single(x,p,depth+1);
    }
    return single(a,b)&&single(b,c)&&single(c,d)&&single(d,a);
  }
  return {saddle,clear,detour,stationary,simpleBoundary,corridor};
}

type Event={code:number;side:number;enter:boolean;after?:V[]};
type Table=NonNullable<ReturnType<typeof crossingTable>>;
type Separator=ReturnType<typeof faceSeparator>;

// In cyclic boundary order a root-free chord separates two even groups
// of crossings. Recurse until only pairs remain. The two adjacent cubes
// see the same boundary points in reverse order. A failed certificate
// requests subdivision rather than matching by proximity or root rank.
export function multipleRings(table:Table,cell:number,mask:number,separator:Separator,
    at:(code:number)=>V,corners:V[],decide:(side:number)=>boolean|undefined,
    crossing?:(id:number,normal:number)=>boolean){
  const next=new Map<number,number>();
  function connect(left:Event,right:Event){
    if(left.enter===right.enter||left.side===right.side)return false;
    if(left.enter)next.set(left.code,right.code);
    else next.set(right.code,left.code);
    return true;
  }
  function gap(l:Event,r:Event,face:number[]){
    if(l.side===r.side)return [midpoint(at(l.code),at(r.code))];
    const points:V[]=[];
    for(let t=l.side;t!==r.side;t=(t+1)%4)points.push(corners[face[(t+1)%4]]);
    return points;
  }
  function pair(events:Event[],face:number[]):boolean{
    const count=events.length;
    if(count===2)return connect(events[0],events[1]);
    if(count<4||count%2||count>24)return false;
    for(let i=0;i<count;i++){
      const a=events[i],b=events[(i+1)%count];
      if(a.side===b.side)continue;
      const p=events[(i+count-1)%count],q=events[(i+2)%count];
      const right=b.after??gap(b,q,face);
      let path:V[]|undefined;
      for(const x of p.after??gap(p,a,face)){
        const y=right.find(y=>separator.clear(x,y));
        if(y){path=[x,y];break;}
      }
      if(!path)continue;
      // The new boundary gap consists of the certified cut. A later
      // chord must not start inside a previously separated branch.
      p.after=path;
      if(!connect(a,b))return false;
      return pair(Array.from({length:count-2},(_,j)=>events[(i+j+2)%count]),face);
    }
    return false;
  }
  for(let side=0;side<6;side++){
    const key=table.faceKey(cell,side),known=table.arcs.get(key);
    if(known){
      for(let j=0;j<known.length;j+=2)next.set(known[j],known[j+1]);
      continue;
    }
    const face=faces[side],events:Event[]=[];
    let multi=false;
    for(let j=0;j<4;j++){
      const a=face[j],b=face[(j+1)%4],code=8*Math.min(a,b)+(a^b);
      const list=table.edge(cell,code);
      if(list){
        multi=true;
        for(let i=0;i<list.length;i++){
          const k=a<b?i:list.length-1-i;
          events.push({code:code+64*k,enter:(a<b)===(list[k].direction<0),side:j});
        }
      }else if(((mask>>a)^(mask>>b))&1)events.push({code,enter:!!(mask>>b&1),side:j});
    }
    if(!events.length)continue;
    if(multi&&events.length===2&&events[0].side===events[1].side){
      const a=events[0].enter?events[0]:events[1],b=events[0].enter?events[1]:events[0];
      const fold=table.fold(cell,side,a.code);
      if(fold==='patch')return 'patch';
      if(!fold)return;
      // Codes >=1024 identify face stations, with the low six bits
      // describing the two varying coordinates and the fixed side.
      const normal=1<<(side>>1),base=1024+8*normal*(side%2)+(7^normal);
      const order=a.code<b.code?[0,1,2]:[2,1,0];
      const path=[a.code,...order.map(i=>base+64*i),b.code];
      const arcs:number[]=[];
      for(let i=1;i<path.length;i++){
        next.set(path[i-1],path[i]);
        arcs.push(path[i]^(8*normal),path[i-1]^(8*normal));
      }
      if(side%2)table.arcs.set(key,arcs);
      continue;
    }
    if(!multi&&events.length===4){
      const ac=decide(side);
      if(ac===undefined)return table.sections.has(key)?'patch':undefined;
      for(let j=ac?1:0;j<4;j+=2)if(!connect(events[(j+3)%4],events[j]))return;
    }else if(!pair(events,face)){
      if(events.length===4){
        // One pair can return to its own side while another traverses
        // the face. A same-side chord would run along the grid edge.
        // Request a shared patch and verify BOTH oriented paths later.
        const lo=corners[face[0]],hi=corners[face[2]],p=separator.stationary(lo,hi);
        for(let j=0;j<2;j++){
          const [a,b,c,d]=events.slice(j).concat(events.slice(0,j));
          if(a.enter===b.enter||c.enter===d.enter)continue;
          const left=gap(d,a,face),right=gap(b,c,face);
          if(!left.some(x=>right.some(y=>separator.clear(x,y)||
            separator.clear(x,p)&&separator.clear(p,y)||separator.detour(x,y,lo,hi))))continue;
          if(table.requestTurn(key,{pairs:[[at(a.code),at(b.code)],[at(c.code),at(d.code)]],normal:side>>1,cell}))return 'patch';
          return;
        }
        if(crossing?.(Math.floor(key/3),side>>1))return 'patch';
      }
      return;
    }
    // The opposite cell reverses the same oriented arcs. Flipping the
    // normal-axis bit changes only the local start corner, never the
    // position of the root in its increasing-axis isolation table.
    if(multi&&side%2){
      const arcs:number[]=[],flip=8<<(side>>1);
      for(const {enter,code} of events)if(enter)arcs.push(next.get(code)!^flip,code^flip);
      table.arcs.set(key,arcs);
    }
  }
  const rings:number[][]=[];
  while(next.size){
    const start=next.keys().next().value!;
    const ring:number[]=[];
    let current=start;
    do{
      ring.push(current);
      const target=next.get(current);
      if(target===undefined)return;
      next.delete(current);
      current=target;
    }while(current!==start);
    if(ring.length<3)return;
    rings.push(ring);
  }
  return rings;
}
