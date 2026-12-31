import type {Equation,SurfaceFocus} from '@projective3d/contracts';
import type {PreviewField} from './preview-pullback.ts';
import {recordBox,type GridStats} from './adaptive-grid.ts';
import {numeric,times} from './polynomial.ts';
import {boxRadius} from './affine-trace.ts';
import {layerField,type LayerBand} from './surface-layer-field.ts';
import type {surfaceGradient} from './surface-gradient.ts';
import {surfaceEdgeRoots} from './surface-edge-roots.ts';
import {surfaceLattice} from './surface-lattice.ts';
import {patchPlan} from './surface-patch-plan.ts';
import {patchLimit,starLimit,refinePatches} from './surface-patches.ts';
import {crossingTable} from './surface-crossings.ts';
import type {ConeRegion} from './surface-cone.ts';
import {resolveNodes} from './surface-node-star.ts';
import {faceSeparator,multipleRings} from './surface-face-pairing.ts';
import {joinedReturn} from './surface-fold-arcs.ts';
import {faces,surfaceRings} from './surface-rings.ts';

type V=[number,number,number];
type Field=ReturnType<typeof surfaceGradient>;

// Keep the original coarse planes and insert matching dyadic knots on
// every parallel grid line. Outer intervals grow with distance. An axis
// budget bounds the cost even when the camera spans many powers of two.
function schedule(radius:number,n:number,interactive:boolean){
  const step=2*radius/n;
  const right=Array.from({length:n/2},(_,i)=>i+1);
  // Reserve one extra interval per eight base divisions so the central
  // refinement does not take planes from the outer transition region.
  const steady=n+20+Math.ceil(n/8);
  // The interactive cube has fewer triangles per cut than the old six
  // tetrahedra. Spend that difference on extra central planes.
  const limit=interactive?n/2+Math.min(24,Math.floor(n*2/3)):steady;
  while(right.length<limit){
    let best=4.6/n,index=-1;
    for(let i=0;i<right.length;i++){
      const a=i?right[i-1]:0,x=step*a;
      // Give the central unit cube one more level.
      const weight=!interactive&&x<.5?2:1;
      const falloff=!interactive&&radius>=8?(x-1.6)/0.48:(x-1.8)/.65;
      const score=(right[i]-a)*step*weight/(Math.max(1,falloff)*Math.max(1,x/8));
      if(score>best){best=score;index=i;}
    }
    if(index<0)break;
    right.splice(index,0,((index?right[index-1]:0)+right[index])/2);
  }
  const knots=right.map(x=>-x).reverse().concat(0,right);
  const parent=knots.map(x=>Math.floor(x)+n/2);
  const axis=knots.map(x=>x===n/2?radius:x===-n/2?-radius:x*step);
  let ratio=1;
  for(const k of knots)while(!Number.isInteger(k*ratio))ratio*=2;
  return {axis,parent,sites:knots.map(k=>k*ratio),step:step/ratio};
}

// Preserve every original station. A non-centred camera needs independent
// x/y/z subdivisions. Distance to an interval, not to its centre, keeps
// a tiny focus visible even inside a very large initial voxel.
function focused(radius:number,n:number,interactive:boolean,focus:SurfaceFocus){
  const step=2*radius/n;
  const views=[focus,...focus.additional??[]].filter(v=>v.unitsPerPixel>0&&Number.isFinite(v.unitsPerPixel)&&
    v.center.every(x=>Math.abs(x)<=radius)).slice(0,8).map(v=>({
      center:v.center,target:Math.min(4.6/n,Math.max(v.unitsPerPixel,step/2**24)*288/n)
    }));
  const limit=interactive?n+2*Math.min(24,Math.floor(n*2/3)):2*(n+20+Math.ceil(n/8));
  let ratio=1;
  const grids=focus.center.map((_,axis)=>{
    const knots=Array.from({length:n+1},(_,i)=>i-n/2);
    while(knots.length<=limit){
      let best=1,index=-1;
      for(let i=1;i<knots.length;i++){
        const a=knots[i-1],b=knots[i];
        let width=Infinity;
        for(const view of views){
          const center=view.center[axis],target=view.target;
          const distance=Math.max(0,center-b*step,a*step-center);
          width=Math.min(width,target*Math.max(1,distance/(2.4*n*target/4.6)));
        }
        const score=(b-a)*step/width;
        if(score>best&&b-a>2**-24){best=score;index=i;}
      }
      if(index<0)break;
      knots.splice(index,0,(knots[index-1]+knots[index])/2);
    }
    for(const k of knots)while(!Number.isInteger(k*ratio))ratio*=2;
    return knots;
  });
  return grids.map(knots=>({
    axis:knots.map(x=>x===n/2?radius:x===-n/2?-radius:x*step),
    parent:knots.map(x=>Math.floor(x)+n/2),sites:knots.map(k=>k*ratio),step:step/ratio
  }));
}


