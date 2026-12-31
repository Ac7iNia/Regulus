import type {SurfaceSection} from '@projective3d/contracts';
import {groupSegments} from './contour.ts';
import {sampler} from './homogeneous-map.ts';
import {parameterGrid} from './parameter-bounds.ts';
import {parameterOval,sectionPieces} from './section-pieces.ts';

// Work in the parameter chart. Adjacent triangles share edge identifiers,
// even when the map sends different parameter branches to the same point.
export function sectionPreview(section:SurfaceSection,n=80){
  const stride=n+1;
  const grid=parameterGrid(section.world[3],section.realPlotRanges,n);
  const map=section.world.map(sampler);
  const vertices:number[]=[],indices:number[]=[];
  function point(u:number,v:number){
    const [X,Y,Z,W]=map.map(sample=>sample(u,v));
    const p=[X/W,Y/W,Z/W];
    if(!Number.isFinite(W)||!p.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e8))return -1;
    const index=vertices.length/3;
    vertices.push(...p);
    return index;
  }
  function segment(p:number,q:number){
    if(p>=0&&q>=0&&[0,1,2].some(k=>vertices[3*p+k]!==vertices[3*q+k]))indices.push(p,q);
  }
  for(const poly of sectionPieces(section.polynomial)){
    const oval=parameterOval(poly,grid);
    if(oval){
      const count=2*n,ids=Array.from({length:count},(_,i)=>point(...oval(2*Math.PI*i/count)));
      for(let i=0;i<count;i++)segment(ids[i],ids[(i+1)%count]);
    }else trace(poly);
  }
  const parts=groupSegments(indices,vertices.length/3);
  if(!indices.length)throw new Error('当前区域未采到交线, 请调整显示范围或提高精度');
  return {vertices,indices,normals:[],parts};

  function trace(poly:SurfaceSection['polynomial']){
    const signs=grid.signs(poly);
    const f=sampler(poly);
    const cached=new Map<string,number>();
    function vertex(a:number,b=a):number{
      const key=Math.min(a,b)+':'+Math.max(a,b);
      const known=cached.get(key);
      if(known!==undefined)return known;
      let u=grid.u[Math.floor(a/stride)],v=grid.v[a%stride];
      if(a!==b){
        let x=grid.u[Math.floor(b/stride)],y=grid.v[b%stride];
        for(let k=0;k<36;k++){
          const s=(u+x)/2,t=(v+y)/2,value=f(s,t);
          if(!Number.isFinite(value))throw new Error('参数域方程超出显示范围');
          if(!value){u=x=s;v=y=t;break;}
          if(Math.sign(value)===signs[a]){u=s;v=t;}else{x=s;y=t;}
        }
        u=(u+x)/2;v=(v+y)/2;
      }
      const index=point(u,v);
      cached.set(key,index);
      return index;
    }
    function triangle(a:number,b:number,c:number){
      if(signs[a]===signs[b]&&signs[a]===signs[c])return;
      const hits:number[]=[];
      function edge(i:number,j:number){
        if(!signs[i])hits.push(vertex(i));
        else if(signs[i]*signs[j]<0)hits.push(vertex(i,j));
      }
      edge(a,b);edge(b,c);edge(c,a);
      if(hits.length===2)segment(hits[0],hits[1]);
    }
    for(let i=0;i<n;i++)for(let j=0;j<n;j++){
      const a=i*stride+j,b=a+stride;
      if(signs[a]===signs[b]&&signs[a]===signs[a+1]&&signs[a]===signs[b+1])continue;
      // No connections through a chart pole or a base point, even for even powers.
      if(!grid.finite(i,j))continue;
      triangle(a,b,a+1);triangle(a+1,b,b+1);
    }
  }
}
