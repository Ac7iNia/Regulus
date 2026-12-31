import {MathKernel} from '@projective3d/kernel';
import {installWorksheetKernel} from '@projective3d/basic/algebra';
import kernelUrl from '../../../packages/kernel/generated/math_kernel.wasm?url';

// The editor and the worker both replay worksheets synchronously. Compile
// once per realm, instantiate only on the first non-rational matrix request.
export const worksheetReady=fetch(kernelUrl).then(async response=>{
  if(!response.ok)throw new Error('数学内核加载失败');
  const module=await WebAssembly.compile(await response.arrayBuffer());
  let kernel:MathKernel|undefined;
  installWorksheetKernel({evaluate:request=>{
    kernel??=new MathKernel(new WebAssembly.Instance(module,{}));
    return kernel.evaluate(request);
  }});
}).catch(()=>{
  // Existing rational and symbolic sheets remain usable without WebAssembly.
  installWorksheetKernel(undefined);
});
