import {pdfPageObjects} from './pdfObjects.ts';

export const maxPdfPixels=64*1024*1024;

// A PDF 1.4 page containing only the cropped drawing. Keep the physical
// size independent of resolution. One CSS pixel is 72/96 points.
export function pdfSize(width:number,height:number,scale:number){
  if(![width,height,scale].every(n=>Number.isSafeInteger(n)&&n>0)||scale>4||
    width%scale||height%scale)throw new Error('PDF 尺寸无效');
  if(width*height>maxPdfPixels)throw new Error('PDF 图像过大, 请降低倍率或增加裁边');
  return vectorPdfSize(width,height,scale);
}

export function vectorPdfSize(width:number,height:number,scale:number){
  if(![width,height,scale].every(n=>Number.isFinite(n)&&n>0))throw new Error('PDF 尺寸无效');
  let unit=.75/scale;
  if(!Number.isFinite(unit))throw new Error('PDF 尺寸无效');
  while(Math.max(width,height)*unit>14400)unit/=2;
  return {width:width*unit,height:height*unit};
}

export function singlePagePdf(page:{width:number;height:number},resources:string,content:Blob,images:readonly [string,Blob][]=[]){
  const {objects,finish}=pdfPageObjects(page);
  for(const [dict,data] of images)objects.stream(objects.reserve(),dict,data);
  return finish(resources,content);
}

function pdfPage(width:number,height:number,scale:number,rgb:Blob,alpha:Blob|undefined,compressed:boolean){
  const page=pdfSize(width,height,scale);
  const image='/Type /XObject /Subtype /Image /Width '+width+' /Height '+height+
    ' /BitsPerComponent 8'+(compressed?' /Filter /FlateDecode':'');
  const {objects,finish}=pdfPageObjects(page);
  const drawing=objects.reserve();
  let mask='';
  if(alpha){
    const id=objects.reserve();
    objects.stream(id,image+' /ColorSpace /DeviceGray',alpha);
    mask=' /SMask '+objects.reference(id);
  }
  objects.stream(drawing,image+' /ColorSpace /DeviceRGB'+mask,rgb);
  return finish('/XObject << /Drawing '+objects.reference(drawing)+' >>',
    new Blob(['q\n'+page.width+' 0 0 '+page.height+' 0 0 cm\n/Drawing Do\nQ']));
}

function channel(compress:boolean){
  const stream=compress?new CompressionStream('deflate'):new TransformStream<Uint8Array<ArrayBuffer>>();
  return {input:stream.writable.getWriter(),bytes:new Response(stream.readable).blob()};
}

// Read the final canvas in strips, after labels are composited. ImageData
// stores straight RGBA. The RGB plane is paired with a grayscale soft mask
// for transparent output or mixed onto white once for opaque output.
export async function drawingPdf(canvas:HTMLCanvasElement,scale:number,transparent:boolean,signal?:AbortSignal){
  const {width,height}=canvas;
  pdfSize(width,height,scale);
  signal?.throwIfAborted();
  const ctx=canvas.getContext('2d');
  if(!ctx)throw new Error('无法读取 PDF 图像');
  const strip=Math.max(1,Math.floor(262144/width));
  let visible=false,hasAlpha=false;
  const compressed=typeof CompressionStream==='function';
  const colors=channel(compressed),mask=transparent?channel(compressed):undefined;
  const encode=async()=>{
    try{
      let last=performance.now();
      for(let y=0;y<height;y+=strip){
        // Yield to input even when the compressor resolves every write
        // in the same event loop turn, so a camera change can cancel it.
        if(signal&&performance.now()-last>=16){
          await new Promise(resolve=>setTimeout(resolve,0));
          last=performance.now();
        }
        signal?.throwIfAborted();
        const n=Math.min(strip,height-y);
        const {data}=ctx.getImageData(0,y,width,n);
        if(data.length!==width*n*4)throw new Error('PDF 图像数据不完整');
        const out=new Uint8Array(width*n*3),opacity=mask?new Uint8Array(width*n):undefined;
        for(let i=0,j=0;i<data.length;i+=4){
          const a=data[i+3];
          if(opacity)opacity[i/4]=a;
          if(a<255)hasAlpha=true;
          for(let c=i;c<i+3;c++){
            const value=transparent?(a?data[c]:0):255-Math.round((255-data[c])*a/255);
            if(transparent?a>0:value<255)visible=true;
            out[j++]=value;
          }
        }
        // Await both writers. A faster alpha stream must not accumulate
        // unprocessed RGBA strips on behalf of the slower RGB stream.
        await Promise.all([colors.input.write(out),mask?.input.write(opacity!)]);
      }
      await Promise.all([colors.input.close(),mask?.input.close()]);
    }catch(error){
      await Promise.allSettled([colors.input.abort(error),mask?.input.abort(error)]);
      throw error;
    }
  };
  const [rgb,alpha]=await Promise.all([colors.bytes,mask?.bytes,encode()]);
  signal?.throwIfAborted();
  if(!visible||!rgb.size)throw new Error('裁边内没有可见内容, 请调整构图');
  return pdfPage(width,height,scale,rgb,hasAlpha?alpha:undefined,compressed);
}
