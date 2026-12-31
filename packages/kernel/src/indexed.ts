import {mathLimits,matrixInteger,type KernelRequest,type KernelResponse} from '@projective3d/contracts';

const binary=new Set(['MatrixAdd','MatrixSubtract','MatrixMultiply','MatrixSolve','MatrixOuter']);
const unary=new Set(['Matrix','MatrixTranspose','MatrixConjugate','MatrixRank','MatrixDet','MatrixInverse',
  'MatrixDual','MatrixKernel','MatrixRref','MatrixNullity','MatrixInertia']);
const optional=new Set(['points','lines','planes','scalars']);
const required=['protocolVersion','op','tool','matrixMode','matrixBytes','matrices'];
const encode=new TextEncoder();
const axis=mathLimits.matrixDenseAxisLimit,byteLimit=mathLimits.matrixExtendedBytes;
type Pair=[string,string];
function simple(x:object,keys:string[],extras?:Set<string>){
  const obj=x as Record<string,unknown>;
  if('toJSON' in obj||!keys.every(k=>Object.prototype.propertyIsEnumerable.call(obj,k)))return false;
  return Object.keys(obj).every(k=>keys.includes(k)||obj[k]===undefined||
    extras?.has(k)&&Array.isArray(obj[k])&&!obj[k].length&&!('toJSON' in obj[k]));
}
const array=(v:unknown):v is unknown[]=>Array.isArray(v)&&!('toJSON' in v);

// An opt-in transport only. Charge the full JSON size of every occurrence,
// including escapes, before the dictionary is eligible for dispatch.
export function indexedInput(r:KernelRequest):Uint8Array|undefined{
  if(r.op!=='construct'||r.protocolVersion!==1||r.matrixMode!=='extended'||r.matrixBytes!==byteLimit||
    !array(r.matrices)||r.matrices.length!==(binary.has(r.tool)?2:unary.has(r.tool)?1:0)||
    !r.matrices.length||!simple(r,required,optional))return;
  const atoms:Pair[]=[],ids=new Map<string,Map<string,number>>(),sizes:number[]=[];
  const matrices:{dimension:number;entries:number[][]}[]=[];
  let cells=0,expanded=1024,repeatedScalar=false;
  for(const a of r.matrices){
    if(!a||typeof a!=='object'||!Number.isInteger(a.dimension)||Math.abs(a.dimension)>128||
       !simple(a,['dimension','entries'])||!array(a.entries)||!a.entries.length||a.entries.length>axis)return;
    const width=a.entries[0]?.length;
    if(!Number.isInteger(width)||!width||width>axis)return;
    const entries:number[][]=[];
    for(const row of a.entries){
      if(!array(row)||row.length!==width)return;
      const out:number[]=[];
      expanded+=3;
      for(const pair of row){
        if(!array(pair)||pair.length!==2)return;
        const [re,im]=pair;
        if(typeof re!=='string'||typeof im!=='string'||Math.max(re.length,im.length)>mathLimits.scalar)return;
        let group=ids.get(re);
        if(!group){group=new Map();ids.set(re,group);}
        let k=group.get(im);
        if(k===undefined){
          if(atoms.length===4096)return;
          k=atoms.length;group.set(im,k);
          atoms.push([re,im]);
          sizes.push(encode.encode(JSON.stringify([re,im])).length+1);
        }else if(!repeatedScalar&&(im!=='0'||!Number.isInteger(matrixInteger(re))))repeatedScalar=true;
        expanded+=sizes[k];
        if(expanded>byteLimit)return;
        out.push(k);
      }
      cells+=width;entries.push(out);
    }
    matrices.push({dimension:a.dimension,entries});
  }
  // Leave plain integer requests (including one-off exceptional pivots)
  // with the existing integer/JSON dispatcher unless this is a bulk copy.
  if(cells<128||atoms.length*2>cells)return;
  if(!repeatedScalar&&!['Matrix','MatrixTranspose','MatrixConjugate'].includes(r.tool))return;
  const input=encode.encode(JSON.stringify({protocolVersion:1,op:'construct',tool:r.tool,matrixMode:'extended',
    matrixBytes:byteLimit,matrices,atoms}));
  if(input.length*4<=(expanded-1024)*3)return input;
}

// Never share mutable pairs between entries, subsequent results or callers.
function expand(matrix:Record<string,unknown>){
  const {atoms,entries}=matrix;
  if(!array(atoms)||!atoms.length||atoms.length>4096||!array(entries)||entries.length>axis||
     !atoms.every(p=>array(p)&&p.length===2&&typeof p[0]==='string'&&typeof p[1]==='string'))
    throw new Error('Invalid indexed matrix response');
  for(const row of entries){
    if(!array(row)||row.length>axis)throw new Error('Invalid indexed matrix row');
    for(let j=0;j<row.length;j++){
      const k=row[j];
      if(typeof k!=='number'||!Number.isInteger(k)||k<0||k>=atoms.length)throw new Error('Invalid matrix atom');
      const [re,im]=atoms[k] as Pair;
      row[j]=[re,im];
    }
  }
  delete matrix.atoms;
}
export function indexedOutput(r:KernelResponse):KernelResponse{
  const matrix=(r as {value?:{matrix?:Record<string,unknown>}}).value?.matrix;
  if(matrix?.atoms)expand(matrix);
  const basis=matrix?.basis as Record<string,unknown>|undefined;
  if(basis?.atoms)expand(basis);
  return r;
}
