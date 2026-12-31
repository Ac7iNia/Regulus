import type {Equation,SampledMap} from '@projective3d/contracts';

// Restrict the display equation to the actual plane, eliminating the largest
// normal coordinate. The two exact world equations remain available for CAD.
export function planeContour(preview:number[],equation:Equation,radius:number,resolution:number):SampledMap{
  const n=resolution|1,normal=preview.slice(0,3);
  const k=normal.reduce((best,x,i)=>Math.abs(x)>Math.abs(normal[best])?i:best,0);
  const a=(k+1)%3,b=(k+2)%3;
  if(!normal[k])throw new Error('无法取得有限平面');
  const scale=Math.max(...preview.slice(4).map(Math.abs));
  if(!scale)throw new Error('当前精度不能显示该三次式');
  // The default grid visits 51,076 points, but only a small fraction of
  // its edges cross the curve. Keep one vertex and one homogeneous scratch
  // vector, and reconstruct only the endpoints of those crossing edges.
  const coefficients=Float64Array.from(preview.slice(4),value=>value/scale);
  const vars=Uint8Array.from(equation.terms.flatMap(({powers})=>
    powers.flatMap((power,i)=>Array<number>(power).fill(i))));
  const point=new Float64Array([0,0,0,1]);
  function field(){
    let y=0;
    for(let i=0,j=0;i<coefficients.length;i++,j+=3)
      y+=coefficients[i]*point[vars[j]]*point[vars[j+1]]*point[vars[j+2]];
    return y;
  }
  const coordinates=Float64Array.from({length:n+1},(_,i)=>radius*(2*i/n-1));
  const heights=new Float64Array((n+1)*(n+1)),vertices:number[]=[],indices:number[]=[];
  function at(i:number,j:number){
    const u=coordinates[i],v=coordinates[j];
    point[a]=u;point[b]=v;
    point[k]=-(preview[3]+normal[a]*u+normal[b]*v)/normal[k];
  }
  for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){
    at(i,j);heights[j*(n+1)+i]=field();
  }
  const crossings=new Map<number,number>();
  function root(i:number,j:number){
    const key=Math.min(i,j)*heights.length+Math.max(i,j);
    const previous=crossings.get(key);if(previous!==undefined)return previous;
    at(i%(n+1),Math.floor(i/(n+1)));
    if(heights[i]!==0){
      const x=point[0],y=point[1],z=point[2];
      at(j%(n+1),Math.floor(j/(n+1)));
      if(heights[j]!==0){
        const dx=point[0]-x,dy=point[1]-y,dz=point[2]-z;
        const negative=heights[i]<0;
        let lo=0,hi=1;
        for(let s=0;s<21;s++){
          const t=(lo+hi)/2;
          point[0]=x+t*dx;point[1]=y+t*dy;point[2]=z+t*dz;
          if((field()<0)===negative)lo=t;else hi=t;
        }
        const t=(lo+hi)/2;
        point[0]=x+t*dx;point[1]=y+t*dy;point[2]=z+t*dz;
      }
    }
    const id=vertices.length/3;
    vertices.push(point[0],point[1],point[2]);crossings.set(key,id);return id;
  }
  function triangle(i:number,j:number,l:number){
    const u=heights[i]<0,v=heights[j]<0,w=heights[l]<0;
    if(u===v&&v===w)return;
    const first=u===v?l:v===w?i:j;
    const s=root(first,first===i?j:i),t=root(first,first===l?j:l);
    const x=vertices[s*3+k],y=vertices[t*3+k];
    if(Math.min(x,y)>radius||Math.max(x,y)<-radius)return;
    if(Math.abs(x)>radius||Math.abs(y)>radius){
      const alpha=((Math.abs(x)>radius?Math.sign(x):Math.sign(y))*radius-x)/(y-x);
      const id=vertices.length/3;
      for(let axis=0;axis<3;axis++)vertices.push(vertices[s*3+axis]*(1-alpha)+vertices[t*3+axis]*alpha);
      indices.push(Math.abs(x)>radius?id:s,Math.abs(y)>radius?id:t);
    }else indices.push(s,t);
  }
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const p=j*(n+1)+i;
    const negative=heights[p]<0;
    if((heights[p+1]<0)===negative&&(heights[p+n+1]<0)===negative&&(heights[p+n+2]<0)===negative)continue;
    triangle(p,p+1,p+n+2);triangle(p,p+n+1,p+n+2);
  }
  if(!indices.length)throw new Error('当前显示范围内未取得曲线, 可增大显示半径');
  return {vertices,indices,normals:[]};
}
