import type {ExactComplexInput,GeometryValue} from '@projective3d/contracts';
import {rationalScalar} from './coordinate-frame.ts';
import {acceptsValue} from './numeric/certificate.ts';
import {fraction,gcd,plus,times,type Rational} from './polynomial.ts';
import {difference,divide,encode,one,zero} from './roots.ts';

export interface SelectionRelation {
  readonly id:string;
  readonly label:string;
  readonly state:'yes'|'no'|'value'|'unknown'|'degenerate';
  readonly value?:string;
  readonly reason?:string;
}
const tetraLabels={
  regular:'正四面体',equifacial:'等面四面体',trirectangular:'三直角四面体',orthocentric:'垂心四面体',isodynamic:'等力四面体',
};
type TetraId=keyof typeof tetraLabels;
const tetraIds=Object.keys(tetraLabels) as TetraId[];
const labels={
  ...tetraLabels,
  lineRegulus:'同属 Regulus',lineCongruence:'同属线性线汇',
  lineCoplanar:'共面',lineOrthogonal:'方向正交',lineAngle:'夹角',concurrent:'共点',
  collinear:'共线',pointCoplanar:'共面',signedVolume:'有向体积',crossRatio:'交比',cospherical:'共球',
  sphereOrthogonal:'正交',sphereTangent:'相切',
};
type Id=keyof typeof labels;
const criteria:Partial<Record<Id,string>>={
  regular:'六棱等长',equifacial:'三对对棱各自等长',trirectangular:'存在三条邻棱两两垂直的顶点',
  orthocentric:'三组对棱的长度平方和相等',isodynamic:'三组对棱的长度乘积相等',
  lineRegulus:'载线的 Plücker 张成秩和 Klein 限制型秩均为 3',
  lineCongruence:'载线的 Plücker 张成秩和 Klein 限制型秩均为 4',
};
type Row=bigint[];
class Degenerate extends Error {}
function unavailable(id:Id,error:unknown):SelectionRelation{
  return {id,label:labels[id],state:error instanceof Degenerate?'degenerate':'unknown',
    reason:error instanceof Error?error.message:'缺少精确数据'};
}
function read(x?:ExactComplexInput){
  if(x===undefined)throw new Error('缺少精确数据');
  if((typeof x==='string'?x.length:x[0].length+x[1].length)>128)throw new Error('超出即时判定预算');
  try{
    const q=rationalScalar(x);
    if(q[1]>0n)return q;
  }catch{/* Nonrational exact inputs cannot be rounded into this predicate. */}
  throw new Error('需要有理实数');
}

// Clear denominators once. Integer rows also make equality independent of
// homogeneous scale. At most six bounded components and five pivot steps.
function primitive(v:Row){
  const first=v.find(Boolean);
  if(!first)throw new Degenerate('齐次坐标为零');
  const scale=v.reduce(gcd,0n)*(first<0n?-1n:1n);
  return v.map(x=>x/scale);
}
function integerRow(q:Rational[]){
  const d=q.reduce((l,[,b])=>l/gcd(l,b)*b,1n);
  return primitive(q.map(([a,b])=>a*(d/b)));
}
function row(data?:readonly ExactComplexInput[],size=4){
  if(data?.length!==size)throw new Error('缺少精确坐标');
  return integerRow(data.map(x=>read(x)));
}
const same=(a:Row,b:Row)=>a.every((x,i)=>x===b[i]);
function distinct(rows:Row[]){
  if(rows.some((r,i)=>rows.some((s,j)=>j<i&&same(r,s))))throw new Degenerate('输入重合');
}
const minor=(a:Row,b:Row,i:number,j:number)=>a[i]*b[j]-a[j]*b[i];
const dot=(a:Row,b:Row)=>a.reduce((s,x,i)=>s+x*b[i],0n);
const pairs=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];
const angles=new Map([['1','0°'],['3/4','30°'],['1/2','45°'],['1/4','60°'],['0','90°']]);
function line(value:GeometryValue){
  if(value.plucker){
    const p=row(value.plucker,6),[a,b,c,d,e,f]=p;
    if(a*f-b*e+c*d)throw new Degenerate('直线不满足 Klein 方程');
    return p;
  }
  const basis=value.realPatch??value.points;
  const a=row(basis[0]),b=row(basis[1]);
  return primitive(pairs.map(([i,j])=>minor(a,b,i,j)));
}

