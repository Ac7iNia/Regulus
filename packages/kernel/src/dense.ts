import {matrixInteger,matrixQuotients,mathLimits,type KernelRequest,type KernelResponse} from '@projective3d/contracts';

const operations=['MatrixRank','MatrixDet','MatrixInverse','MatrixSolve','MatrixMultiply'];
const emptyFields=new Set(['scalars','points','lines','planes']);
const coreFields=new Set(['protocolVersion','tool','op','matrixMode','matrixBytes','matrices']);
const littleEndian=new Uint8Array(new Uint32Array([1]).buffer)[0]===1;

// Keep the repeated row decoder independent of the request and schema
// checks. All entries, including the last word of the RHS, must validate.
function readRow(row:unknown,width:number,data:Int32Array,k:number){
  if(!Array.isArray(row)||row.length!==width)return false;
  for(let j=0;j<width;j++){
    const z=row[j];
    const s=Array.isArray(z)&&z.length===2&&z[1]==='0'?z[0]:z;
    if(typeof s!=='string')return false;
    const x=s==='0'?0:s==='1'?1:s==='-1'?-1:matrixInteger(s);
    if(!Number.isInteger(x))return false;
    data[k+j]=x;
  }
  return true;
}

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
    const width=m?w:n;
    for(let i=0;i<n;i++){
      if(!readRow(a.entries[i],width,data,k))return;
      k+=width;
    }
  }
  return new Uint8Array(data.buffer);
}

// Only our validated dense input is passed here. An older kernel rejects
// this tag with zero, so the same packet can be retried as ordinary op 5.
const wordProduct=0x10005;
export function denseProduct(input:Uint8Array,send:(decode:(bytes:Uint8Array)=>KernelResponse)=>KernelResponse|undefined){
  const header=new Int32Array(input.buffer,input.byteOffset,5);
  if(header[0]!==5)return;
  header[0]=wordProduct;
  try{return send(bytes=>readProduct(bytes,header));}
  finally{header[0]=5;}
}

// A tensor certificate from Rust proves A A^T = d I and det(A)>0.
// The private input copy is already a complete integer numerator for
// the inverse. No references to the caller or WASM memory escape.
export function denseTensor(input:Uint8Array,send:(decode:(bytes:Uint8Array)=>KernelResponse)=>KernelResponse|undefined,
    json:(bytes:Uint8Array)=>KernelResponse){
  const data=new Int32Array(input.buffer,input.byteOffset,input.length/4);
  const op=data[0],n=data[1],tag=0x10000+op;
  if(op<1||op>3||(n&(n-1)))return;
  data[0]=tag;
  try{
    return send(bytes=>{
      // A valid dense request that did not admit a tensor proof still
      // returns its ordinary JSON on this call. An older ABI returns 0.
      if(bytes.length>20&&bytes[0]===123)return json(bytes);
      const dimension=op===1?0:op===2?n*data[3]:0-data[3];
      const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      if(bytes.length!==20||view.getInt32(0,true)!==tag||view.getInt32(4,true)!==n||
        view.getInt32(8,true)!==dimension||Math.abs(dimension)>(op===2?1024:128))
        throw new Error('Invalid dense tensor header');
      const norm=view.getBigInt64(12,true);
      let check=0n;
      for(let i=5;i<5+n;i++){
        const x=BigInt(data[i]);
        check+=x*x;
      }
      if(norm<=0n||norm!==check)throw new Error('Invalid dense tensor norm');
      if(op===3)return transposeQuotient(data,n,norm,dimension);
      // n <= 256 and d < 2^62, so d^(n/2) has at most 7936 bits.
      const exact=op===1?BigInt(n):norm**BigInt(n/2),approx=Number(exact);
      return {protocolVersion:1,status:'exact',value:{kind:'scalar',points:[],
        measure:{value:[String(exact),'0'],dimension,approximation:Number.isFinite(approx)?approx:null}}};
    });
  }finally{data[0]=op;}
}

// Keep the repeated inner loop separate from ABI decoding and allocation
// of the outer result. Each pair is owned by exactly one output position.
function quotientRow(data:Int32Array,n:number,k:number,cells:ReturnType<typeof matrixQuotients>){
  const {base,positive,negative}=cells;
  const row=new Array<[string,string]>(n);
  for(let j=0;j<n;j++,k+=n){
    const x=data[k];
    row[j]=[x===base?positive:x===-base?negative:cells.label(x),'0'];
  }
  return row;
}

function transposeQuotient(data:Int32Array,n:number,norm:bigint,dimension:number):KernelResponse{
  const cells=matrixQuotients(norm,data[5]);
  const entries=new Array<[string,string][]>(n);
  for(let i=0;i<n;i++)entries[i]=quotientRow(data,n,5+i,cells);
  return {protocolVersion:1,status:'exact',value:{kind:'matrix',points:[],matrix:{dimension,entries}}};
}

function readProduct(bytes:Uint8Array,header:Int32Array):KernelResponse{
  const n=header[1],w=header[2],dimension=header[3]+header[4];
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(Math.abs(dimension)>128||bytes.length!==16+8*n*w||view.getInt32(0,true)!==wordProduct||
    view.getInt32(4,true)!==n||view.getInt32(8,true)!==w||view.getInt32(12,true)!==dimension)
    throw new Error('Invalid dense product header');
  // Every cell has magnitude < n*2^54. The high word scales exactly by
  // 2^32. Outside the safe integer range, read the original signed word.
  const limit=n*4194304,entries=new Array<[string,string][]>(n);
  for(let i=0,k=16;i<n;i++){
    const row=entries[i]=new Array<[string,string]>(w);
    for(let j=0;j<w;j++,k+=8){
      const hi=view.getInt32(k+4,true),lo=view.getUint32(k,true);
      if(hi>=limit||hi< -limit||hi===-limit&&!lo)throw new Error('Invalid dense product entry');
      const x=hi*4294967296+lo;
      row[j]=[Number.isSafeInteger(x)?String(x):view.getBigInt64(k,true).toString(),'0'];
    }
  }
  return {protocolVersion:1,status:'exact',value:{kind:'matrix',points:[],matrix:{dimension,entries}}};
}
