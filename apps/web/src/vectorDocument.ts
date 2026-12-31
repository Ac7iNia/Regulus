import {reusableOutlines} from './pdfOutlines.ts';
import {svg} from './vectorSvg.ts';
import type {PublicationCommand as Command,PublicationMesh,PublicationPage,PublicationRule,PublicationStyle,PublicationItem} from '@projective3d/contracts';
import {vectorPdfSize} from './publishPdf.ts';
import {flate,pdfPageObjects} from './pdfObjects.ts';
import {shadingForms,transparencyGroup,type MeshMask} from './pdfShading.ts';
import {identity,inspectPage,pathCommands,srgb,srgbHex,transform} from './vectorModel.ts';
import {asciiParts,joinCommands,resourceMeter,type PublicationLimits,type ResourceMeter} from './vectorResources.ts';

type Stroke=NonNullable<PublicationStyle['stroke']>;
export type Pen={color:string;opacity:number;line?:number;dash?:readonly number[];phase?:number;cap?:Stroke['cap'];join?:Stroke['join'];miter?:number};
export type Path={d:string;pen:Pen;clips?:readonly string[]};
type Shape={d:Command[];rule:PublicationRule;commandCount?:number};
function changed(previous:Shape[]|undefined,next:Shape[]){
  return !previous||previous.length!==next.length||next.some((c,i)=>c!==previous[i]);
}
export type Drawing=Shape&{owner?:string;layer?:number;style?:number;pen:Pen;clips:Shape[];mesh?:PublicationMesh;
  linearRGB?:PublicationStyle['linearRGB'];
  source?:{id:number;commands:Command[];matrix?:import('@projective3d/contracts').PublicationAffine};
  gradient?:import('@projective3d/contracts').PublicationGradient;
  grid?:{spacing:number;x:number;y:number};group?:number[]};
export type VectorTarget='pdf'|'tikz'|'svg'|'tikzProof';