// Bareiss elimination with skipped columns. The last pivot gives the
// determinant on square full-rank input. Keep pivot columns for consistency
// checks on rectangular systems.
function eliminate(rows:Row[]){
  const m=rows.map(r=>r.slice()),n=m[0].length,pivots:number[]=[];
  let divisor=1n,sign=1n;
  for(let j=0;j<n;j++){
    const k=pivots.length,index=m.findIndex((r,i)=>i>=k&&r[j]!==0n);
    if(index<0)continue;
    if(k!==index){[m[k],m[index]]=[m[index],m[k]];sign=-sign;}
    for(let i=k+1;i<m.length;i++)for(let t=j+1;t<n;t++)
      m[i][t]=(m[k][j]*m[i][t]-m[i][j]*m[k][t])/divisor;
    divisor=m[k][j];
    pivots.push(j);
  }
  return {pivots,det:pivots.length===n&&n===m.length?sign*divisor:0n};
}

const polar=([a,b,c,d,e,f]:Row)=>[f,-e,d,c,-b,a];
function family(rows:Row[]){
  const rank=eliminate(rows).pivots.length;
  return (id:Id)=>{
    const target=id==='lineRegulus'?3:4;
    if(rank>target)return false;
    if(rank<target)throw new Degenerate('载线不足以唯一确定该直线族');
    // The rows need not be a basis. Pulling back the restricted Klein
    // form along a surjection leaves its rank unchanged.
    const gram=rows.map(polar).map(p=>rows.map(q=>dot(p,q)));
    if(eliminate(gram).pivots.length<rank)throw new Degenerate('Klein 限制型退化');
    return true;
  };
}

function lines(rows:Row[],id:Id){
  if(id==='concurrent'){
    // x wedge L = 0 for each line. Rank < 4 admits a common projective
    // point, including the ideal point of three parallel lines.
    const m=rows.flatMap(([a,b,c,d,e,f])=>[[d,-b,a,0n],[e,-c,0n,a],[f,0n,-c,b],[0n,f,-e,d]]);
    return eliminate(m).pivots.length<4;
  }
  const [[,,c,,e,f],q]=rows;
  if(id==='lineCoplanar')return dot(polar(rows[0]),q)===0n;
  const u=[c,e,f],v=[q[2],q[4],q[5]],den=dot(u,u)*dot(v,v);
  if(!den)throw new Degenerate('无穷远直线没有仿射方向');
  const num=dot(u,v)**2n;
  if(id==='lineOrthogonal')return num===0n;
  const square=encode(fraction(num,den));
  return angles.get(square)??'arccos(√('+square+'))';
}

function tetrahedron(rows:Row[],det:bigint){
  if(!det)throw new Degenerate('四面体顶点共面');
  const scale=rows.reduce((s,r)=>s*r[3],1n);
  if(!scale)throw new Degenerate('四面体要求有限顶点');
  // The same affine scale for all vertices preserves every test below.
  // Finite, independent real vertices guarantee positive edge lengths.
  const xyz=rows.map(r=>r.slice(0,3).map(x=>x*(scale/r[3])));
  const edge=rows.map(()=>rows.map(()=>0n));
  for(const [i,j] of pairs){
    const delta=xyz[i].map((x,k)=>x-xyz[j][k]);
    edge[i][j]=edge[j][i]=dot(delta,delta);
  }
  const opposite=[[edge[0][1],edge[2][3]],[edge[0][2],edge[1][3]],[edge[0][3],edge[1][2]]];
  const equal=(v:Row)=>v.every(x=>x===v[0]);
  return {
    regular:equal(opposite.flat()),
    equifacial:opposite.every(([x,y])=>x===y),
    trirectangular:edge.some((r,k)=>pairs.every(([i,j])=>k===i||k===j||r[i]+r[j]===edge[i][j])),
    orthocentric:equal(opposite.map(([x,y])=>x+y)),
    isodynamic:equal(opposite.map(([x,y])=>x*y)),
  };
}

