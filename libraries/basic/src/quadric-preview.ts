/** Floating display cache only. No existence, rank, reality or topology claim. */
export function sampleQuadric(c:readonly number[],bounds=6,resolution=24){
  const vertices:number[]=[];const normals:number[]=[];
  const field=(p:number[])=>c[0]*p[0]**2+c[1]*p[1]**2+c[2]*p[2]**2+c[3]+c[4]*p[0]*p[1]+c[5]*p[0]*p[2]+c[6]*p[0]+c[7]*p[1]*p[2]+c[8]*p[1]+c[9]*p[2];
  const gradient=(p:number[])=>[2*c[0]*p[0]+c[4]*p[1]+c[5]*p[2]+c[6],2*c[1]*p[1]+c[4]*p[0]+c[7]*p[2]+c[8],2*c[2]*p[2]+c[5]*p[0]+c[7]*p[1]+c[9]];
  function triangle(a:number[],b:number[],d:number[]){
    const u=b.map((v,i)=>v-a[i]),v=d.map((v,i)=>v-a[i]);const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    if(Math.hypot(...n)<1e-14)return;
    const center=a.map((v,i)=>(v+b[i]+d[i])/3),g=gradient(center);
    if(n.reduce((s,v,i)=>s+v*g[i],0)<0)[b,d]=[d,b];
    for(const p of [a,b,d]){vertices.push(...p);const grad=gradient(p);const length=Math.hypot(...grad);normals.push(...grad.map(v=>length?v/length:0));}
  }
  const corners=[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
  const tetrahedra=[[0,1,2,6],[0,2,3,6],[0,3,7,6],[0,7,4,6],[0,4,5,6],[0,5,1,6]];
  const step=2*bounds/resolution;
  for(let x=0;x<resolution;x++)for(let y=0;y<resolution;y++)for(let z=0;z<resolution;z++){
    const positions=corners.map(p=>[-bounds+(x+p[0])*step,-bounds+(y+p[1])*step,-bounds+(z+p[2])*step]);
    const values=positions.map(field);
    for(const tetra of tetrahedra){const inside=tetra.filter(i=>values[i]<0),outside=tetra.filter(i=>values[i]>=0);if(!inside.length||!outside.length)continue;
      const intersect=(i:number,j:number)=>positions[i].map((v,k)=>v+(positions[j][k]-v)*values[i]/(values[i]-values[j]));
      if(inside.length===1)triangle(...outside.map(j=>intersect(inside[0],j)) as [number[],number[],number[]]);
      else if(outside.length===1)triangle(...inside.map(i=>intersect(i,outside[0])) as [number[],number[],number[]]);
      else{const[a,b]=inside,[d,e]=outside;const ad=intersect(a,d),ae=intersect(a,e),bd=intersect(b,d),be=intersect(b,e);triangle(ad,ae,bd);triangle(ae,be,bd);}
    }
  }
  return {vertices,normals,bounds,resolution};
}
