import type {SurfaceFocus} from '@projective3d/contracts';

type Jet=[number,number,number];
export type SheetStats={total:number;sampled:number;reused:number;reusedStrips?:number;skipped:number;bytes:number};
export type ScreenTiles={clip:readonly number[];stats:SheetStats};

// Each page owns a disjoint 8x8 set of chart nodes. Adjacent patches
// always use the very same node, including their shared right/top edge.
// The remaining display-cache allowance belongs to DetailQueue.
const side=8,limit=512*1024,axisOffset=3*side*side;
const cache=new Map<string,{data:Float64Array;bytes:number}>();
const charts=new WeakMap<object,number>();
let serial=0,bytes=0;
export const sheetWidth=(r:number,units:number)=>Math.min(r,Math.max(r/2**24,units*240));
function page(key:string,length=axisOffset+2*side){
  const old=cache.get(key);
  if(old){
    cache.delete(key);cache.set(key,old);
    return old.data;
  }
  // Keep the actual binary64 abscissae with each page. Equal fractions
  // in two grids can round differently before the asinh inverse.
  const data=new Float64Array(length).fill(NaN);
  const size=data.byteLength+2*key.length+192;
  while(bytes+size>limit&&cache.size){
    const id=cache.keys().next().value!;
    bytes-=cache.get(id)!.bytes;
    cache.delete(id);
  }
  cache.set(key,{data,bytes:size});bytes+=size;
  return data;
}

// Bound the full chart prism, including every possible height. The two
// linear forms for W +/- |W|/8 must both reject the same clip side at
// every corner. Keep an ambiguous box, even if it straddles the eye.
function outside(m:readonly number[],axis:number,r:number,x:number,X:number,y:number,Y:number){
  const u=(axis+1)%3,v=(axis+2)%3;
  let common=63;
  for(let c=0;c<8&&common;c++){
    const a=c&1?X:x,b=c&2?Y:y,h=c&4?r:-r;
    const form=(j:number)=>a*m[4*u+j]+b*m[4*v+j]+h*m[4*axis+j]+m[12+j];
    const scale=(j:number)=>Math.abs(a*m[4*u+j])+Math.abs(b*m[4*v+j])+Math.abs(h*m[4*axis+j])+Math.abs(m[12+j]);
    const w=form(3),guard=w+.125*Math.abs(w)+1e-10;
    let mask=0;
    for(let j=0;j<3;j++){
      const q=form(j),bound=guard+64*Number.EPSILON*(scale(3)+scale(j));
      if(q< -bound)mask|=1<<(2*j);
      if(q>bound)mask|=2<<(2*j);
    }
    common&=mask;
  }
  return !!common;
}

export function screenTiles({clip,stats}:ScreenTiles,focus:SurfaceFocus,r:number,n:number,axis:number,
  columns:number[],rows:number[],layers:number,constantAlong?:'u'|'v'){
  const m=columns.length,points=new Uint8Array(m*m),cells=new Uint8Array(m*m);
  Object.assign(stats,{total:layers*m*m,sampled:0,reused:0,reusedStrips:0,skipped:0,bytes});
  for(let i=0;i<m-1;i+=side)for(let j=0;j<m-1;j+=side){
    const a=Math.min(i+side,m-1),b=Math.min(j+side,m-1);
    if(outside(clip,axis,r,columns[j],columns[b],rows[i],rows[a])){stats.skipped++;continue;}
    for(let k=i;k<=a;k++){
      points.fill(1,k*m+j,k*m+b+1);
      if(k<a)cells.fill(1,k*m+j,k*m+b);
    }
  }
  function sample(at:(x:number,y:number)=>Jet){
    let chart=charts.get(at);
    if(!chart){chart=++serial;charts.set(at,chart);}
    // The chart function identifies the reduced world polynomial, the
    // projection, the checked radius and this particular real sheet.
    // Different pixel scales may induce exactly the same clamped grid.
    if(constantAlong){
      // F is independent of one world coordinate on the entire prism.
      // Neither the selected height nor either partial derivative varies
      // along that axis. Rebuild the target grid and clips with zero
      // interpolation error, even for disjoint stretches of the strip.
      const strip:Jet[]=[];
      return (i:number,x:number,y:number):Jet=>{
        const index=constantAlong==='u'?Math.floor(i/m):i%m;
        if(strip[index]){stats.reused++;return strip[index];}
        const t=constantAlong==='u'?y:x;
        const data=page(chart+':'+(Object.is(t,-0)?'-0':t),3);
        stats.bytes=bytes;
        if(!Number.isNaN(data[0])){
          stats.reused++;stats.reusedStrips!++;
          return strip[index]=[data[0],data[1],data[2]];
        }
        const result=at(x,y);
        data.set(result);stats.sampled++;
        return strip[index]=result;
      };
    }
    const cx=focus.center[(axis+1)%3],cy=focus.center[(axis+2)%3];
    const centered=Math.abs(cx)<=r&&Math.abs(cy)<=r;
    const profile=JSON.stringify([chart,r,cx,cy,sheetWidth(r,focus.unitsPerPixel),centered?null:n])+':';
    const key=profile+m;
    // Look at the resident grids of this camera profile. The most
    // recent job on this sheet may have belonged to a different view.
    const densities=new Set<number>();
    for(const id of Array.from(cache.keys()))if(id.startsWith(profile)){
      const prior=Number(id.slice(profile.length,id.indexOf(':',profile.length)));
      if(prior!==m){
        densities.add(prior);
        page(id); // Keep these candidate pages ahead of unrelated cameras.
      }
    }
    // A matching parameter fraction is only a candidate. Both chart
    // coordinates must also match bit-for-bit before reusing a jet.
    const previous=Array.from(densities,prior=>({prefix:profile+prior+':',
      indices:columns.map((_,i)=>i*(prior-1)/(m-1))}));
    const pages:Float64Array[]=[];
    let band=-1;
    return (i:number,x:number,y:number):Jet=>{
      const a=i%m,b=Math.floor(i/m),k=Math.floor(a/side);
      if(Math.floor(b/side)!==band){pages.length=0;band=Math.floor(b/side);}
      const data=pages[k]??=page(key+':'+band+':'+k),j=3*(a%side+side*(b%side));
      if(!Number.isNaN(data[j])){
        stats.reused++;return [data[j],data[j+1],data[j+2]];
      }
      data[axisOffset+a%side]=x;
      data[axisOffset+side+b%side]=y;
      stats.bytes=bytes;
      for(const {prefix,indices} of previous)if(Number.isInteger(indices[a])&&Number.isInteger(indices[b])){
        const u=indices[a],v=indices[b],atOld=3*(u%side+side*(v%side));
        const old=cache.get(prefix+Math.floor(v/side)+':'+Math.floor(u/side))?.data;
        if(old&&!Number.isNaN(old[atOld])&&Object.is(x,old[axisOffset+u%side])&&Object.is(y,old[axisOffset+side+v%side])){
          stats.reused++;
          const result:Jet=[old[atOld],old[atOld+1],old[atOld+2]];
          data.set(result,j);return result;
        }
      }
      const result=at(x,y);
      data.set(result,j);stats.sampled++;
      return result;
    };
  }
  return {points,cells,sample};
}