// A regular tetrahedron of rational side centred at a rational point can
// have coordinates in Q(sqrt(2)). Drop the common affine translation and
// scale only after exact division by W proves all differences rational
// multiples of sqrt(2). Never use this similarity to report signed volume.
function similarVertices(points:GeometryValue['points']){
  function scalar(x:ExactComplexInput){
    const [s,im]=typeof x==='string'?[x,'0']:x;
    if(im==='0'&&s.length+(typeof x==='string'?0:im.length)<=128){
      const m=/^(?:\((-?\d+(?:\/[1-9]\d*)?)\)\+)?(?:\((-?\d+(?:\/[1-9]\d*)?)\)\*)?sqrt\(2\)$/.exec(s);
      if(m)return [read(m[1]??'0'),read(m[2]??'1')];
    }
    return [read(x),zero];
  }
  const xyz=points.map(p=>{
    if(p?.length!==4)throw new Error('缺少精确坐标');
    const [c,d]=scalar(p[3]),twice=plus(d,d),norm=difference(times(c,c),times(twice,d));
    if(!norm[0])throw new Degenerate('四面体要求有限顶点');
    return p.slice(0,3).map(x=>{
      const [a,b]=scalar(x);
      return [divide(difference(times(a,c),times(b,twice)),norm),divide(difference(times(b,c),times(a,d)),norm)];
    });
  });
  return xyz.map(p=>integerRow([...p.map(([a,b],i)=>{
    if(difference(a,xyz[0][i][0])[0])throw new Error('需要有理实数或共同的根式比例');
    return b;
  }),one]));
}

function pointSelection(vertices:GeometryValue['points'],only?:string){
  let rows:Row[],rescaled=false;
  try{rows=vertices.map(p=>row(p));}
  catch(error){
    if(vertices.length!==4||error instanceof Degenerate)throw error;
    // Before attempting an affine similarity, check every W independently.
    // An ideal point rules out finite metrics even if a different vertex
    // cannot be read. It does not invalidate a projective predicate.
    const ideal=vertices.some(p=>{
      try{return p?.length===4&&read(p[3])[0]===0n;}
      catch{return false;}
    });
    if(ideal)return (id:Id)=>{
      if(id in tetraLabels||id==='signedVolume')throw new Degenerate('需要有限顶点');
      if(id==='crossRatio'&&!only)return undefined;
      throw error;
    };
    rows=similarVertices(vertices);
    rescaled=true;
  }
  distinct(rows);
  let matrix:ReturnType<typeof eliminate>|undefined,types:ReturnType<typeof tetrahedron>|undefined;
  const form=()=>matrix??=eliminate(rows);
  return (id:Id)=>{
    if(id in tetraLabels)return (types??=tetrahedron(rows,form().det))[id as TetraId];
    if(id==='signedVolume'&&rescaled)throw new Error('有向体积需要有理实数坐标');
    return points(rows,id,form);
  };
}

