import {mathLimits,matrixInteger,type KernelRequest} from '@projective3d/contracts';

const operations=['MatrixRank','MatrixDet','MatrixInverse','MatrixSolve','MatrixMultiply'];
const littleEndian=new Uint8Array(new Uint32Array([1]).buffer)[0]===1;
const axis=mathLimits.matrixSparseAxisLimit;
const requestKeys=['protocolVersion','op','tool','matrixMode','matrixBytes','matrices'];
const matrixKeys=['dimension','entries','sparse'];
const sparseKeys=['rows','columns','entries'];
const array=(x:unknown)=>Array.isArray(x)&&!('toJSON' in x);
function plain(x:unknown,keys:string[]){
  return x!==null&&typeof x==='object'&&!Array.isArray(x)&&!('toJSON' in x)&&Object.keys(x).length===keys.length&&
    keys.every(k=>Object.prototype.propertyIsEnumerable.call(x,k));
}

// Little-endian signed words. Each matrix has a shape, dimension, count
// and one-based triples. Preserve zeros and order for duplicate detection.
export function sparseInput(r:KernelRequest):Uint8Array|undefined{
  if(!littleEndian||r.op!=='construct'||r.protocolVersion!==1||r.matrixMode!=='extended'||
    r.matrixBytes!==mathLimits.matrixExtendedBytes||!plain(r,requestKeys))return;
  const op=operations.indexOf(r.tool)+1,ms=r.matrices;
  if(!op||!ms||!array(ms)||ms.length!==(op>=4?2:1))return;
  let words=1;
  for(let i=0;i<ms.length;i++){
    const a=ms[i],s=a?.sparse;
    if(!plain(a,matrixKeys)||!array(a.entries)||a.entries.length!==0||
       !Number.isInteger(a.dimension)||Math.abs(a.dimension)>128||!s||!plain(s,sparseKeys)||
       !Number.isInteger(s.rows)||s.rows<1||s.rows>axis||
       !Number.isInteger(s.columns)||s.columns<1||s.columns>axis||!array(s.entries)||
       s.entries.length>Math.min(mathLimits.matrixSparseEntriesLimit,s.rows*s.columns))return;
    words+=4+3*s.entries.length;
  }
  const data=new Int32Array(words);
  data[0]=op;
  let k=1;
  for(let m=0;m<ms.length;m++){
    const a=ms[m],{rows,columns,entries}=a.sparse!;
    data[k++]=rows;data[k++]=columns;data[k++]=a.dimension;data[k++]=entries.length;
    for(let t=0;t<entries.length;t++){
      const triple=entries[t];
      if(!array(triple)||triple.length!==3)return;
      const i=triple[0],j=triple[1],z=triple[2];
      if(!Number.isInteger(i)||i<1||i>rows||!Number.isInteger(j)||j<1||j>columns)return;
      const s=typeof z==='string'?z:array(z)&&z.length===2&&z[1]==='0'?z[0]:undefined;
      if(typeof s!=='string')return;
      const x=matrixInteger(s);
      if(!Number.isInteger(x))return;
      data[k++]=i;data[k++]=j;data[k++]=x;
    }
  }
  return new Uint8Array(data.buffer);
}
