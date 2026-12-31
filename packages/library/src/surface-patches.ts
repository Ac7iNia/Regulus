import type {PatchPlan} from './surface-patch-plan.ts';
import type {surfaceGradient} from './surface-gradient.ts';
import type {faceSeparator} from './surface-face-pairing.ts';
import {faces,surfaceRings} from './surface-rings.ts';
import type {GridStats} from './adaptive-grid.ts';

type V=[number,number,number];
type Mesh={vertices:number[];indices:number[];normals:number[]};
type Field=ReturnType<typeof surfaceGradient>;

// Keep a directed boundary. Oppositely oriented sides cancel. An extra
// incidence or an unmatched cut at a coarse/fine interface rejects the patch.
const base=2**22;
function boundary(arcs:Set<number>,a:number,b:number){
  if(a===b||arcs.delete(b*base+a))return true;
  const id=a*base+b;
  if(arcs.has(id))return false;
  arcs.add(id);
  return true;
}

function subdivide(axis:number[],k:number){
  const result:number[]=[];
  for(let i=0;i<axis.length-1;i++)for(let j=0;j<k;j++){
    result.push(axis[i]+(axis[i+1]-axis[i])*j/k);
  }
  result.push(axis[axis.length-1]);
  return result;
}

const divisions=4;
export const patchLimit=1024;
// A single connected star of isolated edge roots can span hundreds of
// extra cells. Reserve room only for these stars, with the same limits
// on subdivision depth and speculative indices.
export const starLimit=1792;

