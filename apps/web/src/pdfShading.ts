import type {PublicationMesh,PublicationPatchSet} from '@projective3d/contracts';
import {flate,type PdfObjects} from './pdfObjects.ts';
import {srgb,srgbByte} from './vectorModel.ts';
import type {ResourceMeter} from './vectorResources.ts';

export const transparencyGroup=' /Group << /S /Transparency /CS /DeviceRGB /I true /K false >>';
export type MeshMask={id:number;peak:number};
type Grid={layered?:boolean;bits:16|24|32;x0:number;x1:number;y0:number;y1:number};
type Block={grid:Grid;start:number;end:number};

const pdfOrder=[0,1,2,3,7,11,15,14,13,12,8,4,5,6,10,9];

// Checking the four corner tangents misses folds in the interior. Recover the
// bicubic net as a reader would from the stream, including the four implicit
// controls of a Coons patch. Each partial derivative is a convex combination
// of forward differences. A strict common orientation rules out folds.
function regularPatch(type:6|7,point:(i:number)=>[number,number],sign:number){
  const net:[number,number][]=[];
  for(let k=0;k<(type===6?12:16);k++)net[pdfOrder[k]]=point(k);
  if(type===6)for(let j=1;j<=2;j++)for(let i=1;i<=2;i++){
    const u=i/3,v=j/3;
    const blend=(k:number)=>(1-u)*net[4*j][k]+u*net[4*j+3][k]+(1-v)*net[i][k]+v*net[12+i][k]
      -(1-v)*((1-u)*net[0][k]+u*net[3][k])-v*((1-u)*net[12][k]+u*net[15][k]);
    net[4*j+i]=[blend(0),blend(1)];
  }
  for(let i=0;i<15;i++)if(i%4!==3){
    const x=net[i+1][0]-net[i][0],y=net[i+1][1]-net[i][1];
    for(let j=0;j<12;j++){
      const dx=net[j+4][0]-net[j][0],dy=net[j+4][1]-net[j][1];
      if(!((x*dy-y*dx)*sign>0))return false;
    }
  }
  return true;
}

// The integer lattice is an orientation-preserving affine change of space.
function preservesPatch({type,xy,columns}:PublicationPatchSet,{bits,x0,x1,y0,y1}:Grid){
  const max=2**bits-1;
  const qx=(x:number)=>Math.round((x-x0)/(x1-x0)*max);
  const qy=(y:number)=>Math.round((y-y0)/(y1-y0)*max);
  let winding=0;
  function face(i:number,j:number,k:number){
    const a=xy[i*2],b=xy[i*2+1],c=xy[j*2],d=xy[j*2+1],e=xy[k*2],f=xy[k*2+1];
    const det=(c-a)*(f-b)-(e-a)*(d-b);
    const code=(qx(c)-qx(a))*(qy(f)-qy(b))-(qx(e)-qx(a))*(qy(d)-qy(b));
    if(!winding)winding=Math.sign(det);
    return det*winding>0&&code*winding>0;
  }
  if(type===5){
    const n=columns!;
    for(let i=n;i<xy.length/2;i++)if(i%n&&(!face(i-n-1,i-n,i-1)||!face(i-n,i,i-1)))return false;
  }else{
    for(let i=0;i<xy.length/2;i+=type===6?12:16){
      winding=0;
      for(let k=0;k<12;k+=3)if(!face(i+k,i+k+1,i+(k+11)%12))return false;
      if(!regularPatch(type,k=>[xy[(i+k)*2],xy[(i+k)*2+1]],winding)||
        !regularPatch(type,k=>[qx(xy[(i+k)*2]),qy(xy[(i+k)*2+1])],winding))return false;
    }
  }
  return true;
}

function preservesFaces(meshes:PublicationMesh[],{x0,x1,y0,y1,bits}:Grid){
  const max=2**bits-1;
  const qx=(x:number)=>Math.round((x-x0)/(x1-x0)*max);
  const qy=(y:number)=>Math.round((y-y0)/(y1-y0)*max);
  for(const {xy,indices} of meshes)for(let i=0;i<indices.length;i+=3){
    const a=2*indices[i],b=2*indices[i+1],c=2*indices[i+2];
    const area=(xy[b]-xy[a])*(xy[c+1]-xy[a+1])-(xy[c]-xy[a])*(xy[b+1]-xy[a+1]);
    const x=qx(xy[a]),y=qy(xy[a+1]);
    const encoded=(qx(xy[b])-x)*(qy(xy[c+1])-y)-(qx(xy[c])-x)*(qy(xy[b+1])-y);
    if(Math.sign(area)!==Math.sign(encoded))return false;
  }
  return true;
}

