import {mathLimits,type ExactComplexInput,type GeometryValue,type KernelPort,type MatrixValue} from '@projective3d/contracts';
import {validPrecision} from '@projective3d/library';
import {encodeScalar,parseComponent} from './scalar.ts';
import type {AlgebraValue as Value} from './types.ts';

// Installed in each execution realm. Values crossing a worker or workbook
// boundary contain only exact component strings, never the port or a handle.
let engine:KernelPort|undefined;
export function installWorksheetKernel(port:KernelPort|undefined){engine=port;}

type Pair=readonly [string,string];
type Cells=readonly (readonly ExactComplexInput[])[];
const rational=/^-?\d+(?:\/\d+)?$/;
function pair(z:ExactComplexInput):Pair{
  if(typeof z==='string')return [z,'0'];
  if(!Array.isArray(z)||z.length!==2||typeof z[0]!=='string'||typeof z[1]!=='string')
    throw new Error('矩阵元素需要精确标量');
  return z;
}
function components(v:Value):Pair{
  if(v?.kind==='integer'&&typeof v.display==='string'&&/^-?\d+$/.test(v.display))return [v.display,'0'];
  if(!v||v.kind!=='scalar'||typeof v.real!=='string'||typeof v.imaginary!=='string'||v.approximate||v.symbolic)
    throw new Error('矩阵元素需要精确标量');
  return [v.real,v.imaginary];
}
function check(entries:Cells,empty=false){
  if(!Array.isArray(entries)||!entries.length||!Array.isArray(entries[0]))throw new Error('需要非空矩阵');
  const n=entries[0].length;
  if((!n&&!empty)||Math.max(n,entries.length)>mathLimits.matrixDenseAxisLimit)
    throw new Error('精确矩阵行列数超限');
  let bytes=mathLimits.matrixExtendedBytes-2-2*entries.length;
  for(const row of entries){
    if(!Array.isArray(row)||row.length!==n)throw new Error('矩阵各行长度须一致');
    for(const z of row){
      const [a,b]=pair(z);
      bytes-=8+a.length+b.length;
      if(bytes<0)throw new Error('矩阵结果超出序列化上限');
    }
  }
}
function matrixInput(v:Value):MatrixValue{
  if(v.kind!=='matrix'||v.sparse||v.formal||v.owner||!Array.isArray(v.entries))
    throw new Error('需要同类型的稠密矩阵');
  const entries=Array.from(v.entries,row=>{
    if(!Array.isArray(row))throw new Error('矩阵各行长度须一致');
    return Array.from(row,components);
  });
  check(entries);
  return {dimension:0,entries};
}
function certified(tool:string,matrices:MatrixValue[]){
  if(!engine)throw new Error('代数数矩阵需要精确数学内核');
  const reply=engine.evaluate({protocolVersion:1,op:'construct',tool:'Matrix'+tool,
    matrices,matrixMode:'extended',matrixBytes:mathLimits.matrixExtendedBytes});
  if(reply.protocolVersion!==1)throw new Error('不支持的精确矩阵协议');
  if(reply.status==='undefined'){
    if(tool==='Solve'&&reply.reason==='inconsistent linear system')return;
    throw new Error(/singular/i.test(reply.reason)?'矩阵奇异, 不可逆':'矩阵运算未定义, 请核对形状和可逆性');
  }
  if(reply.status!=='exact')throw new Error('矩阵未通过精确内核校验或超出预算');
  const v=reply.value as GeometryValue;
  if(!v||!validPrecision(v)||v.approximate||v.symbolic||v.symbolicMatrix||v.symbolicComplex||
    v.precision&&v.precision.tier!=='exact')throw new Error('需要精确矩阵结果');
  if(tool!=='Rank'&&tool!=='Nullity'&&tool!=='Det'){
    const m=resultMatrix(v,tool==='Kernel'),a=matrices[0].entries;
    const rows=tool==='Inertia'?1:tool==='Transpose'||tool==='Kernel'||tool==='Solve'?a[0].length:a.length;
    const cols=tool==='Inertia'?3:tool==='Transpose'?a.length:tool==='Kernel'?m.linear?.free.length:
      tool==='Solve'||tool==='Multiply'?matrices[1].entries[0].length:a[0].length;
    if(m.entries.length!==rows||m.entries[0].length!==cols)throw new Error('精确内核返回了错误的矩阵形状');
  }
  return v;
}
function resultMatrix(v:GeometryValue,empty=false){
  const m=v.matrix;
  if(v.kind!=='matrix'||!m||m.dimension!==0||m.sparse)throw new Error('需要无量纲精确矩阵');
  check(m.entries,empty);
  return m;
}
function exactScalar(z:ExactComplexInput):Value{
  const [real,imaginary]=pair(z);
  if(rational.test(real)&&rational.test(imaginary))
    return encodeScalar([parseComponent(real,true),parseComponent(imaginary,true)],true);
  for(const component of [real,imaginary]){
    if(rational.test(component))parseComponent(component,true);
    else if(component.length>mathLimits.scalar||!/(?:alg|sqrt)\(/.test(component)||
      /NaN|Inf|[^a-zA-Z0-9();,+*/^\- .]/.test(component))throw new Error('精确矩阵系数无效');
  }
  const display=imaginary==='0'?real:'('+real+')+('+imaginary+')i';
  return {kind:'scalar',real,imaginary,display,matrixMode:'extended',algebraic:true};
}
const transpose=<T>(entries:readonly (readonly T[])[])=>entries[0].map((_,j)=>entries.map(r=>r[j]));
function worksheet(entries:Cells):Value{
  const cells=entries.map(row=>row.map(exactScalar));
  const display='['+cells.map(row=>'['+row.map(x=>x.display).join(',')+']').join(',')+']';
  return {kind:'matrix',entries:cells,display,matrixMode:'extended',algebraic:cells.some(r=>r.some(x=>x.algebraic))};
}

// Geometry values with non-rational coordinates can only be admitted
// after parsing against the same root selectors as the construction.
export function selectedLiteral(rows:Value[][]){
  const entries=rows.map(row=>row.map(components));
  const result=importMatrix(entries);
  if(!result)throw new Error('需要精确代数数系数');
  return result;
}
export function importMatrix(entries:Cells):Value|undefined{
  let wide=false,algebraic=false;
  for(const row of entries){
    if(!Array.isArray(row)||row.length!==entries[0].length)throw new Error('矩阵各行长度须一致');
    for(const z of row)for(const s of pair(z)){
      if(s.length>=1234)wide=true;
      if(/[a-zA-Z(]/.test(s)&&!/^[-+]?[\d.]+[eE][-+]?\d+$/.test(s))algebraic=true;
    }
  }
  if(!algebraic&&!wide)return;
  check(entries);
  if(!algebraic){
    const result=worksheet(entries);
    if(result.algebraic)throw new Error('需要精确有理数');
    return result;
  }
  const parsed=resultMatrix(certified('Transpose',[{dimension:0,entries}])!);
  return worksheet(transpose(parsed.entries));
}

function span(kind:'image'|'nullspace',basis:Value[][]):Value{
  return {kind,basis,dimension:basis.length,display:basis.length?
    'span{'+basis.map(v=>'('+v.map(x=>x.display).join(',')+')').join(',')+'}':'{0}'};
}
export function selectedMatrixOperation(id:string,a:Value,b?:Value):Value|undefined{
  if(!a.algebraic&&!b?.algebraic)return;
  if(a.kind!=='matrix'||b&&b.kind!=='matrix')throw new Error('需要两个同类型的矩阵');
  const left=matrixInput(a),width=left.entries[0].length;
  const tool=id==='Determinant'?'Det':id==='Image'?'Kernel':id==='DualTransform'?'Dual':id;
  if(['Inverse','Det','Dual','Inertia'].includes(tool)&&left.entries.length!==width)throw new Error('此操作需要方阵');
  const r=certified(tool,b?[left,matrixInput(b)]:[left]);
  if(!r)return {kind:'linearSolution',status:'inconsistent',display:'无解'};
  if(tool==='Rank'||tool==='Nullity'||tool==='Det'){
    if(r.kind!=='scalar'||r.measure?.dimension!==0)throw new Error('需要精确无量纲标量');
    const result=exactScalar(r.measure.value);
    if(tool==='Det')return result;
    const rank=tool==='Nullity'?width-Number(result.display):Number(result.display);
    if(!/^\d+$/.test(result.display)||rank<0||rank>Math.min(left.entries.length,width))
      throw new Error('矩阵秩无效');
    return {kind:'integer',display:result.display};
  }
  const m=resultMatrix(r,tool==='Kernel');
  if(tool!=='Kernel'&&tool!=='Solve'){
    const v=worksheet(m.entries);
    if(tool==='Inertia'){
      const counts=(v.entries as Value[][])[0].map(x=>x.display);
      if(counts.some(x=>!/^\d+$/.test(x))||counts.reduce((s,x)=>s+Number(x),0)!==width)
        throw new Error('矩阵惯性指数无效');
    }
    if(tool==='Transpose'&&a.frameId)v.frameId=a.frameId;
    return v;
  }
  const free=m.linear?.free;
  if(m.linear?.kind!==(tool==='Solve'?'solution':'kernel')||!Array.isArray(free)||
    free.some((j,i)=>!Number.isInteger(j)||j<1||j>width||i&&j<=free[i-1])||m.entries.length!==width)
    throw new Error('矩阵自由列无效');
  if(id==='Image'){
    const columns=transpose(left.entries);
    return span('image',columns.filter((_,i)=>!free.includes(i+1)).map(row=>row.map(exactScalar)));
  }
  const basis=tool==='Kernel'?m:m.basis;
  if(!free.length&&tool==='Solve')return worksheet(m.entries);
  if(!basis||basis.dimension!==0||basis.entries.length!==width||basis.entries[0].length!==free.length)
    throw new Error('缺少完整的核空间基');
  check(basis.entries,true);
  const nullspace=span('nullspace',transpose(basis.entries).map(row=>row.map(exactScalar)));
  if(tool==='Kernel')return nullspace;
  const particular=worksheet(m.entries);
  return {kind:'linearSolution',status:'affine',particular,nullspace,
    display:'特解 '+particular.display+', 各列可加 '+nullspace.display};
}

// A determinant can feed further exact scalar arithmetic. Use 1 x 1
// operations in the same field instead of re-parsing its printed formula.
export function selectedArithmetic(op:string,a:Value,b:Value):Value{
  const input=(v:Value):MatrixValue=>({dimension:0,entries:[[components(v)]]});
  if(op==='^'){
    const base=input(a);
    const [power,im]=components(b);
    if(im!=='0'||!/^[-]?\d+$/.test(power)||Math.abs(Number(power))>mathLimits.worksheetScalarBits)
      throw new Error('仅支持预算内整数次幂');
    let n=Number(power),v=a,result=exactScalar('1');
    if(n===0&&certified('Rank',[base])?.measure?.value[0]!=='1')throw new Error('0 的 0 次幂未定义');
    if(n<0){v=selectedArithmetic('/',result,a);n=-n;}
    while(n){
      if(n%2)result=selectedArithmetic('*',result,v);
      n=Math.floor(n/2);
      if(n)v=selectedArithmetic('*',v,v);
    }
    return result;
  }
  const tool=op==='+'?'Add':op==='-'?'Subtract':op==='*'?'Multiply':op==='/'?'Solve':undefined;
  if(!tool)throw new Error('不支持的标量运算');
  const v=certified(tool,op==='/'?[input(b),input(a)]:[input(a),input(b)]);
  if(!v||v.matrix?.linear?.free.length)throw new Error('分母不能为 0');
  return exactScalar(resultMatrix(v).entries[0][0]);
}
