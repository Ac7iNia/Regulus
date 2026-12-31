// Independent ledgers for one validation or encoding. Nothing is attached to
// the transferable page. Bytes per command are an estimate, stream sizes are not.
export const pageLimit=256*1024*1024;
export const commandBytes=64;
type Stage='pageBytes'|'workBytes'|'expansionBytes'|'rawBytes'|'encodedBytes'|'fileBytes';
type Totals=Record<Stage,number>;
type Contribution={objectId:string;bytes:number};
export type PublicationStatistics=Readonly<Totals&{
  target:string;uniqueCommands:number;expandedCommands:number;clipWrites:number;clipReferences:number;
  bufferBytes:number;peakEstimateBytes:number;largest?:Readonly<Contribution>;failedStage?:Stage;
}>;
export type PublicationLimits={
  pageBytes?:number;expansionBytes?:number;outputBytes?:number;
  onStatistics?:(stats:PublicationStatistics)=>void;
};

export function resourceMeter(target:string,limits:PublicationLimits={}){
  const totals:Totals={pageBytes:0,workBytes:0,expansionBytes:0,rawBytes:0,encodedBytes:0,fileBytes:0};
  const page=limits.pageBytes??pageLimit,output=limits.outputBytes??pageLimit;
  const max:Totals={pageBytes:page,workBytes:pageLimit,expansionBytes:limits.expansionBytes??pageLimit,
    rawBytes:output,encodedBytes:output,fileBytes:output};
  const owners=new Map<string,number>();
  let largest:Contribution|undefined,owner:string|undefined;
  let uniqueCommands=0,expandedCommands=0,clipWrites=0,clipReferences=0,bufferBytes=0;
  const buffers=new Set<ArrayBufferLike>();
  const paths=new WeakSet<object>();
  function snapshot(failedStage?:Stage):PublicationStatistics{
    // The browser worker receives a structured clone while the original is
    // still live. Include both copies in this conservative task estimate.
    const copies=typeof self!=='undefined'&&typeof document==='undefined'?2:1;
    const peakEstimateBytes=copies*totals.pageBytes+totals.workBytes+totals.rawBytes+totals.encodedBytes+totals.fileBytes;
    return Object.freeze({...totals,target,uniqueCommands,expandedCommands,clipWrites,clipReferences,
      bufferBytes,peakEstimateBytes,largest:largest&&Object.freeze({...largest}),failedStage});
  }
  function check(stage:Stage,total:number){
    if(!(total>=0&&total<=max[stage]&&Number.isSafeInteger(total))){
      totals[stage]=total;
      const stats=snapshot(stage);
      limits.onStatistics?.(stats);
      throw new Error('出版图元超出资源预算 ('+target+', '+stage+', '+total+' / '+max[stage]+' B'+
        (owner?', '+owner:'')+')',{cause:stats});
    }
  }
  function charge(stage:Stage,n:number){
    const total=totals[stage]+=n;
    if(owner&&(stage==='expansionBytes'||stage==='pageBytes')){
      const bytes=(owners.get(owner)??0)+n;
      owners.set(owner,bytes);
      if(!largest||bytes>largest.bytes)largest={objectId:owner,bytes};
    }
    check(stage,total);
  }
  return {
    snapshot,charge,
    owner(id?:string){owner=id;},
    checkLength(count:number){check('pageBytes',count*commandBytes);},
    checkOutput(bytes:number){check('rawBytes',totals.rawBytes+bytes);},
    register(commands:unknown[]){
      if(paths.has(commands))return false;
      paths.add(commands);
      uniqueCommands+=commands.length;
      charge('pageBytes',commands.length*commandBytes);
      return true;
    },
    buffer(view:ArrayBufferView){
      if(buffers.has(view.buffer))return;
      buffers.add(view.buffer);
      bufferBytes+=view.buffer.byteLength;
      charge('pageBytes',view.buffer.byteLength);
    },
    commands(count:number,clip=false){
      expandedCommands+=count;
      if(clip)clipWrites++;
      charge('expansionBytes',count*commandBytes);
    },
    references(count:number){clipReferences+=count;charge('expansionBytes',8*count);},
    finish(blob:Blob){
      charge('fileBytes',blob.size);
      limits.onStatistics?.(snapshot());
      return blob;
    }
  };
}
export type ResourceMeter=ReturnType<typeof resourceMeter>;

// Count the exact stream before compression and avoid one document-sized
// join. Generated syntax contains no user text and uses ASCII throughout.
export function asciiParts(meter:ResourceMeter,separator=''){
  const parts:string[]=[];
  return {
    get length(){return parts.length;},
    push(...values:string[]){
      for(const value of values){
        meter.charge('rawBytes',value.length+(parts.length?separator.length:0));
        parts.push(value);
      }
    },
    replace(i:number,value:string){
      meter.charge('rawBytes',value.length-parts[i].length);
      parts[i]=value;
    },
    blob(){
      const blocks:Blob[]=[];
      for(let i=0;i<parts.length;i+=1024){
        blocks.push(new Blob([i?separator:'',parts.slice(i,i+1024).join(separator)]));
      }
      parts.length=0;
      return new Blob(blocks);
    }
  };
}

// All generated vector syntax is ASCII. Bound per-command staging arrays
// without adding path breaks, which would reset line joins and dash phase.
export function joinCommands<T>(commands:T[],meter:ResourceMeter,write:(command:T,index:number)=>string){
  const blocks:string[]=[];
  let bytes=0;
  for(let start=0;start<commands.length;start+=2048){
    const end=Math.min(commands.length,start+2048),block:string[]=[];
    for(let i=start;i<end;i++)block.push(write(commands[i],i));
    const text=block.join(' ');
    bytes+=text.length+Number(start!==0);
    meter.checkOutput(bytes);
    blocks.push(text);
  }
  return blocks.join(' ');
}
