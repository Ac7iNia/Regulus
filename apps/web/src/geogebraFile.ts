// A GGB is a ZIP. Read only the root XML documents and classify script text.
// Never open images, links or nested archives.
export const MAX_GGB_BYTES=16*1024*1024;
const maxEntry=2*1024*1024;
const maxExpanded=4*1024*1024;
const xmlName='geogebra.xml';
const macroName='geogebra_macro.xml';
const zipError=()=>new Error('GGB 压缩包损坏或格式不支持');
interface Entry {name:string;offset:number}

function zipEntries(bytes:Uint8Array){
  if(bytes.length>MAX_GGB_BYTES)throw new Error('GGB 文件不能超过 16 MiB');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
  const u16=(i:number)=>view.getUint16(i,true),u32=(i:number)=>view.getUint32(i,true);
  let end=bytes.length-22;
  const first=Math.max(0,end-65535);
  while(end>=first&&(u32(end)!==0x06054b50||end+22+u16(end+20)!==bytes.length))end--;
  if(end<first||u32(end+4)!==0||u16(end+8)!==u16(end+10))throw zipError();
  const count=u16(end+10),directory=u32(end+16);
  if(count>512||directory+u32(end+12)!==end)throw zipError();
  let at=directory,main:Entry|undefined;
  const macros:Entry[]=[],scripts:Entry[]=[];
  const decoder=new TextDecoder('utf-8',{ignoreBOM:true});
  for(let i=0;i<count;i++){
    if(at+46>end||u32(at)!==0x02014b50||u16(at+34)!==0)throw zipError();
    const length=u16(at+28),next=at+46+length+u16(at+30)+u16(at+32);
    if(next>end||length>1024)throw zipError();
    const name=decoder.decode(bytes.subarray(at+46,at+46+length));
    const entry={name,offset:at};
    if(name===xmlName){
      if(main)throw new Error('GGB 含有重复的 geogebra.xml');
      main=entry;
    }else if(name===macroName)macros.push(entry);
    else if(/\.(?:js|mjs|py|ggbscript)$/i.test(name))scripts.push(entry);
    at=next;
  }
  if(at!==end)throw zipError();
  let remaining=maxExpanded,compressedRemaining=directory;
  async function readText({name,offset}:Entry){
    const method=u16(offset+10),flags=u16(offset+8),crc=u32(offset+16);
    const compressed=u32(offset+20),size=u32(offset+24),length=u16(offset+28),local=u32(offset+42);
    if(size>maxEntry)throw new Error(name+' 解压后不能超过 2 MiB');
    if(size>remaining||compressed>compressedRemaining)throw new Error('GGB 累计读取量超限');
    if(flags&~0x080e||![0,8].includes(method)||local+30>directory||u32(local)!==0x04034b50
      ||u16(local+6)!==flags||u16(local+8)!==method||u16(local+26)!==length)throw zipError();
    const start=local+30+length+u16(local+28);
    // Bit 3 permits the CRC and sizes to follow compressed bytes in a descriptor.
    if(start+compressed>directory||!bytes.subarray(offset+46,offset+46+length).every((b,i)=>bytes[local+30+i]===b)
      ||!(flags&8)&&(u32(local+14)!==crc||u32(local+18)!==compressed||u32(local+22)!==size))throw zipError();
    remaining-=size;
    compressedRemaining-=compressed;
    const data=bytes.subarray(start,start+compressed);
    const raw=method===0?data:await inflate(data,size).catch(()=>{throw zipError();});
    if(raw.length!==size||crc32(raw)!==crc)throw new Error(name+' 校验失败');
    try{return new TextDecoder('utf-8',{fatal:true}).decode(raw);}
    catch{throw new Error(name+' 编码错误');}
  }
  return {main,macros,scripts,readText};
}

async function inflate(data:Uint8Array,size:number){
  // Feed small compressed chunks. A forged central directory size must not
  // cause an unbounded allocation before the first decompressed chunk arrives.
  let offset=0;
  const source=new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller){
      if(offset>=data.length)return controller.close();
      controller.enqueue(data.slice(offset,offset+4096));
      offset+=4096;
    }
  });
  const reader=source.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const bytes=new Uint8Array(size);
  let written=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      if(written+value.length>size)throw zipError();
      bytes.set(value,written);
      written+=value.length;
    }
    if(written!==size)throw zipError();
    return bytes;
  }finally{
    await reader.cancel().catch(()=>{});
  }
}

