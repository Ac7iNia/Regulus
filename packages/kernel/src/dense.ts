import {matrixInteger,mathLimits,type KernelRequest} from '@projective3d/contracts';

const operations=['MatrixRank','MatrixDet','MatrixInverse','MatrixSolve','MatrixMultiply'];
const emptyFields=new Set(['scalars','points','lines','planes']);
const coreFields=new Set(['protocolVersion','tool','op','matrixMode','matrixBytes','matrices']);
const littleEndian=new Uint8Array(new Uint32Array([1]).buffer)[0]===1;

// An optional transport for plain input matrices. All other shapes, units,
// certificates and extra arguments go through the versioned JSON decoder.
// Header and entries are little-endian signed words. No persistent WASM view.
export function denseInput(request:KernelRequest):Uint8Array|undefined{
  if(!littleEndian||request.op!=='construct'||request.protocolVersion!==1||
    request.matrixMode!=='extended'||request.matrixBytes!==mathLimits.matrixExtendedBytes)return;
  const op=operations.indexOf(request.tool)+1,ms=request.matrices;
  if(!op||!Array.isArray(ms)||ms.length!==(op>=4?2:1))return;
  for(const [key,v] of Object.entries(request)){
    if(coreFields.has(key)||v===undefined||emptyFields.has(key)&&Array.isArray(v)&&v.length===0)continue;
    return;
  }
  const n=ms[0]?.entries?.length,w=ms[1]?.entries?.[0]?.length??0;
  if(!Number.isInteger(n)||n<32||n>mathLimits.matrixDenseAxisLimit||
     !Number.isInteger(w)||w<(op>=4?1:0)||w>mathLimits.matrixDenseAxisLimit)return;
  const data=new Int32Array(5+n*(n+w));
  data[0]=op;data[1]=n;data[2]=w;
  let k=5;
  for(let m=0;m<ms.length;m++){
    const a=ms[m];
    if(!a||!Array.isArray(a.entries)||a.entries.length!==n||
      !Number.isInteger(a.dimension)||Math.abs(a.dimension)>128)return;
    for(const key of Object.keys(a))if(key!=='entries'&&key!=='dimension'&&a[key]!==undefined)return;
    data[3+m]=a.dimension;
    for(let i=0;i<n;i++){
      const row=a.entries[i];
      if(!Array.isArray(row)||row.length!==(m?w:n))return;
      for(let j=0;j<row.length;j++){
        const z=row[j];
        const s=Array.isArray(z)&&z.length===2&&z[1]==='0'?z[0]:z;
        if(typeof s!=='string')return;
        const x=matrixInteger(s);
        if(!Number.isInteger(x))return;
        data[k++]=x;
      }
    }
  }
  return new Uint8Array(data.buffer);
}