// Probe the axial fibres through the camera neighbourhood. On finding
// consecutive simple crossings in one grid interval, insert a separating
// plane and two shoulders for the edge corrector. All parallel rows use
// the same knots, so shared faces see the same roots and saddle decisions.
function separateCrossings(e:Equation,r:number,n:number,grids:ReturnType<typeof schedule>[],bands:LayerBand[],focus?:SurfaceFocus){
  if(e.degree<3||e.degree>12||e.terms.length>96)return grids;
  // Extra fractional bits keep a separator between far-away layers
  // even when their spacing is smaller than one focused grid increment.
  const step=2*r/n,unit=2**40;
  const centre=[0,1,2].map(d=>Math.round((focus?.center[d]??0)/step));
  const query=surfaceEdgeRoots(e,r,n,9);
  const additions=grids.map(({axis},d)=>{
    const next=new Set<number>();
    if(!e.terms.some(t=>t.powers[d]>=2))return next;
    for(const offset of [0,-1,1]){
      const a=centre.slice();
      a[d]=-n/2;
      a[(d+1)%3]+=offset;
      if(Math.abs(a[(d+1)%3])>n/2)continue;
      const b=a.slice();b[d]=n/2;
      const result=query(a,b);
      if(result.kind!=='roots')continue;
      const roots=result.roots;
      for(let j=1;j<roots.length;j++){
        const left=roots[j-1],right=roots[j];
        if(!left.direction||!right.direction)continue;
        const lo=(left.hi-.5)*n,hi=(right.lo-.5)*n;
        const i=axis.findIndex(t=>t>=lo*step);
        if(i<1||axis[i]<=hi*step||step*(hi-lo)>.5*(axis[i]-axis[i-1]))continue;
        const mid=Math.round((lo+hi)*unit/2),width=Math.ceil((hi-lo)*unit);
        if(!(mid>lo*unit&&mid<hi*unit))continue;
        // Do not keep cutting at similar positions along adjacent fibres.
        if([...next].some(t=>t>lo*unit&&t<hi*unit))continue;
        if(width<Math.abs(mid)*1e-4){
          const origin=times(boxRadius(r),[2n*BigInt(mid),BigInt(n*unit)]);
          bands.push({axis:d,origin,center:mid*step/unit,width:width*step/unit});
        }
        for(const t of [mid,mid-width,mid+width]){
          if(t*step/unit>axis[i-1]&&t*step/unit<axis[i])next.add(t);
        }
        if(next.size>=6)return next;
      }
    }
    return next;
  });
  if(!additions.some(set=>set.size))return grids;
  return grids.map(({axis,sites,step:h},d)=>{
    // Preserve the old coordinates bit for bit. Only the common rational
    // lattice denominator changes, including on the other two axes.
    const ratio=step/h;
    const merged=new Map(sites.map((site,i)=>[site*(unit/ratio),axis[i]]));
    for(const t of additions[d])if(!merged.has(t))merged.set(t,t*step/unit);
    const keys=[...merged.keys()].sort((a,b)=>a-b);
    return {axis:keys.map(t=>merged.get(t)!),parent:keys.map(t=>Math.floor(t/unit)+n/2),sites:keys,step:step/unit};
  });
}

