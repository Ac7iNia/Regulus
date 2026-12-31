import svgpath from 'svgpath';
import type {
  PublicationCommand as Command,PublicationAffine as Matrix,PublicationGroup,PublicationGeometry,
  PublicationOrigin,PublicationItem,PublicationPage,PublicationStyle
} from '@projective3d/contracts';
import {svgColor} from './publishSvg.ts';
import {pageLimit,resourceMeter,type ResourceMeter} from './vectorResources.ts';

export const identity:Matrix=[1,0,0,1,0,0];
export function transform(commands:Command[],[a,b,c,d,e,f]:Matrix):Command[]{
  return commands.map(command=>{
    const out=command.slice() as Command;
    for(let i=1;i<command.length;i+=2){
      const x=Number(command[i]),y=Number(command[i+1]);
      out[i]=a*x+c*y+e;out[i+1]=b*x+d*y+f;
    }
    return out;
  });
}
export function pathCommands(path:string){
  const commands:Command[]=[];
  const parsed=svgpath(path).abs().unshort().unarc();
  if((parsed as {err?:string}).err)throw new Error('矢量路径无效');
  parsed.iterate((s,_i,x,y)=>{
    switch(s[0]){
      case 'M':case 'L':case 'C':commands.push(s);break;
      case 'H':commands.push(['L',s[1],y]);break;
      case 'V':commands.push(['L',x,s[1]]);break;
      case 'Z':case 'z':commands.push(['Z']);break;
      case 'Q':{
        const [,a,b,c,d]=s;
        commands.push(['C',(x+2*a)/3,(y+2*b)/3,(c+2*a)/3,(d+2*b)/3,c,d]);break;
      }
      default:throw new Error('不支持的矢量路径');
    }
  });
  return commands;
}
export function rectangle(x:number,y:number,w:number,h:number):Command[]{
  return [['M',x,y],['L',x+w,y],['L',x+w,y+h],['L',x,y+h],['Z']];
}
function bounds(commands:Command[]):PublicationItem['boundsPt']{
  let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity;
  for(const cmd of commands)for(let i=1;i<cmd.length;i+=2){
    const x=Number(cmd[i]),y=Number(cmd[i+1]);
    l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
  }
  return [l,t,r,b];
}
function linearRGB(input:string):PublicationStyle['linearRGB']{
  let color=svgColor(input).toLowerCase();
  if(color==='white')color='#ffffff';
  if(color==='black')color='#000000';
  if(color.startsWith('rgb'))color='#'+color.match(/\d+/g)!.map(n=>Number(n).toString(16).padStart(2,'0')).join('');
  if(color.length===4)color='#'+[...color.slice(1)].map(c=>c+c).join('');
  if(!/^#[a-f0-9]{6}$/.test(color))throw new Error('绘图颜色无效');
  return [1,3,5].map(i=>{
    const v=parseInt(color.slice(i,i+2),16)/255;
    return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
  }) as PublicationStyle['linearRGB'];
}
export function srgb(v:number){return v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055;}
export function srgbByte(v:number){return Math.round(255*srgb(v));}
export function srgbHex(rgb:PublicationStyle['linearRGB']){
  return '#'+rgb.map(v=>srgbByte(v).toString(16).padStart(2,'0')).join('');
}
export type Style={color:string;linearRGB?:PublicationStyle['linearRGB'];opacity?:number;width?:number;dash?:number[];phase?:number;round?:boolean};
// Bucket only. Even a full digest collision must pass an ordered comparison.
function pathKey({commands,rule,sourceCircle:c}:PublicationGeometry){
  const prefix=rule+'/'+(c?[c.cx,c.cy,c.radius].join(','):'')+'/';
  if(commands.length<=32)return prefix+JSON.stringify(commands);
  const value=new Float64Array(1),words=new Uint32Array(value.buffer);
  let hash=0;
  for(let start=0;start<commands.length;start+=1024){
    let block=0;
    const end=Math.min(start+1024,commands.length);
    for(let i=start;i<end;i++){
      const cmd=commands[i];
      block=Math.imul(block^cmd[0].charCodeAt(0),16777619);
      for(let j=1;j<cmd.length;j++){
        value[0]=Number(cmd[j])||0;
        block=Math.imul(Math.imul(block^words[0],16777619)^words[1],16777619);
      }
    }
    hash=Math.imul(hash^block,16777619);
  }
  return prefix+commands.length+'/'+hash;
}
function sameGeometry(a:PublicationGeometry,b:PublicationGeometry){
  const c=a.sourceCircle,d=b.sourceCircle;
  return a.rule===b.rule&&c?.cx===d?.cx&&c?.cy===d?.cy&&c?.radius===d?.radius&&
    a.commands.length===b.commands.length&&a.commands.every((cmd,i)=>{
      const other=b.commands[i];
      return cmd.length===other.length&&cmd.every((n,j)=>n===other[j]);
    });
}
export function pageBuilder(width:number,height:number,byteBudget=pageLimit,template?:PublicationPage){
  const group=(origin:PublicationOrigin,clipIds:number[]=[]):PublicationGroup=>({
    kind:'group',origin,boundsPt:[0,0,width,height],clipIds,items:[]
  });
  const page:PublicationPage=template??{version:1,sizePt:[width,height],outputColorSpace:'sRGB',
    resources:{paths:[],styles:[],clips:[]},root:group({part:'page'}),diagnostics:[]};
  const {paths,styles,clips}=page.resources;
  const pathKeys=new Map<string,number[]>(),styleKeys=new Map<string,number>(),clipKeys=new Map<string,number>();
  const budget=resourceMeter('layout',{pageBytes:byteBudget});
  // Resume from a structured clone containing the measured text and crop.
  // Charge the existing resources before allocating any geometry for ink.
  if(template){
    inspectPage(template,budget);
    paths.forEach((geometry,id)=>{
      const key=pathKey(geometry),bucket=pathKeys.get(key);
      if(bucket)bucket.push(id);else pathKeys.set(key,[id]);
    });
    styles.forEach((s,id)=>styleKeys.set(JSON.stringify(s),id));
    clips.forEach((c,id)=>clipKeys.set([c.pathId,...c.transform].join(','),id));
  }
  const {checkLength}=budget;
  function path(commands:Command[],rule:PublicationGeometry['rule']='nonzero',sourceCircle?:PublicationGeometry['sourceCircle']){
    checkLength(commands.length);
    const geometry={commands,rule,sourceCircle};
    const key=pathKey(geometry),bucket=pathKeys.get(key);
    if(bucket)for(const id of bucket)if(sameGeometry(geometry,paths[id]))return id;
    budget.register(commands);
    budget.charge('pageBytes',64);
    const id=paths.push(geometry)-1;
    if(bucket)bucket.push(id);else pathKeys.set(key,[id]);
    return id;
  }
  function clip(pathId:number,matrix:Matrix=identity){
    const key=[pathId,...matrix].join(',');
    const known=clipKeys.get(key);
    if(known!==undefined)return known;
    budget.charge('pageBytes',64);
    const id=clips.push({pathId,transform:[...matrix]})-1;
    clipKeys.set(key,id);return id;
  }
  function paint(parent:PublicationGroup,pathId:number,origin:PublicationOrigin,pen:Style,clipIds:number[]=[],
    glyph?:{transform:Matrix;sizePt:number},surface=false,mesh?:import('@projective3d/contracts').PublicationMesh){
    const {color,opacity=1,width,dash=[],phase=0,round=true}=pen;
    budget.charge('pageBytes',128+8*clipIds.length);
    if(mesh){
      budget.buffer(mesh.xy);budget.buffer(mesh.rgb);budget.buffer(mesh.indices);
      if(mesh.alpha)budget.buffer(mesh.alpha);
      if(mesh.patches){budget.buffer(mesh.patches.xy);budget.buffer(mesh.patches.rgb);}
    }
    const style:PublicationStyle={linearRGB:pen.linearRGB?[...pen.linearRGB]:linearRGB(color),opacity};
    if(width!==undefined)style.stroke={width,dash,phase,cap:round?'round':'butt',join:round?'round':'miter',miter:4};
    const key=JSON.stringify(style);
    let styleId=styleKeys.get(key);
    if(styleId===undefined){
      budget.charge('pageBytes',64+8*dash.length);
      styleId=styles.push(style)-1;styleKeys.set(key,styleId);
    }
    const commands=paths[pathId].commands;
    const box=bounds(glyph?transform(commands,glyph.transform):commands);
    const pad=(width??0)/2;
    const boundsPt:PublicationItem['boundsPt']=[box[0]-pad,box[1]-pad,box[2]+pad,box[3]+pad];
    const base={origin,clipIds,pathId,styleId,boundsPt};
    const item:PublicationItem=glyph?{...base,kind:'glyph',...glyph}:{...base,kind:surface?'surface':'path',...mesh&&{mesh}};
    parent.items.push(item);
    return item;
  }
  return {page,path,clip,paint,group,checkLength};
}
export type PageBuilder=ReturnType<typeof pageBuilder>;

// Revalidate every clone. Only the writer knows which references expand.
export function validatePublicationPage(page:PublicationPage,byteBudget=pageLimit){
  return inspectPage(page,resourceMeter('page',{pageBytes:byteBudget}));
}
export function inspectPage(page:PublicationPage,budget:ResourceMeter){
  function check(ok:boolean):asserts ok{if(!ok)throw new Error('出版图元或资源无效');}
  const charge=(n:number)=>budget.charge('pageBytes',n);
  const finite=(x:number)=>Number.isFinite(x)&&Math.abs(x)<=1e12;
  const unit=(x:number)=>finite(x)&&x>=0&&x<=1;
  function vector(v:number[],size:number){
    check(Array.isArray(v)&&v.length===size);
    for(const x of v)check(finite(x));
  }
  function matrix(m:Matrix){vector(m,6);check(m[0]*m[3]!==m[1]*m[2]);}
  function origin(o:PublicationOrigin){
    check(!!o&&(o.layer===undefined||Number.isSafeInteger(o.layer)));
    for(const str of [o.objectId,o.part])if(str!==undefined){check(typeof str==='string');charge(str.length*2);}
  }
  function ref<T>(array:T[],id:number){
    check(Number.isSafeInteger(id)&&id>=0&&id<array.length);
    return array[id];
  }
  check(page.version===1&&page.outputColorSpace==='sRGB'&&page.root.kind==='group');
  check(page.dpi===undefined||finite(page.dpi)&&page.dpi>=72&&page.dpi<=2400);
  vector(page.sizePt,2);
  check(page.sizePt.every(x=>x>=.0001&&x<=14400));
  const {paths,styles,clips}=page.resources;
  for(const array of [paths,styles,clips,page.diagnostics]){check(Array.isArray(array));charge(array.length*64);}
  for(const d of page.diagnostics){
    origin(d.origin);check(typeof d.reason==='string');charge(d.reason.length*2);
    if(d.boundsPt){
      vector(d.boundsPt,4);check(d.boundsPt[0]<=d.boundsPt[2]&&d.boundsPt[1]<=d.boundsPt[3]);
    }
  }
  for(const {commands,rule,sourceCircle} of paths){
    check(rule==='evenodd'||rule==='nonzero');
    check(Array.isArray(commands)&&commands[0]?.[0]==='M');
    if(sourceCircle)check(finite(sourceCircle.cx)&&finite(sourceCircle.cy)&&finite(sourceCircle.radius)&&sourceCircle.radius>0);
    if(!budget.register(commands))continue;
    let open=false;
    for(const cmd of commands){
      const op=cmd[0];
      check(Array.isArray(cmd)&&cmd.length===(op==='C'?7:op==='M'||op==='L'?3:op==='Z'?1:-1));
      check(open||op==='M');
      open=op!=='Z';
      for(let i=1;i<cmd.length;i++)check(finite(cmd[i] as number));
    }
  }
  for(const {stroke,linearRGB,opacity} of styles){
    vector(linearRGB,3);check(linearRGB.every(unit)&&unit(opacity));
    if(!stroke)continue;
    const {width,dash,phase,cap,join,miter}=stroke;
    charge(8*dash.length);
    check(finite(width)&&width>0&&finite(phase)&&finite(miter)&&miter>=1);
    check(['round','butt','square'].includes(cap)&&['round','miter','bevel'].includes(join));
    vector(dash,dash.length);
    check(!dash.length||dash.length%2===0&&dash.every(x=>x>=0)&&dash.some(x=>x>0));
  }
  for(const clip of clips){matrix(clip.transform);ref(paths,clip.pathId);}
  const active=new Set<PublicationItem>();
  function visit(item:PublicationItem,depth:number){
    check(depth<=48&&!active.has(item));
    budget.owner(item.origin?.objectId);
    charge(128);origin(item.origin);vector(item.boundsPt,4);
    check(item.boundsPt[0]<=item.boundsPt[2]&&item.boundsPt[1]<=item.boundsPt[3]);
    check(Array.isArray(item.clipIds));
    charge(8*item.clipIds.length);
    for(const id of item.clipIds)ref(clips,id);
    if(item.kind==='group'){
      check(Array.isArray(item.items));active.add(item);
      for(const child of item.items)visit(child,depth+1);
      active.delete(item);
    }else{
      check(item.kind==='path'||item.kind==='surface'||item.kind==='glyph');
      const style=ref(styles,item.styleId);
      if(item.kind!=='glyph'){
        if(item.grid){
          const {spacing,x,y}=item.grid;
          check(!!style.stroke&&finite(x)&&finite(y)&&finite(spacing)&&spacing>0);
        }
        if(item.gradient){
          const {type,coords,stops}=item.gradient;
          vector(coords,4);
          check(!item.mesh&&(type==='linear'?coords[0]!==coords[2]||coords[1]!==coords[3]:
            type==='radial'&&coords[2]>0)&&Array.isArray(stops)&&stops.length>=2&&stops.length<=1024);
          if(style.stroke){
            const {commands}=ref(paths,item.pathId);
            check(item.kind==='path'&&!item.grid&&type==='linear'&&commands.length===2&&commands[1][0]==='L'&&
              stops[0][0]===0&&stops.at(-1)![0]===1);
          }
          charge(64*stops.length);
          let last=-1;
          for(const [v,hex] of stops){
            check(unit(v)&&last<v&&typeof hex==='string'&&/^#[0-9a-f]{6}$/i.test(hex));
            last=v;
          }
        }
      }
      if('mesh' in item&&item.mesh){
        const {xy,rgb,indices,alpha}=item.mesh;
        check(item.kind==='surface'&&!style.stroke&&xy instanceof Float64Array&&rgb instanceof Float32Array&&
          indices instanceof Uint32Array&&xy.length%2===0&&3*xy.length===2*rgb.length&&indices.length>0&&indices.length%3===0);
        budget.buffer(xy);budget.buffer(rgb);budget.buffer(indices);
        check(xy.every(finite)&&rgb.every(unit)&&indices.every(i=>2*i<xy.length));
        if(alpha!==undefined){
          check(alpha instanceof Float32Array&&alpha.length*2===xy.length);
          budget.buffer(alpha);
          check(alpha.every(unit));
        }
        const patch=item.mesh.patches;
        if(patch!==undefined){
          check(!!patch&&[5,6,7].includes(patch.type)&&patch.xy instanceof Float64Array&&patch.rgb instanceof Float32Array);
          const {type,columns,xy:points,rgb:colors}=patch;
          budget.buffer(points);budget.buffer(colors);
          check(points.length>0&&points.every(finite)&&colors.every(unit));
          if(type===5){
            check(columns!==undefined&&Number.isSafeInteger(columns)&&columns>=2&&points.length>=4*columns&&
              points.length%(2*columns)===0&&colors.length*2===points.length*3);
          }else{
            const stride=type===6?24:32;
            check(points.length%stride===0&&colors.length===points.length/stride*12);
          }
        }
      }
      ref(paths,item.pathId);
      charge(16);
      if(item.kind==='glyph'){matrix(item.transform);check(finite(item.sizePt)&&item.sizePt>0);}
    }
  }
  visit(page.root,0);
  budget.owner();
  return budget.snapshot();
}
