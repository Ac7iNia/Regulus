import type {Drawing} from './vectorDocument';
import type {PdfObjects} from './pdfObjects';
import type {PublicationCommand} from '@projective3d/contracts';
import {transform} from './vectorModel.ts';
import type {ResourceMeter} from './vectorResources.ts';

// Keep stroke widths in page space. Only a translation is applied at Do,
// so repeated glyphs also preserve hint offsets and nonuniform scaling.
export function reusableOutlines(drawings:Drawing[],objects:PdfObjects,
  encode:(d:PublicationCommand[])=>string,number:(n:number)=>string,budget:ResourceMeter){
  const groups=new Map<string,Drawing[]>();
  for(const d of drawings){
    if(!d.source||d.mesh||d.source.commands.length<10)continue;
    const {id,matrix}=d.source;
    const key=[id,...matrix?.slice(0,4)??[],d.pen.line?'S':d.rule].join('/');
    const array=groups.get(key);
    if(array)array.push(d);else groups.set(key,[d]);
  }
  const calls=new Map<Drawing,string>();
  const forms:{id:number;dict:string;data:Blob;ref:string}[]=[];
  for(const batch of groups.values()){
    if(batch.length<2)continue;
    const {source,rule,pen}=batch[0],m=source!.matrix;
    budget.owner(batch[0].owner);
    budget.commands(source!.commands.length);
    const local=m?transform(source!.commands,[m[0],m[1],m[2],m[3],0,0]):source!.commands;
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity,pad=.01;
    for(const cmd of local)for(let j=1;j<cmd.length;j+=2){
      const x=+cmd[j],y=+cmd[j+1];
      x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
    }
    for(const {pen} of batch)pad=Math.max(pad,(pen.line??0)*Math.max(1,pen.miter??4));
    const bbox=[x0-pad,y0-pad,x1+pad,y1+pad].map(number).join(' ');
    const name='/G'+forms.length,id=objects.reserve();
    const dict='/Type /XObject /Subtype /Form /BBox ['+bbox+'] /Resources << >> ';
    const data=new Blob([encode(local),pen.line?' S':rule==='evenodd'?' f*':' f']);
    budget.charge('rawBytes',data.size);
    forms.push({id,dict,data,ref:name+' '+objects.reference(id)});
    for(const d of batch){
      const t=d.source!.matrix;
      calls.set(d,'q '+(t?'1 0 0 1 '+number(t[4])+' '+number(t[5])+' cm ':'')+name+' Do Q');
    }
  }
  return {calls,forms};
}