// A folded polygon sometimes needs an interior vertex. Move its barycentre
// toward the zero set only while it stays strictly inside the cell and the
// residual decreases. Never step past a stationary point to find a root.
function project(center:V,corners:V[],field:Field){
  const g:number[]=[];
  for(let i=0;i<5;i++){
    const f=field.evaluate(...center,g,true);
    if(!f)break;
    const length=g[0]*g[0]+g[1]*g[1]+g[2]*g[2];
    if(!(length>0&&Number.isFinite(length)))break;
    const q:V=[center[0]-f*g[0]/length,center[1]-f*g[1]/length,center[2]-f*g[2]/length];
    if(!q.every((x,k)=>x>corners[0][k]&&x<corners[7][k]))break;
    const h:number[]=[];
    if(!(Math.abs(field.evaluate(...q,h,true))<Math.abs(f)&&g[0]*h[0]+g[1]*h[1]+g[2]*h[2]>0))break;
    center=q;
  }
  return center;
}

// Stream the field in two slices. Collapse each row to a univariate
// polynomial before evaluating it at the nonuniform x positions.
export type SurfaceSource={equation:Equation}|{preview:PreviewField};
export function surfaceWindow(source:SurfaceSource,field:Field,radius:number,n:number,owners:Uint8Array,stats?:GridStats,focus?:SurfaceFocus){
  const pending:ConeRegion[]=[];
  const mesh=sampleWindow(source,field,radius,n,owners,pending,stats,focus);
  if('equation' in source)resolveNodes(source.equation,field,pending,mesh,stats);
  return mesh;
}
function sampleWindow(source:SurfaceSource,field:Field,radius:number,n:number,owners:Uint8Array,pending:ConeRegion[],stats?:GridStats,focus?:SurfaceFocus,checkCrossings:boolean|NonNullable<ReturnType<typeof crossingTable>>=true):{vertices:number[];indices:number[];normals:number[];unpaired?:boolean}|undefined{
  const surfaceGradientForRetry=field;
  const e='preview' in source?source.preview:source.equation;
  const quick='preview' in source;
  const useFocus=focus&&focus.unitsPerPixel>0&&Number.isFinite(focus.unitsPerPixel)&&
    focus.center.every(x=>Number.isFinite(x)&&Math.abs(x)<=radius);
  const base=useFocus?undefined:schedule(radius,n,quick);
  const grids=base?[base,base,base]:focused(radius,n,quick,focus!);
  const bands:LayerBand[]=[];
  const augmented='equation' in source?separateCrossings(source.equation,radius,n,grids,bands,useFocus?focus:undefined):grids;
  // A translated band already has its own exact separator and local
  // field. For inclined sheets prefer the original, less skewed cells.
  const table=typeof checkCrossings!=='boolean'?checkCrossings:checkCrossings&&!bands.length&&'equation' in source?crossingTable(source.equation,radius,grids,stats,
    ([x,y,z])=>!!owners[grids[0].parent[x]+n*(grids[1].parent[y]+n*grids[2].parent[z])],pending):undefined;
  const [xs,ys,zs]=table?grids:augmented;
  let local:ReturnType<typeof layerField>|undefined;
  if(bands.length&&'equation' in source){
    try{
      local=layerField(source.equation,bands,[xs.axis,ys.axis,zs.axis],field);
      field=local.field;
    }catch{
      if(stats)stats.limited=true;
      return;
    }
  }
  const m=xs.axis.length,rows=ys.axis.length,area=m*rows;
  const {degree}=e;
  const terms=e.terms.map(({powers:[i,j,k],coefficient})=>({i,j,k,c:typeof coefficient==='number'?coefficient:numeric(coefficient)}));
  const powers=(axis:number[])=>axis.map(t=>{
    const row=[1];
    for(let d=1;d<=degree;d++)row.push(row[d-1]*t);
    return row;
  });
  const yp=powers(ys.axis),zp=ys===zs?yp:powers(zs.axis);
  const check='equation' in source?surfaceLattice(source.equation,radius,n):undefined;
  const roundoff=terms.reduce((s,t)=>s+Math.abs(t.c)*radius**(t.i+t.j+t.k),0)*
    Number.EPSILON*(terms.length+4*degree+8);
  const coeff=new Float64Array(degree+1);
  const values=new Float64Array(2*area);
  // Slots 0,1,2,3 are the grid node itself and its positive x,y,z edges.
  const slots=new Uint32Array(8*area);
  const vertices:number[]=[],indices:number[]=[],normals:number[]=[];
  // Pack 32 consecutive vertex signs per word, overlapping at the end
  // so the 31 cells between them never straddle two words.
  const width=31,words=Math.ceil((m-1)/width),plane=words*rows;
  const signs=new Int32Array(2*plane);
  function slice(z:number){
    const start=(z&1)*area,Z=zp[z];
    slots.fill(0,4*start,4*(start+area));
    for(let y=0;y<rows;y++){
      const Y=yp[y];
      coeff.fill(0);
      for(const {i,j,k,c} of terms)coeff[i]+=c*Z[k]*Y[j];
      const offset=start+y*m;
      for(let x=0;x<m;x++){
        const t=xs.axis[x];
        let s=coeff[degree];
        for(let d=degree-1;d>=0;d--)s=s*t+coeff[d];
        if(!Number.isFinite(s))throw new Error('隐式显示超出范围');
        values[offset+x]=s;
      }
    }
    local?.correct(values,start,z);
    check?.(values.subarray(start,start+area),[0,0,zs.sites[z]],[m-1,rows-1,0],xs.step,roundoff,xs.sites,ys.sites);
    // The exact-zero pass above can change a sign. Pack only after it.
    let dest=(z&1)*plane;
    for(let y=0;y<rows;y++)for(let x=0;x<m-1;x+=width){
      const pos=start+y*m+x,end=Math.min(width,m-1-x);
      let bits=0;
      for(let i=0;i<=end;i++)bits|=Number(values[pos+i]<0)<<i;
      signs[dest++]=bits;
    }
  }
  const offsets=new Int32Array(8),f=new Float64Array(8);
  const corners:V[]=Array.from({length:8},()=>[0,0,0]);
  let rejected=false,rebuild=false;
  let multiple=false;
  function crossing(edge:number){
    const a=(edge>>3)&7,d=edge&7,b=a+d;
    if(multiple){
      if(edge>=1024){
        const station=table!.station(cellId,edge);
        if(station.id<0){
          station.id=vertices.length/3;
          vertices.push(...station.p);
          field.evaluate(...station.p,normals);
        }
        return station.id;
      }
      const root=table!.edge(cellId,edge)?.[edge>>6];
      if(root){
        if(root.id>=0)return root.id;
        const k=d===1?0:d===2?1:2;
        const node=root.p[k]===corners[a][k]?a:root.p[k]===corners[b][k]?b:-1;
        if(node>=0&&slots[4*offsets[node]])return root.id=slots[4*offsets[node]]-1;
        root.id=vertices.length/3;
        if(node>=0)slots[4*offsets[node]]=root.id+1;
        vertices.push(...root.p);
        field.evaluate(...root.p,normals);
        return root.id;
      }
    }
    const exact=f[a]===0?a:f[b]===0?b:-1;
    const key=exact>=0?4*offsets[exact]:4*offsets[a]+(d===4?3:d);
    if(slots[key])return slots[key]-1;
    const i=f[a]<0?a:b,j=i===a?b:a;
    const p=field.onEdge(corners[i],corners[j],f[i],f[j],normals);
    // A crossing can round exactly to a grid node on a numeric drag
    // field. Reuse that node without snapping a neighbourhood to zero.
    const axisIndex=d===1?0:d===2?1:2;
    const at=p[axisIndex]===corners[a][axisIndex]?a:p[axisIndex]===corners[b][axisIndex]?b:-1;
    if(at>=0&&slots[4*offsets[at]]){
      normals.length-=3;
      slots[key]=slots[4*offsets[at]];
      return slots[key]-1;
    }
    const id=vertices.length/3;
    if(at>=0)slots[4*offsets[at]]=id+1;
    vertices.push(p[0],p[1],p[2]);
    slots[key]=id+1;
    return id;
  }
  const ids=new Int32Array(table?162:12),edges=new Int32Array(ids.length);
  function polygon(ring:number[]){
    let count=0;
    for(const edge of ring){
      const id=crossing(edge);
      if(count&&id===ids[count-1])continue;
      edges[count]=edge;ids[count++]=id;
    }
    if(ids[0]===ids[count-1])count--;
    if(count<3)return;
    // A chord across the return can cut outside its projected polygon
    // even if the chord is off the shared face. Keep all face segments,
    // joining them to an interior sample only when the fan is oriented.
    const folded=multiple&&ring.some(x=>x>=1024);
    // Every inner chord must stay off the six shared faces. Among
    // admissible cuts prefer short edges with similar endpoint normals.
    while(count>3){
      let best=Infinity,take=-1;
      for(let j=0;!folded&&j<count;j++){
        const l=(j+count-1)%count,r=(j+1)%count;
        const a=3*ids[l],b=3*ids[r];
        const p=edges[l],q=edges[r];
        const varying=((p>>3)^(q>>3))|p|q;
        if((varying&7)!==7)continue;
        const dx=vertices[a]-vertices[b],dy=vertices[a+1]-vertices[b+1],dz=vertices[a+2]-vertices[b+2];
        const dot=normals[a]*normals[b]+normals[a+1]*normals[b+1]+normals[a+2]*normals[b+2];
        const cost=(dx*dx+dy*dy+dz*dz)*(2-dot);
        if(cost<best){best=cost;take=j;}
      }
      if(take<0){
        // A folded ring may have no admissible face-free diagonal.
        // Close it locally without creating an extra shared face edge.
        const center:V=[0,0,0];
        for(let j=0;j<count;j++)for(let k=0;k<3;k++)center[k]+=vertices[3*ids[j]+k]/count;
        const id=vertices.length/3;
        const p=project(center,corners,field);
        field.evaluate(...p,normals);
        if(folded){
          for(let j=0;j<count;j++){
            const a=3*ids[j],b=3*ids[(j+1)%count];
            let dot=0;
            for(let k=0;k<3;k++){
              const u=(k+1)%3,v=(k+2)%3;
              const cross=(vertices[a+u]-p[u])*(vertices[b+v]-p[v])-(vertices[a+v]-p[v])*(vertices[b+u]-p[u]);
              dot+=cross*(normals[a+k]+normals[b+k]+normals[3*id+k]);
            }
            if(!(dot>0)){
              rejected=true;
              if(stats){stats.limited=true;recordBox(stats,corners[0],corners[7],'depth');}
              return;
            }
          }
        }
        vertices.push(...p);
        for(let j=0;j<count;j++)indices.push(id,ids[j],ids[(j+1)%count]);
        return;
      }
      indices.push(ids[(take+count-1)%count],ids[take],ids[(take+1)%count]);
      count--;
      for(let j=take;j<count;j++){ids[j]=ids[j+1];edges[j]=edges[j+1];}
    }
    indices.push(ids[0],ids[1],ids[2]);
  }

  const spans:number[]=[],seeds:number[]=[],zeros=new Set<number>();
  const seedLimit=table?.removed.size?starLimit:patchLimit;
  const center=useFocus?focus.center:[0,0,0];
  const range=useFocus?Math.min(16,focus.unitsPerPixel*620):16;
  function turns(a:number,b:number){
    return normals[a]*normals[b]+normals[a+1]*normals[b+1]+normals[a+2]*normals[b+2]<.15;
  }
  const separator='equation' in source&&degree<=12?faceSeparator(source.equation,field):undefined;
  const plan='equation' in source&&degree<=12?patchPlan(source.equation,radius,[xs,ys,zs],field,stats,table?.sections):undefined;
  const singularFaces:V[][]=[];
  const saddles=new Map<number,boolean|undefined>();
  const strides=[1,m,area];
  const curvedFaces=new Set<number>();
  const unpaired=new Set<number>();
  let cellId=0;
  function decide(side:number){
    const key=(cellId+(side%2)*strides[side>>1])*3+(side>>1);
    if(saddles.has(key))return saddles.get(key);
    const [a,b,c,d]=faces[side];
    const result=separator!.saddle(corners[a],corners[b],corners[c],corners[d]);
    if(result===undefined&&plan&&(plan.saddle(Math.floor(key/3),side>>1)||plan.crossing(Math.floor(key/3),side>>1))){
      singularFaces.push([[...corners[a]],[...corners[c]]]);
      curvedFaces.add(cellId);
      curvedFaces.add(cellId+(side%2?1:-1)*strides[side>>1]);
    }else if(result===undefined){
      // A section of degree >= 3 may contain several stationary points.
      // In that case a bilinear tie-break cannot replace a missing cut
      // or star. Block both cells, including in a neighbouring patch.
      // Preserve single conic saddles and shared lattice vertex hits.
      const axis=side>>1;
      if(f[a]&&f[b]&&f[c]&&f[d]&&e.terms.some(({powers:p})=>
        degree-p[3]-p[axis]>=3&&(!p[axis]||corners[a][axis]!==0))){
        unpaired.add(cellId);
        unpaired.add(cellId+(side%2?1:-1)*strides[side>>1]);
      }
      if(stats){
        stats.limited=true;
        recordBox(stats,corners[a],corners[c],'roundoff');
      }
    }
    // A true saddle can change a former sharp ring into two smooth
    // rings. Their endpoint normals then hide the interior curvature.
    // Keep both incident cells eligible for the fine patch in this case.
    const max=Math.max(Math.abs(f[a]),Math.abs(f[b]),Math.abs(f[c]),Math.abs(f[d]));
    if(result!==undefined&&result!==((f[a]/max)*(f[c]/max)>=(f[b]/max)*(f[d]/max))){
      curvedFaces.add(cellId);
      curvedFaces.add(cellId+(side%2?1:-1)*strides[side>>1]);
    }
    saddles.set(key,result);
    return result;
  }
  function emitCell(x:number,y:number,z:number,a:number,b:number,mask:number){
    for(let k=0;k<8;k++){
      const i=(k&4?b:a)+(k&2?m:0)+(k&1);
      offsets[k]=i;f[k]=values[i];
      if(!quick&&f[k]===0)zeros.add(x+(k&1)+m*(y+((k>>1)&1))+area*(z+(k>>2)));
      const p=corners[k];
      p[0]=xs.axis[x+(k&1)];p[1]=ys.axis[y+((k>>1)&1)];p[2]=zs.axis[z+(k>>2)];
    }
    const start=indices.length;
    cellId=x+m*y+area*z;
    multiple=!!table?.active.has(cellId);
    const rings=multiple?multipleRings(table!,cellId,mask,separator!,code=>{
      const id=3*crossing(code);
      return [vertices[id],vertices[id+1],vertices[id+2]];
    },corners,decide,plan?.crossing):surfaceRings(mask,f,separator?decide:undefined);
    if(unpaired.has(cellId))return;
    if(!rings||rings==='patch'){
      rejected=true;
      if(stats&&!rings){stats.limited=true;recordBox(stats,corners[0],corners[7],'depth');}
      return;
    }
    for(const ring of rings)polygon(ring);
    if(!quick&&start<indices.length&&seeds.length<=seedLimit){
      const cell=x+m*y+area*z;
      spans.push(cell,start);
      if(multiple)return;
      if(Math.abs(xs.axis[x]-center[0])>range||Math.abs(ys.axis[y]-center[1])>range||
        Math.abs(zs.axis[z]-center[2])>range)return;
      if(curvedFaces.has(cell)){seeds.push(cell);return;}
      for(let j=start;j<indices.length;j+=3){
        const a=indices[j]*3,b=indices[j+1]*3,c=indices[j+2]*3;
        if(turns(a,b)||turns(b,c)||turns(c,a)){
          seeds.push(cell);
          break;
        }
      }
    }
  }
  slice(0);
  let cells=0;
  for(let z=0;z<zs.axis.length-1;z++){
    // If a many-sheet field outgrows the display budget, discard the
    // entire attempt. The caller can still run its ordinary grid intact.
    if(2*vertices.length+indices.length>3_000_000){
      if(stats)stats.limited=true;
      return;
    }
    slice(z+1);
    const lo=(z&1)*area,hi=area-lo;
    for(let y=0;y<rows-1;y++){
      const block=n*(ys.parent[y]+n*zs.parent[z]);
      if(stats)for(let x=0;x<m-1;x++)if(owners[block+xs.parent[x]])cells++;
      for(let w=0;w<words;w++){
        const low=(z&1)*plane+y*words+w,high=((z+1)&1)*plane+y*words+w;
        const u=signs[low],v=signs[low+words],p=signs[high],q=signs[high+words];
        const any=u|v|p|q,all=u&v&p&q;
        const startX=width*w,count=Math.min(width,m-1-startX);
        // A cube is mixed if at least one corner is negative and
        // at least one is nonnegative. Bit i uses columns i and i+1.
        let mixed=(any|(any>>>1))&~(all&(all>>>1))&(0x7fffffff>>>(width-count));
        if(table)mixed|=table.bits[z*plane+y*words+w];
        while(mixed){
          // Visit in the original x order to preserve indices and budgets.
          const bit=31-Math.clz32(mixed&-mixed);
          mixed&=mixed-1;
          const x=startX+bit;
          if(!owners[block+xs.parent[x]])continue;
          const a=lo+y*m+x,b=hi+y*m+x;
          const mask=((u>>>bit)&3)|(((v>>>bit)&3)<<2)|(((p>>>bit)&3)<<4)|(((q>>>bit)&3)<<6);
          emitCell(x,y,z,a,b,mask);
          // Discover all rejected groups in this pass before rebuilding
          // their single-cut cells. Other groups retain their root lists.
          if(rejected){
            table!.discard(cellId);
            rejected=false;
            rebuild=true;
          }
        }
      }
    }
  }
  function recordRemoved(){
    if(!table||!stats)return;
    stats.limited=true;
    for(const id of table.removed){
      const x=id%m,y=Math.floor(id/m)%rows,z=Math.floor(id/area);
      recordBox(stats,[xs.axis[x],ys.axis[y],zs.axis[z]],[xs.axis[x+1],ys.axis[y+1],zs.axis[z+1]],'depth');
    }
  }
  if(rebuild){
    // A second rejection drops the crossing table entirely. Do not
    // lose the regions that were waiting for that table's fine patch.
    if(checkCrossings!==true&&table&&(table.turns.size||table.sections.size))recordRemoved();
    table!.restart();
    return sampleWindow(source,surfaceGradientForRetry,radius,n,owners,pending,stats,focus,
      checkCrossings===true?table!:false);
  }
  if(stats)stats.cells+=cells;
  const mesh={vertices,indices,normals};
  if(plan)for(const key of plan.sections.keys()){
    const id=Math.floor(key/3);
    for(const cell of [id,id-strides[key%3]])if(!seeds.includes(cell))seeds.push(cell);
  }
  if(table?.removed.size){
    plan?.setTable(table);
    const added=new Set(seeds);
    for(const id of table.removed){
      const x=id%m,y=Math.floor(id/m)%rows,z=Math.floor(id/area);
      if(!added.has(id)&&owners[xs.parent[x]+n*(ys.parent[y]+n*zs.parent[z])])seeds.push(id);
    }
  }
  const refined=seeds.length&&refinePatches(mesh,field,[xs.axis,ys.axis,zs.axis],spans,seeds,zeros,
    (x,y,z)=>!unpaired.has(x+m*y+area*z)&&!table?.active.has(x+m*y+area*z)&&
      !!owners[xs.parent[x]+n*(ys.parent[y]+n*zs.parent[z])],stats,plan,separator);
  if(stats&&refined&&table)for(const turn of table.turns.values()){
    const id=turn.cell,x=id%m,y=Math.floor(id/m)%rows,z=Math.floor(id/area);
    const low:V=[xs.axis[x],ys.axis[y],zs.axis[z]],high:V=[xs.axis[x+1],ys.axis[y+1],zs.axis[z+1]];
    if(!joinedReturn(mesh,turn,low,high,radius)){
      stats.limited=true;
      recordBox(stats,low,high,'depth');
    }
  }
  if(stats&&!refined&&(singularFaces.length||table?.removed.size)){
    stats.limited=true;
    for(const [a,b] of singularFaces)recordBox(stats,a,b,'roundoff');
    recordRemoved();
  }
  return !indices.length&&unpaired.size?{...mesh,unpaired:true}:mesh;
}
