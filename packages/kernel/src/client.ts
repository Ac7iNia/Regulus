import { mathLimits, type KernelRequest, type KernelResponse } from '@projective3d/contracts';
import {denseInput} from './dense.ts';
import {indexedInput,indexedOutput} from './indexed.ts';

const utf8=new TextEncoder(),decoder=new TextDecoder();

interface KernelExports {
  memory: WebAssembly.Memory;
  kernel_version(): number;
  kernel_alloc(length: number): number;
  kernel_alloc_matrix?(length: number): number;
  kernel_free(pointer: number, length: number): void;
  kernel_evaluate(pointer: number, length: number): bigint;
  kernel_evaluate_dense?(pointer: number, length: number): bigint;
  kernel_evaluate_indexed?(pointer: number, length: number): bigint;
}

/** One synchronous request at a time; no DOM, React or Three.js dependency. */
export class MathKernel {
  private readonly exports: KernelExports;
  // Vertices, edges and faces of one solid repeatedly project the same
  // exact homogeneous inputs. Keep only small display replies, keyed by
  // the full request, including all root certificates. Parse the reply
  // anew so changes by a consumer cannot alter a later projection.
  private readonly projections = new Map<string,string>();
  constructor(instance: WebAssembly.Instance) {
    this.exports = instance.exports as unknown as KernelExports;
    if (this.exports.kernel_version?.() !== 1) throw new Error('Unsupported math kernel ABI');
  }
  evaluate(request: KernelRequest): KernelResponse {
    if(request.op==='construct'&&request.matrixMode==='extended'){
      const packed=this.exports.kernel_evaluate_dense&&denseInput(request);
      if(packed){
        const text=this.call(packed,false,'dense');
        if(text!==undefined)return this.response(text);
      }else if(this.exports.kernel_evaluate_indexed){
        const indexed=indexedInput(request);
        if(indexed){
          const text=this.call(indexed,indexed.length>mathLimits.requestBytes,'indexed');
          if(text!==undefined)return indexedOutput(this.response(text));
        }
      }
    }
    const source = JSON.stringify(request);
    const project = request.op==='display-point' && source.length>=128 && source.length<=16384;
    if(project){
      const previous=this.projections.get(source);
      if(previous!==undefined)return JSON.parse(previous) as KernelResponse;
    }
    const input = utf8.encode(source);
    const extended=input.length>mathLimits.requestBytes&&request.op==='construct'&&typeof request.tool==='string'&&request.tool.startsWith('Matrix')
      &&request.matrixMode==='extended'&&request.matrixBytes===mathLimits.matrixExtendedBytes;
    const text=this.call(input,extended,'json');
    if(text===undefined)return {protocolVersion:1,status:'unsupported',
      reason:'request exceeds '+(extended&&this.exports.kernel_alloc_matrix?mathLimits.matrixExtendedBytes:mathLimits.requestBytes)+' bytes'};
    const result=this.response(text);
    if(project && result.status==='approximate'){
      if(this.projections.size===32)this.projections.delete(this.projections.keys().next().value!);
      this.projections.set(source,text);
    }
    return result;
  }
  private response(text:string){
    const result=JSON.parse(text) as KernelResponse;
    if(result.protocolVersion!==1)throw new Error('Unsupported math kernel protocol');
    return result;
  }
  private call(input:Uint8Array,extended:boolean,format:'dense'|'indexed'|'json'):string|undefined{
    // WebAssembly returns signed i32/i64 words. Pointers are byte offsets
    // in the entire wasm32 address space, also when bit 31 is set.
    const pointer=(extended&&this.exports.kernel_alloc_matrix
      ?this.exports.kernel_alloc_matrix(input.length):this.exports.kernel_alloc(input.length))>>>0;
    if(!pointer)return;
    let outputPointer = 0;
    let outputLength = 0;
    try {
      new Uint8Array(this.exports.memory.buffer, pointer, input.length).set(input);
      const packed=format==='dense'?this.exports.kernel_evaluate_dense!(pointer,input.length):
        format==='indexed'?this.exports.kernel_evaluate_indexed!(pointer,input.length):this.exports.kernel_evaluate(pointer,input.length);
      if(format!=='json'&&packed===0n)return;
      outputPointer = Number((packed >> 32n) & 0xffffffffn);
      outputLength = Number(packed & 0xffffffffn);
      // Reacquire memory after evaluating: the allocator may have grown it.
      return decoder.decode(new Uint8Array(this.exports.memory.buffer,outputPointer,outputLength));
    } finally {
      this.exports.kernel_free(pointer, input.length);
      if (outputPointer) this.exports.kernel_free(outputPointer, outputLength);
    }
  }
}

export async function createMathKernel(bytes: BufferSource): Promise<MathKernel> {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return new MathKernel(instance);
}