function crc32(bytes:Uint8Array){
  let crc=-1;
  for(const byte of bytes){
    crc^=byte;
    for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return (crc^-1)>>>0;
}

interface Tag {name:string;attrs:Record<string,string>;children:Tag[]}
export type GgbTag=Tag;
const xmlError=()=>new Error('geogebra.xml 损坏或含有不支持的 XML 结构');
function attribute(value:string){
  const entities:Record<string,string>={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
  return value.replace(/&(?:(amp|lt|gt|quot|apos|#\d{1,7}|#x[\da-fA-F]{1,6});)?/g,(_,entity:string)=>{
    if(!entity)throw xmlError();
    if(entities[entity])return entities[entity];
    const n=Number(entity[1]==='x'?'0'+entity.slice(1):entity.slice(1));
    if(n>0x10ffff||n>=0xd800&&n<=0xdfff||n===0xfffe||n===0xffff||n<32&&![9,10,13].includes(n))throw xmlError();
    return String.fromCodePoint(n);
  });
}

// Match the inert GeoGebra initializer only. Do not interpret any script syntax.
const emptyInit=/^function\s+ggbOnInit\s*\(\s*\)\s*\{\s*\}\s*;?$/;
const eventName=/^on\w+|(?:script|event)$/i;

// A deliberately restricted, attribute-only XML reader. No DOM, entity
// declarations, style sheets, remote resources or script execution paths.
function parseXml(xml:string,budget:{nodes:number}){
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(xml))throw xmlError();
  const document:Tag={name:'',attrs:{},children:[]},stack=[document];
  const open=/<([A-Za-z_][\w:.-]*)/y,close=/<\/([A-Za-z_][\w:.-]*)\s*>/y;
  const attr=/\s+([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
  const finish=/\s*(\/?)>/y;
  const header=/^<\?xml\s+[^?<>]*\?>/;
  let pos=header.exec(xml)?.[0].length??0,count=0,scripts=false;
  function read(pattern:RegExp){
    pattern.lastIndex=pos;
    const match=pattern.exec(xml);
    if(match)pos=pattern.lastIndex;
    return match;
  }
  while(pos<xml.length){
    if(read(/\s+/y))continue;
    if(xml.startsWith('<!--',pos)){
      const end=xml.indexOf('--',pos+4);
      if(end<0||xml[end+2]!=='>')throw xmlError();
      pos=end+3;
      continue;
    }
    const end=read(close);
    if(end){
      if(stack.pop()?.name!==end[1])throw xmlError();
      continue;
    }
    const start=read(open);
    if(!start||stack.length>48||++count>50000||--budget.nodes<0)throw xmlError();
    const tag:Tag={name:start[1],attrs:Object.create(null),children:[]};
    const event=eventName.test(tag.name);
    stack.at(-1)!.children.push(tag);
    for(let i=0;;i++){
      const pair=read(attr);
      if(!pair)break;
      if(i>=128||Object.hasOwn(tag.attrs,pair[1]))throw xmlError();
      const value=attribute(pair[2]??pair[3]);
      tag.attrs[pair[1]]=value;
      if((event||eventName.test(pair[1]))&&value.trim())scripts=true;
    }
    if(tag.name==='command'&&tag.attrs.name==='Execute')scripts=true;
    const terminator=read(finish);
    if(!terminator)throw xmlError();
    if(!terminator[1])stack.push(tag);
  }
  const [root]=document.children;
  if(stack.length!==1||document.children.length!==1||root.name!=='geogebra')throw xmlError();
  return {root,scripts};
}

async function readLibrary(archive:ReturnType<typeof zipEntries>,budget:{nodes:number},scripts:boolean){
  let macros:Tag[]=[],macroError:string|undefined;
  if(archive.macros.length>1)macroError='GGB 含有重复的 geogebra_macro.xml';
  else if(archive.macros.length){
    try{
      const library=parseXml(await archive.readText(archive.macros[0]),budget);
      scripts||=library.scripts;
      macros=library.root.children.filter(t=>t.name==='macro');
    }catch{
      macroError='geogebra_macro.xml 损坏或超出读取限制';
    }
  }
  for(const entry of archive.scripts){
    if(scripts)break;
    try{
      const text=(await archive.readText(entry)).trim();
      scripts=!!text&&!(entry.name==='geogebra_javascript.js'&&emptyInit.test(text));
    }catch{
      // Unreadable script files cannot be verified as empty.
      scripts=true;
    }
  }
  return {scripts,macros,macroError,hasMacroFile:archive.macros.length>0};
}

// For explicit tool extraction only. A .ggt has no drawing and a .ggb's
// drawing is outside the tool scope, including any identically named objects.
export async function ggbToolLibrary(bytes:Uint8Array){
  const library=await readLibrary(zipEntries(bytes),{nodes:50000},false);
  if(library.macroError)throw new Error(library.macroError);
  if(!library.hasMacroFile)throw new Error('文件缺少 geogebra_macro.xml');
  if(!library.macros.length)throw new Error('文件中没有自定义工具');
  return library;
}

export async function ggbConstruction(bytes:Uint8Array){
  const archive=zipEntries(bytes);
  if(!archive.main)throw new Error('GGB 缺少 geogebra.xml');
  const budget={nodes:75000};
  const main=parseXml(await archive.readText(archive.main),budget);
  const parts=main.root.children.filter(t=>t.name==='construction');
  if(parts.length!==1)throw new Error('GGB 须包含一个构造区');
  if(parts[0].children.length>1024)throw new Error('GGB 构造记录超过 1024 条');
  const library=await readLibrary(archive,budget,main.scripts);
  const viewTags=main.root.children.filter(t=>t.name==='euclidianView3D'||t.name==='euclidianView'||t.name==='gui');
  const screen=viewTags.find(t=>t.name==='gui')?.children.find(t=>t.name==='window')?.attrs;
  return {tags:parts[0].children,screen,viewTags,...library};
}