function format(n:number,places=6){
  if(!Number.isFinite(n)||Math.abs(n)>1e12)throw new Error('矢量坐标超出范围, 请调整取景');
  const value=n.toFixed(places).replace(/\.?0+$/,'');
  return value==='-0'?'0':value;
}
const pair=(x:number,y:number)=>'('+format(x)+','+format(y)+')';
function placesFor(dpi=600){
  // Keep the same micro-point grid on independent paths and clips. A
  // coarser DPI-only grid can weld spans that the fitter kept separate.
  return Math.max(6,Math.ceil(Math.log10(dpi/(.004*72))));
}
function pathCode(d:Command[],target:VectorTarget,places:number,budget:ResourceMeter){
  if(d.length>150000&&target==='tikz')throw Error('单条路径超出 TeX 容量, 请使用 PDF');
  if(places<=6&&target==='pdf'){
    // Do not collapse tiny commands when rounding the physical page.
    let previous:number[]|undefined;
    for(const cmd of d){
      if(cmd[0]==='Z'){previous=undefined;continue;}
      for(let k=1;k<cmd.length;k+=2){
        const x=+cmd[k],y=+cmd[k+1];
        if(previous&&Math.hypot(x-previous[0],y-previous[1])<2*10**(-places))places=8;
        previous=[x,y];
      }
    }
  }
  return joinCommands(d,budget,(command,index)=>{
    const op=command[0],v=command.slice(1) as number[];
    if(op==='Z')return target==='tikz'?'--cycle':target==='pdf'?'h':'Z';
    if(target==='tikz'){
      if(v.some(n=>Math.abs(n)>16320))throw new Error('线条超出 TeX 坐标范围, 请使用 PDF');
      // Keep long contour lines below the TeX input buffer limit.
      const prefix=index&&index%32===0?'\n':'';
      return prefix+(op==='C'?'.. controls '+pair(v[0],v[1])+' and '+pair(v[2],v[3])+' .. '+pair(v[4],v[5]):
        (op==='M'?'':'--')+pair(v[0],v[1]));
    }
    const args=v.map(n=>format(n,places)).join(' ');
    return target==='svg'?op+args:args+' '+op.toLowerCase();
  });
}
function rgb(hex:string){
  if(!/^#[0-9a-f]{6}$/i.test(hex))throw new Error('绘图颜色无效');
  return [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
}
function* legacy(paths:Path[]):Generator<Drawing>{
  const shape=(d:string):Shape=>({d:pathCommands(d),rule:'nonzero'});
  for(const {d,pen,clips} of paths)yield {...shape(d),pen,clips:clips?.map(shape)??[]};
}
export function vectorPdf(paths:Path[],width:number,height:number,scale:number){
  const page=vectorPdfSize(width,height,scale);
  return pdf(legacy(paths),page,page.width/width);
}
export function tikzDocument(paths:Path[],width:number,height:number){
  return tikz(legacy(paths),width,height,Math.min(.75,720/Math.max(width,height)));
}

function pdfCommands(paths:Iterable<Drawing>,page:{width:number;height:number},unit:number,budget:ResourceMeter,places=6,compact=false){
  const {objects,finish}=pdfPageObjects(page);
  const meshes:PublicationMesh[]=[];
  const masks=new Map<number,MeshMask>();
  const k=format(unit,9);
  const lines=asciiParts(budget,'\n');
  const matrix=k+' 0 0 -'+k+' 0 '+format(page.height);
  lines.push('q',matrix+' cm','1 J 1 j');
  // Shading pattern matrices map directly to default PDF user space.
  // Use the same page transform as the centreline, including its Y flip.
  const patterns:string[]=[];
  function strokePattern({coords,stops}:NonNullable<Drawing['gradient']>){
    budget.charge('expansionBytes',256+160*stops.length);
    const axis=coords.map(n=>format(n,10)),bounds=stops.map(([t])=>format(t,12));
    if(axis[0]===axis[2]&&axis[1]===axis[3]||bounds.some((t,i)=>i&&t===bounds[i-1]))
      throw Error('矢量笔画渐变超出坐标精度');
    const colors=stops.map(([,hex])=>rgb(hex).map(c=>format(c/255)).join(' '));
    const functions=colors.slice(1).map((c,i)=>
      '<< /FunctionType 2 /Domain [0 1] /C0 ['+colors[i]+'] /C1 ['+c+'] /N 1 >>');
    const dict='/Type /Pattern /PatternType 2 /Matrix ['+matrix+'] '+
      '/Shading << /ShadingType 2 /ColorSpace /DeviceRGB /Coords ['+axis.join(' ')+'] /Extend [true true] '+
      '/Function << /FunctionType 3 /Domain [0 1] /Functions ['+functions.join(' ')+'] '+
      '/Bounds ['+bounds.slice(1,-1).join(' ')+'] /Encode ['+'0 1 '.repeat(functions.length)+'] >> >>';
    budget.charge('rawBytes',dict.length);
    budget.charge('encodedBytes',dict.length);
    const id=objects.reserve(),name='/P'+patterns.length;
    objects.define(id,dict);
    patterns.push(name+' '+objects.reference(id));
    return '/Pattern CS '+name+' SCN';
  }
  const alpha=new Map<string,string>();
  // Run the same state transition before transforming or formatting a
  // potentially very large sequence of alternating masks.
  let previous:Shape[]|undefined;
  const drawings=Array.from(paths,item=>{
    budget.owner(item.owner);
    budget.charge('workBytes',192);
    budget.references(item.clips.length);
    if(changed(previous,item.clips)){
      for(const c of item.clips)budget.commands(c.commandCount??c.d.length,true);
      previous=item.clips;
    }
    return item;
  });
  const encode=(d:Command[])=>pathCode(d,'pdf',places,budget);
  const {calls,forms}=reusableOutlines(compact?drawings:[],objects,encode,n=>format(n),budget);
  function clipPath({d,rule}:Shape){
    return encode(d)+(rule==='evenodd'?' W* n':' W n');
  }
  let active:Shape[]|undefined,lastState='';
  for(const item of drawings){
    const {pen,clips,rule,mesh}=item;
    budget.owner(item.owner);
    const {line,dash,color,phase=0,cap='round',join='round',miter=4}=pen;
    const opacity=format(pen.opacity);
    if(!mesh?.alpha&&!alpha.has(opacity))alpha.set(opacity,'/A'+alpha.size);
    if(changed(active,clips)){
      if(active)lines.push('Q');
      lines.push('q');
      for(const clip of clips)lines.push(clipPath(clip));
      active=clips;lastState='';
    }
    if(mesh){
      const patch=mesh.alpha?undefined:mesh.patches;
      budget.commands(item.d.length,true);
      budget.charge('expansionBytes',Math.max(12*mesh.indices.length,patch?patch.xy.byteLength+patch.rgb.byteLength:0));
      let state=alpha.get(opacity);
      if(mesh.alpha){
        // Each sample carries absolute opacity. Factor out the peak once
        // so the mask can use the full grey scale even on faint surfaces.
        let peak=0;
        for(const value of mesh.alpha)peak=Math.max(peak,value);
        budget.charge('expansionBytes',10*mesh.indices.length);
        masks.set(meshes.length,{id:objects.reserve(),peak:Math.ceil(peak*1e6)/1e6});
        state='/M'+meshes.length;
      }
      lines.push('q',clipPath(item),state+' gs','/Fm'+meshes.length+' Do','Q');
      meshes.push(mesh);
      continue;
    }
    const channels=item.linearRGB?item.linearRGB.map(srgb):rgb(color).map(x=>x/255);
    const ink=channels.map(x=>format(x)).join(' ');
    if(dash?.length)budget.charge('expansionBytes',16*dash.length);
    const state=[alpha.get(opacity)+' gs',line&&item.gradient?strokePattern(item.gradient):ink+(line?' RG':' rg')];
    if(line)state.push(['butt','round','square'].indexOf(cap)+' J '+['miter','round','bevel'].indexOf(join)+' j '+format(miter)+' M',
      format(line)+' w ['+(dash?.map(n=>format(n)).join(' ')??'')+'] '+format(phase)+' d');
    const next=state.join(' ');
    if(lastState!==next){lines.push(next);lastState=next;}
    // Reuse graphics state only. Every mark keeps its own compositing operation.
    const call=calls.get(item);
    if(call){budget.charge('expansionBytes',64);lines.push(call);}
    else{
      const d=item.d;
      budget.commands(d.length);
      lines.push(encode(d),line?'S':rule==='evenodd'?'f*':'f');
    }
  }
  budget.owner();
  if(active)lines.push('Q');
  const states=Array.from(alpha,([a,key])=>{
    const id=objects.reserve();
    objects.define(id,'/Type /ExtGState /ca '+a+' /CA '+a);
    return key+' '+objects.reference(id);
  });
  for(const [index,{id,peak}] of masks){
    const gs=objects.reserve();
    objects.define(gs,'/Type /ExtGState /ca '+format(peak)+' /CA '+format(peak)+
      ' /SMask << /S /Luminosity /G '+objects.reference(id)+' /BC [0] >>');
    states.push('/M'+index+' '+objects.reference(gs));
  }
  lines.push('Q');
  const resources='/ExtGState << '+states.join(' ')+' >>'+(patterns.length?' /Pattern << '+patterns.join(' ')+' >>':'');
  return {objects,finish,meshes,masks,forms,resources,content:lines.blob()};
}
function pdf(paths:Iterable<Drawing>,page:{width:number;height:number},unit:number,budget=resourceMeter('pdf')){
  const {finish,resources,content}=pdfCommands(paths,page,unit,budget);
  return finish(resources,content);
}

// XeTeX retains a token for each character of the PDF specials. Copies of
// the finished box in standalone and LaTeX can exhaust the default 5M words.
// Only our one-page standalone file can transfer ownership to the primitive.
// The background hook supplies PGF's ExtGState and color space resources.
// Dense outlined text can exhaust XeTeX even before shipout. Share the
// special prefix across at most 16 consecutive PGF path operators. Keep
// their original numeric tokens, and flush before any clip or paint. Leave
// PGF's own buffered mode, included documents and other engines untouched.
const largeXePage=String.raw`% Avoid copies of the complete page on XeTeX. Keep PGF's page resources.
\makeatletter
\onlyifstandalone{%
  \ifdefined\XeTeXversion
  \ifdefined\sa@placebox
  \ifdefined\sa@box
  \ifdefined\UseHook
  \ifcsname tex_shipout:D\endcsname
    \def\sa@placebox{%
      \global\pdfpagewidth=\wd\sa@box
      \global\pdfpageheight=\ht\sa@box
      \csname tex_shipout:D\endcsname\hbox{%
        \special{papersize=\the\pdfpagewidth,\the\pdfpageheight}%
        \UseHook{shipout/background}%
        \box\sa@box}}%
  \fi\fi\fi\fi\fi}
\onlyifstandalone{%
  \@ifundefined{XeTeXversion}{}{%
  \@ifundefined{ifpgfsysprotocol@buffered}{}{%
  \ifdefined\pgfsyssoftpath@invokecurrentpath
  \ifdefined\pgfsysprotocol@literal
  \ifdefined\pgfsysprotocol@literalbuffered
  \ifdefined\pgfsysprotocol@flushcurrentprotocol
    \newcount\regulus@batch
    \let\regulus@draw\pgfsyssoftpath@invokecurrentpath
    \def\regulus@op#1{%
      \pgfsysprotocol@literalbuffered{#1}%
      \advance\regulus@batch by 1
      \ifnum\regulus@batch=16
        \pgfsysprotocol@flushcurrentprotocol
        \regulus@batch=0
      \fi}%
    \def\pgfsyssoftpath@invokecurrentpath{%
      \ifpgfsysprotocol@buffered
        \regulus@draw
      \else
        \begingroup
          \let\pgfsysprotocol@literal\regulus@op
          \regulus@draw
          \pgfsysprotocol@flushcurrentprotocol
        \endgroup
      \fi}%
  \fi\fi\fi\fi}}}
\makeatother`;

function tikz(paths:Iterable<Drawing>,width:number,height:number,k:number,places=6,budget=resourceMeter('tikz')){
  const unit=format(k,8)+'bp';
  const colors=new Map<string,string>();
  const definitions=asciiParts(budget,'\n'),commands=asciiParts(budget,'\n');
  definitions.push('% Regulus. Compile with pdfLaTeX, XeLaTeX or LuaLaTeX.',
    '\\documentclass[tikz,border=0pt]{standalone}');
  const begin=definitions.length;
  definitions.push('\\begin{document}');
  commands.push(
    '\\begin{tikzpicture}[x='+unit+',y=-'+unit+',line cap=round,line join=round]',
    '\\path[use as bounding box] (0,0) rectangle '+pair(width,height)+';',
    '\\clip (0,0) rectangle '+pair(width,height)+';');
  let ancestors:number[]=[],active:Shape[]=[];
  for(const {d,pen,clips,rule,group=[],owner} of paths){
    budget.owner(owner);
    budget.references(clips.length);
    budget.commands(d.length);
    let common=0;
    while(common<group.length&&group[common]===ancestors[common])common++;
    let keep=0;
    if(common===group.length&&common===ancestors.length)
      while(keep<clips.length&&clips[keep]===active[keep])keep++;
    for(let i=keep;i<active.length;i++)commands.push('\\end{scope}');
    active=clips;
    for(let i=common;i<ancestors.length;i++)commands.push('\\end{scope}');
    for(let i=common;i<group.length;i++)commands.push('\\begin{scope}');
    ancestors=group;
    const {color,opacity,line,dash,phase=0,cap='round',join='round',miter=4}=pen;
    if(!colors.has(color)){
      const key='pcolor'+colors.size;
      colors.set(color,key);
      definitions.push('\\definecolor{'+key+'}{RGB}{'+rgb(color).join(',')+'}');
    }
    for(let i=keep;i<clips.length;i++){
      const clip=clips[i];
      const outline=clip.d;
      budget.commands(outline.length,true);
      commands.push('\\begin{scope}');
      if(clip.rule==='evenodd')commands.push('\\pgfseteorule');
      commands.push('\\clip '+pathCode(outline,'tikz',places,budget)+';');
      if(clip.rule==='evenodd')commands.push('\\pgfsetnonzerorule');
    }
    const attrs=[(line?'draw=':'fill=')+colors.get(color)];
    if(opacity!==1)attrs.push('opacity='+format(opacity));
    if(rule==='evenodd')attrs.push('even odd rule');
    if(line){
      if(dash?.length)budget.charge('expansionBytes',16*dash.length);
      attrs.push('line width='+format(line*k)+'bp','line cap='+ (cap==='square'?'rect':cap),'line join='+join,'miter limit='+format(miter));
      if(dash?.length)attrs.push('dash pattern='+dash.map((v,i)=>(i%2?'off ':'on ')+format(v*k)+'bp').join(' '),'dash phase='+format(phase*k)+'bp');
    }
    commands.push('\\path['+attrs.join(',')+'] '+pathCode(d,'tikz',places,budget)+';');
  }
  for(const _ of active)commands.push('\\end{scope}');
  for(const _ of ancestors)commands.push('\\end{scope}');
  commands.push('\\end{tikzpicture}','\\end{document}','');
  definitions.push('');
  // Keep ordinary files unchanged. Replacing the preamble through asciiParts
  // also charges its extra bytes to the existing output budget.
  if(budget.snapshot().rawBytes>=2*1024*1024)definitions.replace(begin,largeXePage+'\n\\begin{document}');
  return new Blob([definitions.blob(),commands.blob()],{type:'application/x-tex;charset=utf-8'});
}
function pageDrawings(page:PublicationPage,budget:ResourceMeter,allowMesh:boolean,proof=false){
  inspectPage(page,budget);
  const {paths,styles,clips}=page.resources;
  // Transform only on an actual clip write, never for unused resources.
  const masks=new Map<number,Shape>();
  function mask(id:number):Shape{
    const known=masks.get(id);
    if(known)return known;
    const {pathId,transform:m}=clips[id];
    const {commands,rule}=paths[pathId];
    const plain=m.every((n,i)=>n===identity[i]);
    budget.charge('workBytes',128);
    const shape={get d(){return plain?commands:transform(commands,m);},rule,commandCount:commands.length};
    masks.set(id,shape);
    return shape;
  }
  let serial=0;
  function* visit(item:PublicationItem,parents:Shape[],group:number[]):Generator<Drawing>{
    let clips=parents;
    if(item.clipIds.length){
      budget.charge('workBytes',8*(parents.length+item.clipIds.length));
      clips=parents.slice();
      for(const id of item.clipIds)clips.push(mask(id));
    }
    if(item.kind==='group'){
      const sub=[...group,serial++];
      for(const child of item.items)yield* visit(child,clips,sub);
      return;
    }
    const {commands,rule}=paths[item.pathId],{linearRGB,opacity,stroke}=styles[item.styleId];
    const pen={color:srgbHex(linearRGB),opacity,...stroke,line:stroke?.width};
    const mesh=item.kind==='surface'?item.mesh:undefined;
    if(mesh&&!allowMesh){
      const target=budget.snapshot().target;
      const format=target==='svg'?'SVG':target==='pdf'?'PDF':'TiKZ';
      const owner=item.origin.objectId??'曲面';
      throw new Error(format+' ('+owner+') '+(target==='pdf'?'带光照的曲面需要异步生成矢量 PDF':'不支持曲面光照, 请使用矢量光照 PDF'));
    }
    const source={id:item.pathId,commands,matrix:item.kind==='glyph'?item.transform:undefined};
    yield {get d(){return source.matrix?transform(commands,source.matrix):commands;},
      rule,pen,linearRGB,clips,mesh,source,group,owner:item.origin.objectId,layer:item.origin.layer,style:item.styleId,...!proof&&item.kind!=='glyph'&&{gradient:item.gradient,grid:item.grid}};
  }
  // Each chord retains its own move, cap and endpoint. Do not change
  // dash origins or the number of translucent compositing operations.
  function* batched():Generator<Drawing>{
    let pending:Drawing|undefined;
    for(const item of visit(page.root,[],[])){
      const {pen,source}=item;
      const part=source&&paths[source.id];
      const batch=part&&item.owner!==undefined&&!item.grid&&!item.gradient&&!source.matrix&&pen.opacity===1&&pen.line&&
        !pen.dash?.length&&item.d.length===2&&item.d[0][0]==='M'&&item.d[1][0]==='L';
      if(pending&&batch&&pending.owner===item.owner&&pending.style===item.style&&pending.layer===item.layer&&
        pending.group===item.group&&pending.d.length<512&&pending.clips.length===item.clips.length&&
        pending.clips.every((clip,i)=>clip===item.clips[i])){
        pending.d.push(...item.d);
        continue;
      }
      if(pending)yield pending;
      pending=undefined;
      if(batch)pending={...item,d:item.d.slice(),source:undefined};
      else yield item;
    }
    if(pending)yield pending;
  }
  return batched();
}
export function encodePage(page:PublicationPage,target:VectorTarget,limits:PublicationLimits={}){
  const budget=resourceMeter(target,limits);
  const drawing=pageDrawings(page,budget,false,target==='tikzProof');
  const [width,height]=page.sizePt;
  switch(target){
    case 'tikzProof':
    case 'svg':return budget.finish(svg(drawing,width,height,placesFor(page.dpi),budget));
    case 'pdf':return budget.finish(pdf(drawing,{width,height},1,budget));
    case 'tikz':return budget.finish(tikz(drawing,width,height,1,placesFor(page.dpi),budget));
    default:throw new Error('不支持的出版格式');
  }
}

export async function encodePageAsync(page:PublicationPage,target:VectorTarget,limits:PublicationLimits={}):Promise<Blob>{
  if(target!=='pdf')return encodePage(page,target,limits);
  const budget=resourceMeter(target,limits);
  const drawing=pageDrawings(page,budget,true);
  const [width,height]=page.sizePt;
  const {objects,finish,resources,content,meshes,masks,forms}=pdfCommands(drawing,{width,height},1,budget,placesFor(page.dpi),true);
  const refs:string[]=[];
  for(const form of forms){
    const stream=await flate(form.data);
    budget.charge('encodedBytes',stream.data.size);
    objects.stream(form.id,form.dict+stream.filter,stream.data);
    refs.push(form.ref);
  }
  const shading=meshes.length?await shadingForms(objects,meshes,width,height,page.dpi??600,budget,masks):'';
  const xobjects=refs.length?(shading||'/XObject << >>').replace(/>>\s*$/,' '+refs.join(' ')+' >>'):shading;
  // Tiny line drawings stay readable and avoid compression setup overhead.
  const stream=meshes.length||forms.length||content.size>=8192?await flate(content):{data:content,filter:''};
  budget.charge('encodedBytes',stream.data.size);
  return budget.finish(finish(xobjects?resources+' '+xobjects:resources,stream.data,stream.filter,meshes.length?transparencyGroup:''));
}