// Use one lattice for every visible layer, including shared edges across
// different Forms. Whole-point bounds also handle a flat or tiny box.
function pageGrid(meshes:PublicationMesh[],width:number,height:number,dpi:number):Grid|undefined{
  let x0=0,y0=0,x1=width,y1=height;
  let factor=1;
  for(const {xy,indices,patches} of meshes){
    for(const i of indices){
      x0=Math.min(x0,xy[i*2]);x1=Math.max(x1,xy[i*2]);
      y0=Math.min(y0,xy[i*2+1]);y1=Math.max(y1,xy[i*2+1]);
    }
    if(patches){
      // A Coons surface adds the two ruled interpolants then subtracts
      // the bilinear corner interpolant. Each contributes one cell error.
      if(patches.type===6)factor=3;
      for(let i=0;i<patches.xy.length;i+=2){
        x0=Math.min(x0,patches.xy[i]);x1=Math.max(x1,patches.xy[i]);
        y0=Math.min(y0,patches.xy[i+1]);y1=Math.max(y1,patches.xy[i+1]);
      }
    }
  }
  x0=Math.floor(x0);x1=Math.ceil(x1);y0=Math.floor(y0);y1=Math.ceil(y1);
  // A subpixel shift of a thin shared edge can remove an entire scanline
  // from one layer in PDFium. Keep all superposed meshes on the same
  // highest precision lattice before the reader converts to device space.
  for(const bits of (meshes.length>1?[32] as const:[16,24,32] as const)){
    // Half a cell diagonal plus a margin for the rounded page translation
    // and clipping path. Promote thin triangles to a finer grid if possible.
    if(factor*Math.hypot(x1-x0,y1-y0)/(2*(2**bits-1))+2e-6>=.01*72/dpi)continue;
    const grid={bits,x0,x1,y0,y1,layered:meshes.length>1};
    if(bits===32||preservesFaces(meshes,grid)&&meshes.every(m=>!m.patches||preservesPatch(m.patches,grid)))return grid;
  }
}

function* blocks({xy,indices}:PublicationMesh,grid?:Grid):Generator<Block>{
  if(grid){yield {grid,start:0,end:indices.length};return;}
  // Widely separated off-page geometry can exhaust even 32 bits. Partition
  // at triangle boundaries, with a common 0.0001 pt lattice (up to 2400 dpi).
  const span=0xffffffff/10000;
  let start=0,x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  function block(end:number):Block{
    return {grid:{bits:32,x0,x1:x0+span,y0,y1:y0+span},start,end};
  }
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i]*2,b=indices[i+1]*2,c=indices[i+2]*2;
    const left=Math.floor(Math.min(xy[a],xy[b],xy[c])),right=Math.max(xy[a],xy[b],xy[c]);
    const top=Math.floor(Math.min(xy[a+1],xy[b+1],xy[c+1])),bottom=Math.max(xy[a+1],xy[b+1],xy[c+1]);
    if(right-left>span||bottom-top>span)throw new Error('PDF 网格三角形超出坐标精度范围');
    if(Math.max(right,x1)-Math.min(left,x0)>span||Math.max(bottom,y1)-Math.min(top,y0)>span){
      yield block(i);
      start=i;x0=left;y0=top;x1=right;y1=bottom;
    }else{
      x0=Math.min(left,x0);y0=Math.min(top,y0);x1=Math.max(right,x1);y1=Math.max(bottom,y1);
    }
  }
  yield block(indices.length);
}

// Edges are keyed by index, never just position. In particular two sides of
// a crease can coincide exactly but carry different colours and normals.
function strip({indices,xy}:PublicationMesh,start:number,end:number,emit:(flag:number,id:number)=>void){
  if(end-start<=6){
    // No sorting for one or two triangles. Preserve the supplied vertex
    // order, sharing a pair only if it is already in PDF order.
    for(let i=start;i<end;i+=3){
      const a=indices[i],b=indices[i+1],c=indices[i+2];
      if(i>start&&b===indices[i-1]&&a===indices[i-2])emit(1,c);
      else if(i>start&&b===indices[i-1]&&a===indices[i-3])emit(2,c);
      else{emit(0,a);emit(0,b);emit(0,c);}
    }
    return;
  }
  const count=xy.length/2;
  const edge=(a:number,b:number)=>Math.min(a,b)*count+Math.max(a,b);
  const opposite=new Map<number,number>(),used=new Uint8Array((end-start)/3);
  function add(a:number,b:number,j:number){
    const key=edge(a,b);
    opposite.set(opposite.has(key)?-1-key:key,j);
  }
  for(let i=start;i<end;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2];
    add(a,b,i+2);add(b,c,i);add(c,a,i+1);
  }
  const available=(j?:number)=>j!==undefined&&!used[Math.floor((j-start)/3)]?j:undefined;
  function next(a:number,b:number){
    const key=edge(a,b);
    return available(opposite.get(key))??available(opposite.get(-1-key));
  }
  for(let i=start;i<end;i+=3){
    if(used[(i-start)/3])continue;
    used[(i-start)/3]=1;
    let a=indices[i],b=indices[i+1],c=indices[i+2];
    if(next(b,c)===undefined&&next(a,c)===undefined&&next(a,b)!==undefined)[a,b,c]=[c,a,b];
    emit(0,a);emit(0,b);emit(0,c);
    while(true){
      const first=next(b,c),j=first??next(a,c);
      if(j===undefined)break;
      used[Math.floor((j-start)/3)]=1;
      emit(first===undefined?2:1,indices[j]);
      if(first!==undefined)a=b;
      b=c;c=indices[j];
    }
  }
}

