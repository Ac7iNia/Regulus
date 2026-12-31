import type {ellipsoidChart} from './quadric-chart.ts';
import {gridDepth} from './adaptive-grid.ts';

type Chart=NonNullable<ReturnType<typeof ellipsoidChart>>;
const cross=(a:number[],b:number[])=>[
  a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0],
];

// A long thin component can stop grid refinement before a single lattice
// point reaches its interior. Use the completed square itself as a local
// chart only when the whole component fits in the display box.
export function thinEllipsoid({bounds,vectors,sign}:Chart,radius:number,n:number,force=false){
  if(bounds.some(({center,extent})=>Math.abs(center)+extent>=radius))return;
  const scale=Math.max(...vectors.map(v=>Math.hypot(...v)));
  if(!scale)return;
  const [a,b,c]=vectors.map(v=>v.map(x=>x/scale));
  const ab=cross(a,b),cofactor=c?[cross(b,c),cross(c,a),ab]:[];
  const det=c?ab.reduce((s,x,j)=>s+x*c[j],0):Math.hypot(...ab);
  // Estimate the smallest altitude of the transformed coordinate frame.
  // This selects a preview strategy only. Rank was checked over Q.
  const altitude=c?Math.abs(det)/Math.max(...cofactor.map(v=>Math.hypot(...v))):det;
  // Below the central grid's target width, retain local grid refinement
  // for well-conditioned components instead of allocating a full ring.
  if((c||scale<4/n)&&!force&&altitude>=Math.max(4/n,4*radius/(n*scale*2**gridDepth(n))))return;
  const precision=Number.EPSILON*32*Math.max(scale,...bounds.map(b=>Math.abs(b.center)));
  if(!(altitude*scale>precision))throw new Error('椭球或截线过薄, 超出显示精度');
  const vertices:number[]=[],normals:number[]=[];
  const orientation=sign*Math.sign(det);
  function point(u:number[]){
    const index=vertices.length/3;
    const component=(columns:number[][],j:number)=>u.reduce((s,x,i)=>s+x*columns[i][j],0);
    for(let j=0;j<3;j++)vertices.push(bounds[j].center+component(vectors,j));
    if(c){
      const normal=[0,1,2].map(j=>component(cofactor,j)),length=Math.hypot(...normal);
      for(const x of normal)normals.push(orientation*x/length);
    }
    return index;
  }
  if(!c)return {vertices,normals,...adaptiveRing(n,scale,vertices,point)};
  return {vertices,normals,...unitShell(n,false,orientation,point)};
}

// A radial chart already proves the existence of one point per angle.
// Preserve the seam by index. Probe the actual arc, using the chart's
// stable evaluation even for a tiny translated oval. This is an estimate,
// not a proof of the maximum deviation on the angular interval.
export function adaptiveRing(n:number,scale:number,vertices:number[],point:(u:number[])=>number){
  const count=8*n,indices:number[]=[];
  const tolerance=3.5e-5*Math.min(1,scale)*(36/n)**2;
  const at=(t:number)=>point([Math.cos(t),Math.sin(t)]);
  function arc(i:number,j:number,a:number,b:number,depth:number){
    const t=(a+b)/2,k=at(t);
    const delta=(d:number)=>vertices[3*k+d]-(vertices[3*i+d]+vertices[3*j+d])/2;
    const error=Math.hypot(delta(0),delta(1),delta(2));
    if(error>tolerance&&depth<8&&vertices.length<3*128*n){
      arc(i,k,a,t,depth+1);
      arc(k,j,t,b,depth+1);
    }else{
      vertices.length=3*k;
      indices.push(i,j);
    }
  }
  const first=at(0);
  let i=first;
  for(let s=1;s<=count;s++){
    const b=2*Math.PI*s/count,j=s===count?first:at(b);
    arc(i,j,2*Math.PI*(s-1)/count,b,0);
    i=j;
  }
  return {indices,parts:[{start:0,count:indices.length}]};
}

// The radial charts of ellipsoids and positive even forms use the same
// directions and connectivity. Their vertex positions and normals differ.
const shells=new Map<string,ReturnType<typeof shellTemplate>>();
export function unitShell(n:number,curve:boolean,orientation:number,point:(u:number[])=>number){
  const key=[n,curve,orientation>0].join();
  let shell=shells.get(key);
  if(!shell){
    shell=shellTemplate(n,curve,orientation);
    if(shells.size>=3)shells.delete(shells.keys().next().value!);
    if(n<=108)shells.set(key,shell);
  }
  for(const direction of shell.directions)point(direction);
  // Combining disjoint components appends to the first mesh in place.
  const indices=shell.indices.slice();
  return {indices,parts:curve?[{start:0,count:indices.length}]:undefined};
}
function shellTemplate(n:number,curve:boolean,orientation:number){
  const indices:number[]=[],directions:number[][]=[];
  if(curve){
    const count=4*n;
    for(let i=0;i<count;i++){
      const theta=2*Math.PI*i/count;
      directions.push([Math.cos(theta),Math.sin(theta)]);
      indices.push(i,(i+1)%count);
    }
    return {indices,directions};
  }
  // A shared integer cube lattice identifies seams, even if two distinct
  // world points are closer than an arbitrary welding tolerance.
  const m=Math.ceil(n/2),seen=new Map<number,number>();
  for(let axis=0;axis<3;axis++)for(const side of [-1,1]){
    const row:number[]=[];
    for(let i=0;i<=m;i++){
      let prev=-1,diag=-1;
      for(let j=0;j<=m;j++){
        const q=[0,0,0];
        q[axis]=side*m;q[(axis+1)%3]=2*i-m;q[(axis+2)%3]=2*j-m;
        const span=2*m+1,key=(q[0]*span+q[1])*span+q[2];
        let k=seen.get(key);
        if(k===undefined){
          const r=Math.hypot(...q);
          k=directions.push(q.map(x=>x/r))-1;
          seen.set(key,k);
        }
        const up=row[j];
        if(i&&j){
          if(side*orientation>0)indices.push(diag,prev,k,diag,k,up);
          else indices.push(diag,k,prev,diag,up,k);
        }
        diag=up;prev=k;row[j]=k;
      }
    }
  }
  return {indices,directions};
}
