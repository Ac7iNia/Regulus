// Estimate structured-clone and retention costs of plain projection data.
// Count a full underlying store once even for slices of a single buffer.
export function publicationFootprint(root:unknown,cap=Infinity){
  const seen=new Set<object>();
  let bytes=0;
  function visit(value:unknown,depth:number){
    if(depth>64){bytes=Infinity;return;}
    if(typeof value==='string'){bytes+=16+2*value.length;return;}
    if(!value||typeof value!=='object'||seen.has(value))return;
    seen.add(value);bytes+=64;
    if(ArrayBuffer.isView(value))visit(value.buffer,depth+1);
    else if(value instanceof ArrayBuffer||typeof SharedArrayBuffer!=='undefined'&&value instanceof SharedArrayBuffer)
      bytes+=value.byteLength;
    else if(Array.isArray(value)){
      bytes+=8*value.length;
      for(let i=0;i<value.length&&bytes<=cap;i++)if(typeof value[i]!=='number')visit(value[i],depth+1);
    }else if(value instanceof Map){
      bytes+=48*value.size;
      for(const [k,v] of value){
        if(bytes>cap)return;
        visit(k,depth+1);visit(v,depth+1);
      }
    }else for(const key of Object.keys(value)){
      if(bytes>cap)return;
      bytes+=16+2*key.length;
      visit((value as Record<string,unknown>)[key],depth+1);
    }
  }
  visit(root,0);
  return bytes;
}