function writer({xy,rgb}:PublicationMesh|PublicationPatchSet,{x0,x1,y0,y1,bits,layered}:Grid,capacity:number){
  const max=2**bits-1;
  const data=new Uint8Array(capacity);
  let offset=0;
  function coordinate(value:number,lo:number,hi:number){
    if(!(value>=lo&&value<=hi))throw new Error('PDF 网格坐标越界');
    const code=Math.round((value-lo)/(hi-lo)*max);
    // No signed bitwise coercion, even at the 0xffffffff endpoint.
    for(let scale=2**(bits-8);scale>=1;scale/=256)data[offset++]=Math.floor(code/scale)%256;
  }
  function position(j:number){
    coordinate(xy[j*2],x0,x1);coordinate(xy[j*2+1],y0,y1);
  }
  function color(j:number){
    // Layered Gouraud interpolation is rounded in some readers and
    // truncated in others (a mean loss of 1/2 code). Split this bias
    // between the two while preserving every exact 8-bit colour.
    for(let k=0;k<3;k++){
      const v=rgb[j*3+k];
      data[offset++]=layered?Math.round(255*srgb(v)+.25):srgbByte(v);
    }
  }
  return {position,color,byte:(value:number)=>{data[offset++]=value;},bytes:()=>data.subarray(0,offset)};
}

function vertices(mesh:PublicationMesh,{grid,start,end}:Block,mask?:MeshMask){
  const out=writer(mesh,grid,(end-start)*((mask?2:4)+grid.bits/4));
  strip(mesh,start,end,(flag,j)=>{
    out.byte(flag);out.position(j);
    // Luminosity modulates coverage directly. Never sRGB-encode opacity.
    if(mask)out.byte(mask.peak?Math.round(255*mesh.alpha![j]/mask.peak):0);
    else out.color(j);
  });
  return out.bytes();
}

// Change parameter origin and direction for an exact shared edge. Both
// the inner tensor controls and colours follow their respective corners.
function patchRecords(p:PublicationPatchSet,grid:Grid,start:number,end:number){
  const {type,xy,rgb}=p;
  if(type===5){
    const out=writer(p,grid,(end-start)*(3+grid.bits/4));
    for(let i=start;i<end;i++){out.position(i);out.color(i);}
    return out.bytes();
  }
  const stride=type===6?12:16;
  const out=writer(p,grid,(end-start)*(13+stride*grid.bits/4));
  let prev=0,step=1;
  for(let i=start;i<end;i++){
    let corner=0,dir=1,flag=0;
    const base=i*stride;
    function matches(edge:number,c:number,d:number){
      for(let k=0;k<4;k++){
        const a=base-stride+(prev*3+step*(edge*3+k)+12)%12,b=base+(c*3+d*k+12)%12;
        if(xy[2*a]!==xy[2*b]||xy[2*a+1]!==xy[2*b+1])return false;
        if(k===0||k===3){
          const x=12*(i-1)+(a%stride),y=12*i+(b%stride);
          for(let j=0;j<3;j++)if(rgb[x+j]!==rgb[y+j])return false;
        }
      }
      return true;
    }
    if(i!==start){
      search:for(let edge=1;edge<=3;edge++)for(let c=0;c<4;c++)for(const d of [1,-1]){
        if(matches(edge,c,d)){flag=edge;corner=c;dir=d;break search;}
      }
    }
    out.byte(flag);
    const rotate=(k:number)=>(corner+dir*k+4)%4;
    for(let k=flag?4:0;k<12;k++)out.position(base+(corner*3+dir*k+12)%12);
    if(type===7)for(let k=0;k<4;k++)out.position(base+12+rotate(k));
    for(let k=flag?2:0;k<4;k++)out.color(4*i+rotate(k));
    prev=corner;step=dir;
  }
  return out.bytes();
}

