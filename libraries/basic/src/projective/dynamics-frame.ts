import {planeOperator} from './plane-action.ts';
import {coefficient,complexSectionPoint,univariate as poly} from '@projective3d/library';
import {Linear,fail,matrix,tr,unit,world,zero,type Mat,type Row,type V,type Z} from './dynamics-linear.ts';
import {recognize,squareRoots} from './dynamics-central.ts';
import {coordinates,induced} from './dynamics-action.ts';

type Root={value:Z;multiplicity:number};
function distinct(o:Linear,values:Row){
  const roots:Root[]=[];
  for(const value of values){
    const found=roots.find(r=>zero(o.sub([[r.value]],[[value]])[0][0]));
    if(found)found.multiplicity++;
    else roots.push({value,multiplicity:1});
  }
  return roots;
}

function spectrum(o:Linear,h:Mat):Root[]{
  if(h.every((r,i)=>r.slice(0,i).every(zero))||h.every((r,i)=>r.slice(i+1).every(zero)))
    return distinct(o,h.map((r,i)=>r[i]));
  const central=recognize(o,h);
  if(central){
    if(central.elation)return [{value:central.t,multiplicity:h.length}];
    return [{value:central.t,multiplicity:h.length-1},{value:o.sub([[o.trace(h)]],o.scale([[central.t]],String(h.length-1)))[0][0],multiplicity:1}];
  }
  const square=o.mul(h,h);
  if(o.identity(square))return squareRoots(o,square[0][0]).map(value=>({value,multiplicity:2}));
  // Interpolate det(t I - H) at n+1 integers, then use the same exact
  // real isolation and conjugate lifting as polynomial sections.
  const vandermonde=Array.from({length:h.length+1},(_,i)=>Array.from({length:h.length+1},(_,j)=>String(i**j)));
  const values=vandermonde.map(r=>[o.call('MatrixDet',[matrix(o.sub(unit(h.length,r[1]),h))]).measure!.value]);
  const coefficients=o.solve(vandermonde,values).flat();
  const rational=coefficients.map(z=>typeof z==='string'?z:z[1]==='0'?z[0]:'');
  if(!rational.every(s=>/^-?\d+(\/\d+)?$/.test(s)))fail('当前数域无法认证全部特征值','unsupported');
  try {
    const {factors,roots}=poly.decompose(rational.map(coefficient));
    const extract=poly.isolatedCoordinates(factors,[[poly.zero,poly.one]]);
    const result:Root[]=roots.map(({interval:[lo,hi],multiplicity})=>{
      const l=poly.encode(lo),r=poly.encode(hi);
      const value=l===r?l:extract(multiplicity,l,r)?.[0]??fail('特征值超出数域预算','unsupported');
      return {value,multiplicity};
    });
    const section:V={kind:'pointSet',points:[],section:{domain:'parameter',coefficients:rational,factors,
      infinityMultiplicity:0,roots:[],excludedBaseDegree:0,contained:false,complexMap:[['0','1'],[],[],['1']]}};
    const nonreal=factors.reduce((n,f)=>n+f.nonReal,0);
    for(let i=1;i<=nonreal;i++){
      const root=complexSectionPoint(section,i)!;
      result.push({value:root.parameter,multiplicity:root.multiplicity});
    }
    if(result.reduce((n,r)=>n+r.multiplicity,0)!==h.length)fail('未能认证全部特征值','unsupported');
    return result;
  }catch{fail('当前数域无法认证全部特征值','unsupported');}
}

function checkedSpace(o:Linear,a:Mat,s:Z){
  const space=o.nullspace(o.sub(a,unit(a.length,s))),b=space.matrix!.entries;
  if(!b[0].length||o.rank(b)!==b[0].length||!o.sub(o.mul(a,b),o.scale(b,s)).flat().every(zero))
    fail('特征空间未通过精确回代','unsupported');
  return space;
}

// Multiplicities here are algebraic. A size-two Jordan block contributes
// its squared eigenvalue to the exterior square despite having one eigenline.
function inducedSpectrum(o:Linear,h:V,kind:V['kind']){
  if(h.plane){
    const {operator}=planeOperator(o,h,kind);
    return spectrum(o,operator).map(({value})=>{checkedSpace(o,operator,value);return value;});
  }
  const roots=spectrum(o,world(h));
  if(kind==='point')return roots.map(r=>r.value);
  for(const {value} of roots)checkedSpace(o,world(h),value);
  const dual=kind!=='line'&&kind!=='segment';
  const values=roots.map(({value})=>dual?o.div('1',value):value);
  if(kind==='plane')return values;
  const expanded=roots.flatMap(({multiplicity},i)=>Array<Z>(multiplicity).fill(values[i]));
  const symmetric=kind==='sphere'||kind==='quadric';
  const products=expanded.flatMap((x,i)=>expanded.slice(i+(symmetric?0:1)).map(y=>o.dot([x],[y])));
  return distinct(o,products).map(r=>r.value);
}

export function eigenvalues(o:Linear,h:V,x?:V):V{
  if(x?.kind==='lineFamily')coordinates(o,x);
  const kind=x?.kind??'point';
  const items=inducedSpectrum(o,h,kind).map(s=>{
    if(!h.plane&&kind==='point')checkedSpace(o,world(h),s);
    return o.call('MatrixEntry',[matrix([[s]])],['1','1']);
  });
  return {kind:'list',points:[],list:{element:'scalar',items}};
}

export function fixedSpaces(o:Linear,h:V,kind:'point'|'plane'|'line'):V{
  if(h.plane){
    const {operator,embed}=planeOperator(o,h,kind);
    const items=spectrum(o,operator).map(({value})=>matrix(o.mul(embed,checkedSpace(o,operator,value).matrix!.entries)));
    return {kind:'list',points:[],list:{element:'matrix',items}};
  }
  const {operator}=induced(o,h,kind);
  const items=inducedSpectrum(o,h,kind).flatMap(s=>{
    const space=checkedSpace(o,operator,s),b=space.matrix!.entries;
    if(kind==='line'&&b[0].length===1){
      const [p12,p13,p14,p23,p24,p34]=b.flat();
      const pfaffian=o.sub([[o.dot([p12,p14],[p34,p23])]],[[o.dot([p13],[p24])]])[0][0];
      if(!zero(pfaffian))return [];
    }
    return [space];
  });
  return {kind:'list',points:[],list:{element:'matrix',items}};
}

export function eigenFrame(o:Linear,h:Mat,embed?:Mat){
  const vectors:Row[]=[],seen=new Set<string>();
  function collect(values:Row){
    for(const s of values){
      const key=JSON.stringify(s);
      if(seen.has(key))continue;
      seen.add(key);
      const basis=tr(o.basis(o.sub(h,unit(h.length,s))));
      for(const v of basis)if(o.rank([...vectors,v])>vectors.length)vectors.push(v);
      if(vectors.length===h.length)return;
    }
  }
  collect(h.map((r,i)=>r[i]));
  if(vectors.length<h.length)collect(spectrum(o,h).map(r=>r.value));
  if(vectors.length<h.length)fail('此变换没有完整特征标架');
  return matrix(embed?o.mul(embed,tr(vectors)):tr(vectors));
}
