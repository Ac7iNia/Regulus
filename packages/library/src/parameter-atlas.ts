import type {SampledMap} from '@projective3d/contracts';

type Seam={key:string;opposite?:string};

// Use only referenced vertices. An invalid endpoint next to a pole never
// provides either an index or a position to another chart.
export function parameterAtlas(){
  const vertices:number[]=[],indices:number[]=[];
  const boundary=new Map<string,number>();
  let limited=false;
  function append(mesh:SampledMap&{limited?:boolean},seam:(k:number)=>Seam|undefined,stride:number,reverse:boolean){
    limited||=!!mesh.limited;
    const local=new Int32Array(mesh.vertices.length/3).fill(-1);
    function vertex(i:number){
      if(local[i]>=0)return local[i];
      const id=seam(i);
      const shared=id&&boundary.get(id.key);
      if(shared!==undefined)return local[i]=shared;
      const k=vertices.length/3;
      const twin=id?.opposite===undefined?undefined:boundary.get(id.opposite);
      const source=twin!==undefined?vertices:mesh.vertices;
      const start=3*(twin??i);
      vertices.push(source[start],source[start+1],source[start+2]);
      if(id)boundary.set(id.key,k);
      return local[i]=k;
    }
    for(let i=0;i<mesh.indices.length;i+=stride){
      const a=vertex(mesh.indices[i]),b=vertex(mesh.indices[i+1]);
      if(reverse)indices.push(b,a);else indices.push(a,b);
      if(stride===3)indices.push(vertex(mesh.indices[i+2]));
    }
  }
  function finish(){
    if(!indices.length)throw new Error('射影参数域内未采到有限片');
    return {vertices,indices,normals:[],...limited&&{limited}};
  }
  return {append,finish};
}

// The integer numerator in a maximal-coordinate chart is an exact
// parameter key, independent of floating cancellation or self-intersections.
// RP² is nonorientable. On antipodal transitions, match positions exactly
// but split the normal buffers so opposite normals are never averaged.
export function projectiveSeam(pivot:number,surface:boolean,n:number){
  return (k:number):Seam|undefined=>{
    if(!surface){
      if(k!==0&&k!==n)return;
      return {key:k===0?'negative':'positive'};
    }
    const i=Math.floor(k/(n+1)),j=k%(n+1);
    if(i>n||i!==0&&i!==n&&j!==0&&j!==n)return;
    const coordinates=[2*i-n,2*j-n];
    coordinates.splice(pivot,0,n);
    return {key:coordinates.join(),opposite:coordinates.map(x=>-x).join()};
  };
}

// Each RP¹ has its own antipodal identification. On either coordinate
// seam both representatives give the same signed endpoint ±1.
export function productSeam(reciprocalU:boolean,reciprocalV:boolean,n:number,twist=false){
  const axis=(i:number,inverse:boolean)=>i===0||i===n?String(i):(inverse?'r':'a')+i;
  return (k:number):Seam|undefined=>{
    const i=Math.floor(k/(n+1)),j=k%(n+1);
    if(i>n||i!==0&&i!==n&&j!==0&&j!==n)return;
    if(twist&&reciprocalU&&i===0){
      const opposite='0,'+axis(n-j,reciprocalV);
      return {key:'reverse:'+opposite,opposite};
    }
    return {key:axis(i,reciprocalU)+','+axis(j,reciprocalV)};
  };
}
