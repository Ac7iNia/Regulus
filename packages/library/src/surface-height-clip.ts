import type {Equation} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {coefficient,numeric,plus,times,type Rational} from './polynomial.ts';
import {encode,negate,one,zero} from './roots.ts';
import type {surfaceGradient} from './surface-gradient.ts';

type Mesh={vertices:number[];normals:number[];indices:number[]};

// Extend the height search beyond the display box only when the two
// cutting faces have affine restrictions, checked in Q. A face zero
// is then a connected segment. On a certified stack of disjoint graphs
// it belongs to a single sheet throughout. No hidden clip loop or second
// crossing of an edge can be lost by clipping one triangle at a time.
export function heightClip(e:Equation,field:ReturnType<typeof surfaceGradient>,k:number,r:number){
  const u=(k+1)%3,v=(k+2)%3,radius=boxRadius(r);
  const walls:{a:number;b:number;c:number;z:number}[]=[];
  for(const side of [-1,1]){
    const powers=[one];
    for(let i=1;i<=e.degree;i++)powers.push(times(powers[i-1],side<0?negate(radius):radius));
    const row=new Map<number,Rational>();
    for(const {powers:q,coefficient:c} of e.terms){
      const id=q[u]+16*q[v];
      row.set(id,plus(row.get(id)??zero,times(coefficient(c),powers[q[k]])));
    }
    for(const [id,c] of row)if(c[0]&&id!==0&&id!==1&&id!==16)return;
    const [a,b,c]=[1,16,0].map(id=>numeric(encode(row.get(id)??zero)));
    if([1,16,0].some((id,i)=>row.get(id)?.[0]&&![a,b,c][i]))return;
    if(!(Math.abs(a)+Math.abs(b)+Math.abs(c)>0&&[a,b,c].every(Number.isFinite)))return;
    walls.push({a,b,c,z:side*r});
  }
  return ({vertices:p,normals:g,indices:I}:Mesh):Mesh|undefined=>{
    const vertices:number[]=[],indices:number[]=[],normals:number[]=[];
    const count=p.length/3,ids=new Int32Array(count).fill(-1),cuts=new Map<number,number>();
    const height=(i:number)=>p[3*i+k];
    function keep(i:number){
      if(ids[i]===-1){
        ids[i]=vertices.length/3;
        for(let j=0;j<3;j++){vertices.push(p[3*i+j]);normals.push(g[3*i+j]);}
      }
      return ids[i];
    }
    function cut(i:number,j:number,side:number){
      const id=2*(Math.min(i,j)*count+Math.max(i,j))+side;
      const known=cuts.get(id);
      if(known!==undefined)return known;
      if(cuts.size>=16384)return;
      const {a,b,c,z}=walls[side],val=(h:number)=>a*p[3*h+u]+b*p[3*h+v]+c;
      const t=val(i)/(val(i)-val(j));
      if(!(t>0&&t<1))return;
      const x=[0,0,0],normal:number[]=[];
      for(const d of [u,v])x[d]=p[3*i+d]+t*(p[3*j+d]-p[3*i+d]);
      x[k]=z;
      const f=field.evaluate(x[0],x[1],x[2],normal,true),len=Math.hypot(...normal);
      if(!(normal[k]*g[3*i+k]>0&&Math.abs(f/normal[k])<1e-11*r&&Number.isFinite(len)))return;
      const index=vertices.length/3;
      vertices.push(...x);normals.push(...normal.map(w=>w/len));
      cuts.set(id,index);
      return index;
    }
    for(let i=0;i<I.length;i+=3){
      const tri=[I[i],I[i+1],I[i+2]],z=tri.map(height);
      if(Math.min(...z)>=r||Math.max(...z)<=-r)continue;
      const loop:number[]=[];
      for(let j=0;j<3;j++){
        const a=tri[j],b=tri[(j+1)%3],h=height(a),l=height(b);
        if(Math.abs(h)<=r)loop.push(keep(a));
        for(const side of h<l?[0,1]:[1,0]){
          const boundary=walls[side].z;
          if(!(Math.min(h,l)<boundary&&boundary<Math.max(h,l)))continue;
          const index=cut(a,b,side);
          if(index===undefined)return;
          loop.push(index);
        }
      }
      for(let j=1;j+1<loop.length;j++){
        const [a,b,c]=[loop[0],loop[j],loop[j+1]].map(x=>3*x);
        const det=(vertices[b+u]-vertices[a+u])*(vertices[c+v]-vertices[a+v])-
          (vertices[b+v]-vertices[a+v])*(vertices[c+u]-vertices[a+u]);
        if(!(det*normals[a+k]>0))return;
        indices.push(a/3,b/3,c/3);
      }
    }
    if(indices.length)return {vertices,indices,normals};
  };
}