// Feed one shading stream per layer and grid. Chunk boundaries reset the
// strip without painting extra sh operators or retaining raw staging arrays.
async function packed(budget:ResourceMeter,size:number,limit:number,chunk:(start:number,end:number)=>Uint8Array<ArrayBuffer>){
  let start=0;
  const input=new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller){
      const end=Math.min(size,start+limit);
      const bytes=chunk(start,end);
      budget.charge('rawBytes',bytes.byteLength);
      controller.enqueue(bytes);
      start=end;
      if(end===size)controller.close();
    }
  });
  const compression=typeof CompressionStream==='function';
  const stream=compression?input.pipeThrough(new CompressionStream('deflate')):input;
  return {filter:compression?'/Filter /FlateDecode':'',data:await new Response(stream).blob()};
}

export async function shadingForms(objects:PdfObjects,meshes:PublicationMesh[],width:number,height:number,dpi:number,
  budget:ResourceMeter,masks:ReadonlyMap<number,MeshMask>){
  const grid=pageGrid(meshes,width,height,dpi);
  const forms:string[]=[];
  for(const mesh of meshes){
    const resources:string[]=[],grays:string[]=[],commands=['q'];
    const mask=masks.get(forms.length);
    // Paired Type 4 meshes share their grid, vertex order and chunk cuts.
    // A fitted colour patch has no corresponding alpha control points.
    const patch=!mask&&grid&&mesh.patches&&(grid.bits!==32||preservesPatch(mesh.patches,grid))?mesh.patches:undefined;
    const count=patch?patch.type===5?patch.xy.length/2:patch.rgb.length/12:0;
    for(const block of patch&&grid?[{grid,start:0,end:count}]:blocks(mesh,grid)){
      const {bits,x0,x1,y0,y1}=block.grid;
      const shading=objects.reserve(),name='/Sh'+(resources.length+1);
      const triangles=(alpha?:MeshMask)=>packed(budget,block.end-block.start,3*16384,(a,b)=>
        vertices(mesh,{grid:block.grid,start:block.start+a,end:block.start+b},alpha));
      const stream=patch?await packed(budget,count,patch.type===5?32768:4096,(a,b)=>patchRecords(patch,block.grid,a,b)):await triangles();
      budget.charge('encodedBytes',stream.data.size);
      const fields=patch?.type===5?'/VerticesPerRow '+patch.columns:'/BitsPerFlag 8';
      objects.stream(shading,'/ShadingType '+(patch?.type??4)+' /ColorSpace /DeviceRGB /BitsPerCoordinate '+bits+
        ' /BitsPerComponent 8 '+fields+' /Decode ['+[x0,x1,y0,y1].join(' ')+' 0 1 0 1 0 1] '+stream.filter,stream.data);
      resources.push(name+' '+objects.reference(shading));
      if(mask){
        const gray=objects.reserve(),alpha=await triangles(mask);
        budget.charge('encodedBytes',alpha.data.size);
        objects.stream(gray,'/ShadingType 4 /ColorSpace /DeviceGray /BitsPerCoordinate '+bits+
          ' /BitsPerComponent 8 /BitsPerFlag 8 /Decode ['+[x0,x1,y0,y1].join(' ')+' 0 1] '+alpha.filter,alpha.data);
        grays.push(name+' '+objects.reference(gray));
      }
      commands.push(name+' sh');
    }
    // Transparency groups start with unit alpha. Apply the surface opacity
    // exactly once to Do on the page, after compositing the whole layer.
    const form=objects.reserve();
    const content=new Blob([commands.join('\n')+'\nQ']);
    budget.charge('rawBytes',content.size);
    const stream=await flate(content);
    budget.charge('encodedBytes',stream.data.size);
    const header='/Type /XObject /Subtype /Form /BBox [0 0 '+width+' '+height+']';
    const draw=(id:number,group:string,refs:string[])=>objects.stream(id,header+group+
      ' /Resources << /Shading << '+refs.join(' ')+' >> >> '+stream.filter,stream.data);
    draw(form,transparencyGroup,resources);
    if(mask){
      budget.charge('rawBytes',content.size);
      budget.charge('encodedBytes',stream.data.size);
      draw(mask.id,' /Group << /S /Transparency /CS /DeviceGray /I true /K false >>',grays);
    }
    forms.push('/Fm'+forms.length+' '+objects.reference(form));
  }
  return '/XObject << '+forms.join(' ')+' >>';
}