function points(rows:Row[],id:Id,form:()=>ReturnType<typeof eliminate>){
  if(id==='cospherical'){
    if(rows.some(p=>!p[3]))throw new Degenerate('共球要求有限点');
    // Linear system for the sphere x²+y²+z² = ax+by+cz+d. Inconsistency
    // excludes a sphere even when the points are coplanar. Nonuniqueness
    // is reported separately from a counterexample.
    const {pivots}=eliminate(rows.map(([x,y,z,w])=>[x*w,y*w,z*w,w*w,x*x+y*y+z*z]));
    if(pivots.includes(4))return false;
    if(pivots.length<4)throw new Degenerate('过这些点的球不唯一');
    return true;
  }
  const {pivots,det}=form();
  if(id==='collinear')return pivots.length===2;
  if(id==='pointCoplanar')return det===0n;
  if(id==='signedVolume'){
    const scale=rows.reduce((s,r)=>s*r[3],6n);
    if(!scale)throw new Degenerate('体积要求有限点');
    // Rows are (X,Y,Z,W), so det(B-A,C-A,D-A) has the opposite sign.
    return encode(fraction(-det,scale));
  }
  if(pivots.length!==2)return;
  const [a,b,c,d]=rows,[i,j]=pivots;
  return encode(fraction(minor(a,c,i,j)*minor(b,d,i,j),minor(a,d,i,j)*minor(b,c,i,j)));
}

function spheres(values:readonly GeometryValue[]){
  const [p,q]=values.map(v=>row(v.center)),[r,s]=values.map(v=>read(v.radiusSquared));
  if(!p[3]||!q[3]||r[0]<=0n||s[0]<=0n)throw new Degenerate('球心须有限且半径须为正');
  const delta=p.slice(0,3).map((x,i)=>x*q[3]-q[i]*p[3]);
  const distance=fraction(dot(delta,delta),(p[3]*q[3])**2n);
  if(!distance[0]&&!difference(r,s)[0])throw new Degenerate('球面重合');
  const diff=difference(distance,plus(r,s));
  return (id:Id)=>id==='sphereOrthogonal'?!diff[0]:!difference(times(diff,diff),times([4n,1n],times(r,s)))[0];
}

/** Query one selection or a single pinned test. Inputs are the ordered
 * mathematical values in world coordinates, never projected display data. */
export function selectionRelations(values:readonly GeometryValue[],only?:string):readonly SelectionRelation[]{
  const n=values.length;
  if(!n||n>5)return [];
  const isTetra=n===1&&values[0].kind==='tetrahedron';
  const isPoint=values.every(x=>x.kind==='point'),isLine=values.every(x=>x.kind==='line'||x.kind==='segment');
  const ids:Id[]=isTetra?tetraIds:isPoint?
    n===3?['collinear']:n===4?['pointCoplanar','signedVolume','crossRatio',...tetraIds]:n===5?['cospherical']:[]:
    isLine?n===2?['lineCoplanar','lineOrthogonal','lineAngle']:n===3?['concurrent']:
      n===4?['lineRegulus']:n===5?['lineRegulus','lineCongruence']:[]:
    n===2&&values.every(x=>x.kind==='sphere')?['sphereOrthogonal','sphereTangent']:[];
  const requested=ids.filter(id=>only===undefined||id===only);
  if(!requested.length)return [];
  let evaluate:(id:Id)=>string|boolean|undefined;
  try{
    if(values.some(v=>!acceptsValue({},v)))throw new Error('需要精确输入');
    if(isLine){
      const rows=values.map(line);
      distinct(rows);
      evaluate=n>=4?family(rows):id=>lines(rows,id);
    }else if(isPoint||isTetra){
      const vertices=isTetra?values[0].points:values.map(v=>v.coordinates??v.points[0]);
      if(isTetra&&vertices.length!==4)throw new Error('缺少四面体顶点');
      evaluate=pointSelection(vertices,only);
    }else evaluate=spheres(values);
  }catch(error){
    return requested.filter(id=>only||id!=='crossRatio').map(id=>unavailable(id,error));
  }
  const result:SelectionRelation[]=[];
  for(const id of requested){
    const label=labels[id];
    try{
      const value=evaluate(id);
      if(value===undefined){
        if(only)result.push(unavailable(id,new Degenerate('交比要求四点共线')));
      }else if(typeof value==='string'){
        if(value.length>256)throw new Error('超出即时判定预算');
        result.push({id,label,state:'value',value});
      }else result.push({id,label,state:value?'yes':'no',...(criteria[id]?{reason:criteria[id]}:{})});
    }catch(error){result.push(unavailable(id,error));}
  }
  return result;
}
