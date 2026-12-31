type Entry={dict:string;data?:Blob};

// Only internal dictionaries go through this writer. Path commands and
// arbitrary bytes stay in stream bodies, outside the reference graph.
export class PdfObjects{
  private entries:(Entry|undefined)[]=[undefined];

  reserve(){return this.entries.push(undefined)-1;}
  reference(id:number){
    if(!Number.isSafeInteger(id)||id<1||id>=this.entries.length)throw new Error('PDF 对象引用无效');
    return id+' 0 R';
  }
  define(id:number,dict:string,data?:Blob){
    this.reference(id);
    if(this.entries[id])throw new Error('PDF 对象重复定义');
    this.entries[id]={dict,data};
  }
  stream(id:number,dict:string,data:Blob){this.define(id,dict+' /Length '+data.size,data);}

  finalize(root:number){
    const seen=new Set<number>(),pending=[root];
    while(pending.length){
      const id=pending.pop()!;
      if(seen.has(id))continue;
      const entry=this.entries[id];
      if(!entry)throw new Error('PDF 引用的对象未定义');
      seen.add(id);
      for(const match of entry.dict.matchAll(/\b(\d+)\s+(\d+)\s+R\b/g)){
        if(match[2]!=='0')throw new Error('PDF 对象引用无效');
        pending.push(Number(match[1]));
      }
    }
    if(seen.size!==this.entries.length-1)throw new Error('PDF 存在未引用的对象');

    const parts:BlobPart[]=[],encoder=new TextEncoder();
    let bytes=0;
    function append(value:string|Blob){
      const data=typeof value==='string'?encoder.encode(value):value;
      bytes+=data instanceof Blob?data.size:data.byteLength;
      if(bytes>9999999999)throw new Error('PDF 文件超出大小限制');
      parts.push(data);
    }
    append('%PDF-1.4\n%');
    append(new Blob([Uint8Array.of(226,227,207,211,10)]));
    const count=this.entries.length,table=['xref','0 '+count,'0000000000 65535 f '];
    for(let id=1;id<count;id++){
      const {dict,data}=this.entries[id]!;
      table.push(String(bytes).padStart(10,'0')+' 00000 n ');
      append(id+' 0 obj\n<< '+dict+' >>\n');
      if(data){append('stream\n');append(data);append('\nendstream\n');}
      append('endobj\n');
    }
    const xref=bytes;
    append(table.join('\n')+'\ntrailer\n<< /Size '+count+' /Root '+this.reference(root)+' >>\nstartxref\n'+xref+'\n%%EOF\n');
    return new Blob(parts,{type:'application/pdf'});
  }
}

// pipeThrough propagates a failing compressor to the source and the reader.
// A rejected read never publishes a partial object or a mismatched filter.
export async function flate(data:Blob){
  if(typeof CompressionStream!=='function')return {filter:'',data};
  const stream=data.stream().pipeThrough(new CompressionStream('deflate'));
  return {filter:'/Filter /FlateDecode',data:await new Response(stream).blob()};
}

export function pdfPageObjects({width,height}:{width:number;height:number}){
  const objects=new PdfObjects();
  const catalog=objects.reserve(),pages=objects.reserve(),page=objects.reserve(),contents=objects.reserve();
  objects.define(catalog,'/Type /Catalog /Pages '+objects.reference(pages));
  objects.define(pages,'/Type /Pages /Kids ['+objects.reference(page)+'] /Count 1');
  function finish(resources:string,content:Blob,filter='',group=''){
    objects.stream(contents,filter,content);
    objects.define(page,'/Type /Page /Parent '+objects.reference(pages)+' /MediaBox [0 0 '+width+' '+height+'] '+
      '/Resources << '+resources+' >> /Contents '+objects.reference(contents)+group);
    return objects.finalize(catalog);
  }
  return {objects,finish};
}
