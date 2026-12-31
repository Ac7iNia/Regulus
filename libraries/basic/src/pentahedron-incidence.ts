import type {DisplayVector3,ExactComplexInput,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {coefficient,compute,type Rational} from '@projective3d/library';

const triples:[number,number,number][]=[];
const carriers:number[][]=[];
for(let i=0;i<5;i++)for(let j=i+1;j<5;j++)for(let k=j+1;k<5;k++)triples.push([i,j,k]);
for(let i=0;i<5;i++)for(let j=i+1;j<5;j++)
  carriers.push(triples.flatMap((t,k)=>t.includes(i)&&t.includes(j)?[k]:[]));

type Vertex={coordinates:HomogeneousInput;location:'finite'|'at-infinity';reality:'real'|'non-real'};

// Membership on a projective edge is incidence with the two opposite
// faces. This also works for ideal points and points beyond the segment.
export function completePentahedron(points:readonly HomogeneousInput[],kernel:KernelPort){
  const [a,b,c,d,e,f,g]=points;
  compute(kernel,{protocolVersion:1,op:'tetrahedron',points:[a,b,c,d]});
  const through=(x:HomogeneousInput,y:HomogeneousInput,z:HomogeneousInput)=>
    (compute(kernel,{protocolVersion:1,op:'plane-through',points:[x,y,z]}) as {coordinates:HomogeneousInput}).coordinates;
  const faces=[through(b,c,d),through(a,c,d),through(a,b,d),through(a,b,c)];
  const on=(point:HomogeneousInput,plane:HomogeneousInput)=>compute(kernel,{protocolVersion:1,op:'incident',point,plane});
  const cuts=[e,f,g].map(point=>{
    const pair=faces.flatMap((plane,i)=>on(point,plane)?[i]:[]);
    if(pair.length>2)throw new RangeError('截点不能与辅助四面体的顶点重合');
    if(pair.length!==2)throw new RangeError('截点须在辅助四面体的棱或其延长线上');
    return pair;
  });
  const cutIndices=cuts.map(([i,j])=>triples.findIndex(([x,y,z])=>x===i&&y===j&&z===4));
  if(new Set(cutIndices).size!==3)throw new RangeError('三个截点须分别位于三条不同的棱上');
  if(cuts[0].some(i=>cuts.every(edge=>edge.includes(i))))
    throw new RangeError('三条棱不能同属辅助四面体的一个面');
  const section=through(e,f,g);
  if([a,b,c,d].some(p=>on(p,section)))throw new RangeError('截平面经过原顶点, 五面体的四面共点');
  const original=faces.map((_,i)=>triples.findIndex(t=>!t.includes(4)&&!t.includes(i)));
  return {planeFamily:[...faces,section],sourceIndices:[...original,...cutIndices]};
}

export function pentahedronIncidence(planes:readonly HomogeneousInput[],kernel:KernelPort){
  if(planes.length!==5)throw new RangeError('五面体需要五个平面');
  const vertices=triples.map(([i,j,k])=>{
    const r=kernel.evaluate({protocolVersion:1,op:'meet-planes',planes:[planes[i],planes[j],planes[k]]});
    if(r.status==='non-unique'||r.status==='undefined')throw new RangeError('五面体的三面没有唯一交点');
    if(r.status!=='exact')throw new Error('无法在同一精确数域中求五面体的顶点');
    const vertex=r.value as Vertex;
    // Test each four-plane subset once, including intersections at infinity.
    for(let l=k+1;l<5;l++){
      const test=kernel.evaluate({protocolVersion:1,op:'incident',plane:planes[l],point:vertex.coordinates});
      if(test.status!=='exact')throw new Error('无法确认五面体的顶点互异');
      if(test.value)throw new RangeError('五面体的四面共点');
    }
    return vertex;
  });
  const points=vertices.map(v=>v.coordinates);
  const finite=vertices.map(vertex=>vertex.location==='finite'&&vertex.reality==='real');
  const edges=carriers.map(ids=>{
    // Neither an ideal nor a nonreal crossing separates two finite real
    // vertices. Keep their adjacency independent of the face numbering.
    if(ids.some(i=>!finite[i]))return ids.toSorted((a,b)=>Number(finite[b])-Number(finite[a]));
    // The third plane of each candidate meets the carrier only there.
    // Exactly one candidate lies on the closed segment joining the others.
    for(const b of ids){
      const [a,c]=ids.filter(i=>i!==b);
      const other=triples[b].find(k=>!triples[a].includes(k))!;
      const r=kernel.evaluate({protocolVersion:1,op:'construct',tool:'IntersectLinePlane',
        extent:'segment',lines:[[points[a],points[c]]],planes:[planes[other]]});
      if(r.status==='exact')return [a,b,c];
    }
    throw new Error('无法确定五面体交线上的顶点次序');
  });
  return {points,edges,finite};
}

// The four lines of a face admit three cyclic orders of length four and
// four of length three, up to rotation and reversal. A bounded cell uses
// each line at most once, with no intervening crossing on any side.
const cycles=[[0,1,2,3],[0,1,3,2],[0,2,1,3],[0,1,2],[0,1,3],[0,2,3],[1,2,3]];
export function boundedContours(edges:readonly (readonly number[])[],finite:readonly boolean[],face:number):number[][]{
  const lines=edges.filter(edge=>edge.every(i=>triples[i].includes(face)));
  const contours:number[][]=[];
  for(const order of cycles){
    const n=order.length;
    const corners=order.map((line,i)=>lines[line].find(k=>lines[order[(i+1)%n]].includes(k))!);
    if(corners.some(k=>!finite[k]))continue;
    if(order.some((line,i)=>{
      const edge=lines[line];
      return Math.abs(edge.indexOf(corners[(i+n-1)%n])-edge.indexOf(corners[i]))!==1;
    }))continue;
    // All surviving cells are convex. Orient adjacent cells oppositely
    // along their shared side before triangulating the display patches.
    if(corners.some((a,i)=>contours.some(t=>t.includes(a)&&t[(t.indexOf(a)+1)%t.length]===corners[(i+1)%n])))
      corners.reverse();
    contours.push(corners);
  }
  return contours;
}
export function pentahedronPatches(vertices:readonly (DisplayVector3|null)[],edges:readonly (readonly number[])[]):number[][][]{
  const visible=vertices.map(Boolean);
  return Array.from({length:5},(_,face)=>{
    const triangles:number[][]=[];
    for(const corners of boundedContours(edges,visible,face)){
      const n=corners.length;
      for(let i=2;i<n;i++)triangles.push([corners[0],corners[i-1],corners[i]]);
    }
    return triangles;
  });
}

// Preview only. Different isolated roots may exceed the joint field budget.
// Enclose each coefficient independently on a 96-bit fractional grid.
type Box=readonly [bigint,bigint];
const bits=96n,scale=1n<<bits;
const floor=(a:bigint,d:bigint)=>a<0n?(a-d+1n)/d:a/d;
const bounds=([n,d]:Rational):Box=>[floor(n*scale,d),-floor(-n*scale,d)];
const add=([a,b]:Box,[c,d]:Box):Box=>[a+c,b+d];
const neg=([a,b]:Box):Box=>[-b,-a];
function mul([a,b]:Box,[c,d]:Box):Box{
  const xs=[a*c,a*d,b*c,b*d];
  const lo=xs.reduce((x,y)=>x<y?x:y),hi=xs.reduce((x,y)=>x>y?x:y);
  return [lo>>bits,-((-hi)>>bits)];
}
function refine(f:Rational[],a:Rational,b:Rational):Box{
  // Integer Horner evaluation at n/d avoids repeated rational reductions.
  const common=f.reduce((v,q)=>v*q[1],1n);
  const p=f.map(([n,d])=>n*(common/d));
  let lo=a[0]*b[1],hi=b[0]*a[1],d=a[1]*b[1];
  function evaluate(n:bigint){
    let v=0n,power=1n;
    for(let i=p.length-1;i>=0;i--){v=v*n+p[i]*power;power*=d;}
    return v;
  }
  const negative=evaluate(lo)<0n;
  for(let i=0;i<96&&(hi-lo)*scale>d;i++){
    const mid=lo+hi;
    lo*=2n;hi*=2n;d*=2n;
    const n=evaluate(mid);
    if(!n){lo=hi=mid;break;}
    if((n<0n)===negative)lo=mid;else hi=mid;
  }
  return [floor(lo*scale,d),-floor(-hi*scale,d)];
}
function enclosePlanes(planes:readonly HomogeneousInput[],kernel:KernelPort){
  const roots=new Map<string,Box>();
  function enclose(x:ExactComplexInput):Box{
    if(typeof x!=='string'&&x[1]!=='0')throw new Error('预览只支持实平面');
    // The kernel validates uniqueness of the isolated real embedding first.
    const r=kernel.evaluate({protocolVersion:1,op:'real',source:typeof x==='string'?x:x[0]});
    if(r.status!=='exact')throw new Error('无法验证实系数');
    const s=(r.value as {exact:string}).exact;
    if(!s.startsWith('alg('))return bounds(coefficient(s));
    const parts=s.slice(4,-1).split(';');
    if(parts.length!==4)throw new Error('预览只支持单个孤立根');
    const [f,a,b,map]=parts,key=parts.slice(0,3).join(';');
    let root=roots.get(key);
    if(!root){
      root=refine(f.split(',').map(coefficient),coefficient(a),coefficient(b));
      roots.set(key,root);
    }
    return map.split(',').map(coefficient).reduceRight<Box>((acc,c)=>add(mul(acc,root),bounds(c)),[0n,0n]);
  }
  return planes.map(p=>p.map(enclose));
}

function vertexBox(a:Box[],b:Box[],c:Box[]){
  const minor=(i:number,j:number)=>add(mul(b[i],c[j]),neg(mul(b[j],c[i])));
  const det=(i:number,j:number,k:number)=>add(add(mul(a[i],minor(j,k)),mul(a[j],minor(k,i))),mul(a[k],minor(i,j)));
  const w=det(0,1,2);
  if(w[0]<=0n&&w[1]>=0n)throw new Error('无法确认有限顶点');
  // Solve the three affine equations by Cramer's rule. Divide by a
  // positive denominator interval to keep both endpoint roundings outward.
  const [lo,hi]=w[0]>0n?w:neg(w);
  return [det(3,1,2),det(0,3,2),det(0,1,3)].map((v):Box=>{
    const [x,y]=w[0]>0n?neg(v):v;
    return [floor(x*scale,x<0n?lo:hi),-floor(-y*scale,y>0n?lo:hi)];
  });
}

export function pentahedronPreview(planes:readonly HomogeneousInput[],kernel:KernelPort):
  {vertices:(DisplayVector3|null)[];edges:number[][]}|undefined{
  if(planes.length!==5)return;
  try{
    const rows=enclosePlanes(planes,kernel);
    const boxes=triples.map(([a,b,c])=>vertexBox(rows[a],rows[b],rows[c]));
    function display([a,b]:Box){
      const mid=Number(a+b)/Number(2n*scale);
      if(!Number.isFinite(mid)||Number(b-a)/Number(scale)>1e-12*Math.max(1,Math.abs(mid)))
        throw new Error('顶点区间过宽');
      return mid;
    }
    const vertices=boxes.map(([x,y,z]):DisplayVector3=>[display(x),display(y),display(z)]);
    const edges=carriers.map(ids=>{
      for(let k=0;k<3;k++){
        const [a,b,c]=ids.toSorted((i,j)=>vertices[i][k]-vertices[j][k]);
        if(vertices[a][k]<vertices[b][k]&&vertices[b][k]<vertices[c][k]&&
          boxes[a][k][1]<boxes[b][k][0]&&boxes[b][k][1]<boxes[c][k][0])return [a,b,c];
      }
      throw new Error('无法分离交线上的三个顶点');
    });
    return {vertices,edges};
  }catch{return undefined;}
}