// The regular grid is already watertight. Resample only cells whose
// analytic normals turn sharply, expanding through faces where a single
// chord cannot represent the fine trace. Keep all changes speculative
// until both boundaries have been matched by original grid edge identity.
export function refinePatches(mesh:Mesh,field:Field,axes:number[][],spans:number[],seeds:number[],gridZeros:Set<number>,owned:(x:number,y:number,z:number)=>boolean,stats?:GridStats,plan?:PatchPlan,separator?:ReturnType<typeof faceSeparator>){
  if(!seeds.length)return;
  // Limit speculative field evaluations before allocating subgrid tables.
  // Reserve room for neighbouring cells added by the face checks.
  const k=divisions,h=k+1,h2=h*h,limit=plan?.hasStars()?starLimit:patchLimit;
  if(seeds.length>limit){if(stats)stats.limited=true;return;}
  const [nx,ny,nz]=axes.map(a=>a.length),layer=nx*ny;
  const work=new Set(seeds);
  const offsets=[-1,1,-nx,nx,-layer,layer];
  const coords=axes.map(a=>subdivide(a,k));
  const anchors=plan?.prepare(coords,k);
  if(plan&&(!anchors||plan.hubs.size!==2*plan.sections.size))return;
  const [X,Y,Z]=coords,fy=X.length,fz=fy*Y.length;
  const hubs=plan?.hubs.size?plan.hubs:undefined;
  const centres=new Map<V,number>();
  // Preserve the original rational lattice decisions at all old nodes.
  // A value recomputed by the numerical gradient can have either sign.
  const zeros=new Set<number>();
  for(const s of gridZeros){
    const x=s%nx,y=Math.floor(s/nx)%ny,z=Math.floor(s/layer);
    zeros.add(k*(x+fy*y+fz*z));
  }
  const cube=[0,1,h,h+1,h2,h2+1,h2+h,h2+h+1];
  const delta=[0,1,fy,fy+1,fz,fz+1,fz+fy,fz+fy+1];
  const values=new Float64Array(h*h2),f=new Float64Array(8);
  const V:number[]=[],N:number[]=[],I:number[]=[];
  const slots=new Map<number,number>(),outer=new Set<number>();
  const ids=new Int32Array(12);
  const points:V[]=Array.from({length:8},()=>[0,0,0]);
  // The fine grid can still straddle nearby branches on an elongated
  // face. A bilinear corner decider can then join both into a folded
  // polygon with a spurious interior fan. Use the original polynomial
  // on both sides of that face. Preserve exact section choices first.
  const decisions=new Map<number,boolean|undefined>();
  let node=0;
  function decide(side:number){
    const key=3*(node+side%2*delta[1<<(side>>1)])+(side>>1);
    const fixed=plan?.diagonals.get(key);
    if(fixed!==undefined||!separator)return fixed;
    if(decisions.has(key))return decisions.get(key);
    const [a,b,c,d]=faces[side];
    const ac=separator.saddle(points[a],points[b],points[c],points[d]);
    const scale=Math.max(Math.abs(f[a]),Math.abs(f[b]),Math.abs(f[c]),Math.abs(f[d]));
    const prior=(f[a]/scale)*(f[c]/scale)>=(f[b]/scale)*(f[d]/scale);
    const result=ac!==undefined&&ac!==prior&&separator.simpleBoundary(points[a],points[b],points[c],points[d])?ac:prior;
    decisions.set(key,result);
    return result;
  }
  const owners=new Map<number,number>();
  // A face with four crossings, a hidden pair on an edge or an interior
  // loop must have the same fine subdivision on both sides.
  function complex(face:number[]){
    const origin=k*cube[face[0]],u=cube[face[1]]-cube[face[0]],v=cube[face[3]]-cube[face[0]];
    let transitions=0;
    for(let j=0;j<4;j++){
      const a=cube[face[j]],d=cube[face[(j+1)%4]]-a;
      let count=0;
      for(let l=0;l<k;l++){
        const p=k*a+l*d;
        if((values[p]<0)!==(values[p+d]<0))count++;
      }
      if(count>1)return true;
      transitions+=count;
    }
    if(transitions>2)return true;
    // A face with two boundary cuts may also contain a closed loop.
    // On the 5x5 grid, flood each sign from the perimeter. An inner
    // island requires the opposite patch even when one arc is visible.
    let negative=0;
    for(let a=0;a<h;a++)for(let b=0;b<h;b++){
      if(values[origin+a*u+b*v]<0)negative|=1<<(a+h*b);
    }
    const interior=14*(1<<5|1<<10|1<<15);
    let live=~interior;
    for(let i=0;i<9;i++){
      const grow=(s:number)=>(s|s<<1|s>>1|s<<5|s>>5);
      const reach=(grow(live&negative)&negative)|(grow(live&~negative)&~negative);
      if(!(interior&~reach))return false;
      if(reach===live)break;
      live=reach;
    }
    return true;
  }

  function cross(edge:number,x:number,y:number,z:number){
    const a=edge>>3,d=edge&7,b=a+d;
    const ax=x+(a&1),ay=y+((a>>1)&1),az=z+(a>>2);
    const start=ax+fy*ay+fz*az;
    const key=f[a]===0?8*start:f[b]===0?8*(start+delta[d]):8*start+d;
    const found=slots.get(key);
    if(found!==undefined)return found;
    const i=f[a]<0?a:b,j=a+b-i;
    const p=field.onEdge(points[i],points[j],f[i],f[j],N);
    // A root on two incident edges may round to their common endpoint.
    // Match only identical coordinates, including when f is not exactly 0.
    const axis=d===1?0:d===2?1:2;
    const node=p[axis]===points[a][axis]?start:p[axis]===points[b][axis]?start+delta[d]:-1;
    if(node>=0){
      const shared=slots.get(8*node);
      if(shared!==undefined){
        N.length-=3;
        slots.set(key,shared);
        return shared;
      }
      slots.set(8*node,V.length/3);
    }
    if(node>=0&&anchors?.has(node))N.fill(0,N.length-3);
    const id=V.length/3;
    V.push(...p);
    slots.set(key,id);
    if(key%8===0&&zeros.has(key/8)){
      const s=key/8;
      owners.set(id,8*((s%fy)/k+nx*(Math.floor(s/fy)%Y.length)/k+layer*Math.floor(s/fz)/k));
    }else if((d===1||ax%k===0)&&(d===2||ay%k===0)&&(d===4||az%k===0)){
      const coarse=Math.floor(ax/k)+nx*Math.floor(ay/k)+layer*Math.floor(az/k);
      owners.set(id,8*coarse+d);
    }
    return id;
  }
  for(const cell of work){
    if(work.size>limit||I.length>360000){if(stats)stats.limited=true;return;}
    const x=cell%nx,y=Math.floor(cell/nx)%ny,z=Math.floor(cell/layer);
    if(!owned(x,y,z))return;
    const ox=x*k,oy=y*k,oz=z*k;
    for(let c=0;c<=k;c++)for(let b=0;b<=k;b++)for(let a=0;a<=k;a++){
      const index=ox+a+fy*(oy+b)+fz*(oz+c);
      const s=(zeros.size&&zeros.has(index))||anchors?.has(index)?0:field.evaluate(X[ox+a],Y[oy+b],Z[oz+c]);
      if(!Number.isFinite(s))return;
      values[a+h*b+h2*c]=s;
    }
    for(let side=0;side<6;side++){
      if((side===0&&!x)||(side===1&&x===nx-2)||(side===2&&!y)||(side===3&&y===ny-2)||
        (side===4&&!z)||(side===5&&z===nz-2))continue;
      const other=cell+offsets[side];
      if(!work.has(other)&&complex(faces[side]))work.add(other);
    }
    for(let c=0;c<k;c++)for(let b=0;b<k;b++)for(let a=0;a<k;a++){
      const start=a+h*b+h2*c;
      let mask=0;
      for(let j=0;j<8;j++){
        f[j]=values[start+cube[j]];
        if(f[j]<0)mask|=1<<j;
      }
      if(!mask||mask===255)continue;
      for(let j=0;j<8;j++){
        const p=points[j];
        p[0]=X[ox+a+(j&1)];p[1]=Y[oy+b+((j>>1)&1)];p[2]=Z[oz+c+(j>>2)];
      }
      node=ox+a+fy*(oy+b)+fz*(oz+c);
      const hub=hubs?.get(node);
      const rings=surfaceRings(mask,f,decide);
      for(const ring of rings){
        let count=0;
        for(const edge of ring){
          const id=cross(edge,ox+a,oy+b,oz+c);
          if(!count||id!==ids[count-1])ids[count++]=id;
        }
        if(ids[0]===ids[count-1])count--;
        if(count<3)continue;
        if(hub){
          const normal=hub.side>>1;
          const on=(j:number)=>V[3*ids[j]+normal]===hub.point[normal];
          let first=0;
          while(first<count&&!on(first))first++;
          if(first<count){
            // Cut both provisional chords on the crossing face. Fan
            // each remaining oriented path to the one regular point
            // shared by the two cells, leaving the four arms intact.
            let centre=centres.get(hub.point);
            if(centre===undefined){
              centre=V.length/3;
              V.push(...hub.point);field.evaluate(...hub.point,N);
              centres.set(hub.point,centre);
            }
            for(let j=0;j<count;j++){
              const l=(j+1)%count;
              if(on(j)&&on(l))continue;
              if(on(j)!==on(l))hub.arms++;
              const s=ids[j],t=ids[l];
              let dot=0;
              for(let d=0;d<3;d++){
                const u=(d+1)%3,v=(d+2)%3,p=hub.point;
                const cross=(V[3*s+u]-p[u])*(V[3*t+v]-p[v])-(V[3*s+v]-p[v])*(V[3*t+u]-p[u]);
                dot+=cross*(N[3*s+d]+N[3*t+d]+N[3*centre+d]);
              }
              if(!(dot>0)||!boundary(outer,centre,s)||!boundary(outer,s,t)||!boundary(outer,t,centre))return;
              I.push(centre,s,t);
            }
            continue;
          }
        }
        for(let j=0;j<count;j++)if(!boundary(outer,ids[j],ids[(j+1)%count]))return;
        // Choose ears that do not introduce an interior diagonal on
        // a shared face. Highly folded rings may need a centre fan.
        while(count>3){
          let best=Infinity,take=-1;
          for(let j=0;j<count;j++){
            const i=3*ids[(j+count-1)%count],l=3*ids[(j+1)%count];
            if(V[i]===V[l]||V[i+1]===V[l+1]||V[i+2]===V[l+2])continue;
            const dist=(V[i]-V[l])**2+(V[i+1]-V[l+1])**2+(V[i+2]-V[l+2])**2;
            if(dist<best){best=dist;take=j;}
          }
          if(take<0){
            const p:V=[0,0,0],id=V.length/3;
            for(let j=0;j<count;j++)for(let d=0;d<3;d++)p[d]+=V[3*ids[j]+d]/count;
            V.push(...p);field.evaluate(...p,N);
            for(let j=0;j<count;j++)I.push(id,ids[j],ids[(j+1)%count]);
            count=0;
          }else{
            I.push(ids[(take+count-1)%count],ids[take],ids[(take+1)%count]);
            count--;for(let j=take;j<count;j++)ids[j]=ids[j+1];
          }
        }
        if(count===3)I.push(ids[0],ids[1],ids[2]);
      }
    }
  }
  if(stats)stats.cells+=work.size*k**3;
  if(hubs&&[...hubs.values()].some(h=>h.arms!==4))return;
  if(!I.length||I.length>360000)return;
  const {vertices:v,normals:g,indices:old}=mesh;
  const removed=new Uint8Array(old.length/3),coarse=new Set<number>();
  const edgeIds=new Map<number,number>();
  function onBox(a:number,b:number,points:number[]){
    for(let d=0;d<3;d++){
      const x=points[a*3+d];
      if(x===points[b*3+d]&&(x===axes[d][0]||x===axes[d].at(-1)))return true;
    }
    return false;
  }
  for(let j=0;j<spans.length;j+=2){
    const cell=spans[j];
    if(!work.has(cell))continue;
    const x=cell%nx,y=Math.floor(cell/nx)%ny,z=Math.floor(cell/layer);
    const pos=[x,y,z];
    for(let t=spans[j+1];t<(spans[j+3]??old.length);t+=3){
      removed[t/3]=1;
      for(let i=0;i<3;i++){
        const a=old[t+i],b=old[t+(i+1)%3];
        if(!onBox(a,b,v)&&!boundary(coarse,a,b))return;
        let key=cell,axis=0;
        for(let d=0;d<3;d++){
          const q=v[3*a+d];
          if(q===axes[d][pos[d]+1])key+=offsets[2*d+1];
          else if(q!==axes[d][pos[d]])axis|=1<<d;
        }
        if(axis===0||axis===1||axis===2||axis===4)edgeIds.set(key*8+axis,a);
      }
    }
  }
  // Walk each fine trace from one old edge root to the next. The two
  // ends must be precisely the same directed pair as on the coarse face.
  const next=new Map<number,number>(),starts:number[]=[];
  const remap=new Map<number,number>();
  for(const id of outer){
    const a=Math.floor(id/base),b=id%base;
    if(onBox(a,b,V))continue;
    for(const i of [a,b]){
      const key=owners.get(i);
      if(key!==undefined){
        const original=edgeIds.get(key);
        if(original===undefined)return;
        remap.set(i,original);
      }
    }
    if(remap.has(a))starts.push(id);
    else{
      if(next.has(a))return;
      next.set(a,b);
    }
  }
  let total=v.length/3;
  const index=new Int32Array(V.length/3);
  for(let i=0;i<index.length;i++)index[i]=remap.get(i)??total++;
  const cuts=new Map<number,number[]>(),touched=new Uint8Array(v.length/3);
  for(const id of starts){
    const a=Math.floor(id/base),path:number[]=[];
    let b=id%base;
    while(!remap.has(b)){
      const c=next.get(b);
      if(c===undefined)return;
      path.push(index[b]);
      next.delete(b);
      b=c;
    }
    if(!coarse.delete(index[a]*base+index[b]))return;
    if(path.length){
      cuts.set(index[b]*base+index[a],path.reverse());
      touched[index[b]]=1;
    }
  }
  if(coarse.size||next.size)return;
  const indices:number[]=[];
  // Split both sides of the seam. An untouched triangle can border
  // the patch on more than one side, so process its other sides too.
  function emit(a:number,b:number,c:number){
    for(let i=0;i<3;i++){
      const key=a*base+b,path=cuts.get(key);
      if(path){
        cuts.delete(key);
        let last=a;
        for(const p of path){emit(last,p,c);last=p;}
        emit(last,b,c);
        return;
      }
      const t=a;a=b;b=c;c=t;
    }
    indices.push(a,b,c);
  }
  for(let j=0;j<old.length;j+=3){
    if(removed[j/3])continue;
    const a=old[j],b=old[j+1],c=old[j+2];
    if(touched[a]||touched[b]||touched[c])emit(a,b,c);
    else indices.push(a,b,c);
  }
  if(cuts.size)return;
  for(const i of I)indices.push(index[i]);
  if(total*6+indices.length>(limit>patchLimit?3_500_000:3_000_000)){
    if(stats)stats.limited=true;
    return;
  }
  // Compact only unused coarse vertices. All new IDs follow the old
  // vertices so shifting them by the number removed keeps the seam shared.
  const oldCount=v.length/3,live=new Uint32Array(oldCount);
  for(const id of indices)if(id<oldCount)live[id]=1;
  let size=0;
  for(let j=0;j<oldCount;j++)if(live[j]){
    live[j]=size;
    if(j!==size)for(let d=0;d<3;d++){
      v[3*size+d]=v[3*j+d];
      g[3*size+d]=g[3*j+d];
    }
    size++;
  }
  v.length=g.length=3*size;
  const skipped=oldCount-size;
  if(skipped)for(let j=0;j<indices.length;j++){
    const id=indices[j];
    indices[j]=id<oldCount?live[id]:id-skipped;
  }
  for(let i=0;i<index.length;i++)if(!remap.has(i)){
    v.push(V[3*i],V[3*i+1],V[3*i+2]);
    g.push(N[3*i],N[3*i+1],N[3*i+2]);
  }
  mesh.indices=indices;
  return true;
}
