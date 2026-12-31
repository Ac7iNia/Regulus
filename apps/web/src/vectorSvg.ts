import type {PublicationCommand,PublicationGradient,PublicationRule} from '@projective3d/contracts';
import type {Drawing,Pen} from './vectorDocument';
import {asciiParts,joinCommands,resourceMeter,type ResourceMeter} from './vectorResources.ts';

function check(valid:boolean):asserts valid{
  if(!valid)throw new Error('SVG 图元无效');
}
function number(value:number){
  check(Number.isFinite(value)&&Math.abs(value)<=1e12);
  return String(value);
}
function color(value:string){
  check(typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value));
  return value;
}
function rule(value:PublicationRule){
  check(value==='evenodd'||value==='nonzero');
  return value;
}
function path(commands:PublicationCommand[],format:(n:number)=>string,budget:ResourceMeter){
  return joinCommands(commands,budget,command=>{
    const op=command[0];
    check(command.length===(op==='C'?7:op==='Z'?1:op==='M'||op==='L'?3:-1));
    return op+(command.slice(1) as number[]).map(format).join(' ');
  });
}
function stroke({color:ink,line,dash,phase=0,join='round',cap='round',miter=4}:Pen,scale=1){
  check(line!==undefined&&line>0&&miter>=1&&['round','miter','bevel'].includes(join)&&['round','square','butt'].includes(cap));
  const length=(x:number)=>number(x/scale);
  return 'fill="none" stroke="'+color(ink)+'" stroke-width="'+length(line)+'" stroke-linejoin="'+join+
    '" stroke-linecap="'+cap+'" stroke-miterlimit="'+number(miter)+'"'+(dash?.length?
      ' stroke-dasharray="'+dash.map(length).join(' ')+'" stroke-dashoffset="'+length(phase)+'"':'');
}
function gradientDefinition(id:string,{type,coords:[a,b,c,d],stops}:PublicationGradient){
  const radial=type==='radial';
  check((radial?c>0&&d===0:type==='linear'&&(a!==c||b!==d))&&stops.length>=2);
  const tag=radial?'radialGradient':'linearGradient';
  const coords=radial?'cx="'+number(a)+'" cy="'+number(b)+'" r="'+number(c)+'"':
    'x1="'+number(a)+'" y1="'+number(b)+'" x2="'+number(c)+'" y2="'+number(d)+'"';
  let previous=0;
  const colors=stops.map(([t,ink])=>{
    check(previous<=t&&t<=1);
    previous=t;
    return '<stop offset="'+number(t)+'" stop-color="'+color(ink)+'"/>';
  });
  return '<'+tag+' id="'+id+'" gradientUnits="userSpaceOnUse" color-interpolation="sRGB" '+coords+'>'+
    colors.join('')+'</'+tag+'>';
}

/** Use only generated local resource names. No document strings or markup
 * from the source SVG, including original IDs, enter the output document. */
export function svg(paths:Iterable<Drawing>,width:number,height:number,places=6,budget=resourceMeter('svg')):Blob{
  check(width>0&&height>0&&Number.isInteger(places)&&places>=0&&places<=15);
  const w=number(width),h=number(height);
  const format=(n:number)=>number(Number(n.toFixed(places)));
  const definitions=asciiParts(budget),body=asciiParts(budget);
  const masks=new Map<Drawing['clips'][number],string>(),gradients=new Map<string,string>();
  const shapes=new Map<PublicationCommand[],{id:string;slot:number;first:string}>();
  let uses=false;
  function gradient(g:PublicationGradient){
    const key=JSON.stringify(g),known=gradients.get(key);
    if(known)return known;
    const id='g'+gradients.size;
    definitions.push(gradientDefinition(id,g));gradients.set(key,id);
    return id;
  }
  function emit(item:Drawing){
    const {pen,source,gradient:shade,grid}=item;
    if(pen.dash?.length)budget.charge('expansionBytes',16*pen.dash.length);
    const fillRule=rule(item.rule);
    check(!item.mesh);
    if(grid&&pen.line&&item.d.length>=64&&grid.spacing>pen.line&&!pen.dash?.length){
      budget.commands(4);
      // Place the crossing in the tile centre. Using a boundary as the
      // centreline would cut the stroke in half in clipping renderers.
      const id='p'+definitions.length,half=grid.spacing/2,s=number(grid.spacing),m=number(half);
      definitions.push('<pattern id="'+id+'" patternUnits="userSpaceOnUse" x="'+number(grid.x%grid.spacing-half)+
        '" y="'+number(grid.y%grid.spacing-half)+'" width="'+s+'" height="'+s+'" viewBox="0 0 '+s+' '+s+'">'+
        '<path '+stroke(pen)+' d="M'+m+' 0V'+s+'M0 '+m+'H'+s+'"/></pattern>');
      body.push('<rect width="'+w+'" height="'+h+'" fill="url(#'+id+')"/>');
      return;
    }
    function paint(scale=1){
      if(pen.line!==undefined)return stroke(pen,scale);
      return 'fill="'+(shade?'url(#'+gradient(shade)+')':color(pen.color))+'" fill-rule="'+fillRule+'"';
    }
    // A scaled glyph must retain the page-space halo and dash lengths.
    // Non-similarity transforms on strokes and page-space gradients use
    // the flattened page geometry. Keep matrices at full precision.
    if(source&&source.commands.length>10&&!shade&&!grid){
      const matrix=source.matrix;
      const [a,b,c,d0]=matrix??[1,0,0,1];
      const scale=Math.hypot(a,b);
      if(pen.line===undefined||scale>0&&scale===Math.hypot(c,d0)&&a*c+b*d0===0){
        const transform=matrix?' transform="matrix('+matrix.map(number).join(' ')+')"':'';
        const original=source.commands,known=shapes.get(original);
        const id=known?.id??'s'+shapes.size;
        const instance='<use xlink:href="#'+id+'" '+paint(scale)+transform+'/>';
        if(known){
          budget.charge('expansionBytes',64);
          if(known.slot>=0){
            body.replace(known.slot,known.first);
            definitions.push('<path id="'+id+'" d="'+path(original,number,budget)+'"/>');
            known.slot=-1;uses=true;
          }
          body.push(instance);
          return;
        }
        // Replace the first instance in place only on an actual repeat.
        shapes.set(original,{id,slot:body.length,first:instance});
      }
    }
    const d=item.d;
    budget.commands(d.length);
    body.push('<path '+paint()+' d="'+path(d,format,budget)+'"/>');
  }
  let groups:number[]=[];
  for(const item of paths){
    const {clips,pen,group=[]}=item;
    budget.owner(item.owner);
    budget.references(clips.length);
    check(pen.opacity>=0&&pen.opacity<=1);
    let shared=0;
    while(shared<groups.length&&shared<group.length&&groups[shared]===group[shared])shared++;
    body.push('</g>'.repeat(groups.length-shared),'<g>'.repeat(group.length-shared));
    groups=group;
    for(const clip of clips){
      let id=masks.get(clip);
      if(!id){
        id='c'+masks.size;masks.set(clip,id);
        const d=clip.d;
        budget.commands(d.length,true);
        definitions.push('<clipPath id="'+id+'" clipPathUnits="userSpaceOnUse"><path clip-rule="'+rule(clip.rule)+
          '" d="'+path(d,format,budget)+'"/></clipPath>');
      }
      body.push('<g clip-path="url(#'+id+')">');
    }
    // Never coalesce neighbouring translucent paints. Their overlap is
    // composited once per item, even for identical paths and colours.
    const alpha=pen.opacity!==1;
    if(alpha)body.push('<g opacity="'+number(pen.opacity)+'">');
    emit(item);
    body.push('</g>'.repeat(clips.length+Number(alpha)));
  }
  const opening='<svg xmlns="http://www.w3.org/2000/svg"'+(uses?' xmlns:xlink="http://www.w3.org/1999/xlink"':'')+
    ' width="'+w+'pt" height="'+h+'pt" viewBox="0 0 '+w+' '+h+'">';
  const closing='</g>'.repeat(groups.length)+'</svg>';
  budget.charge('rawBytes',opening.length+closing.length+(definitions.length?'<defs></defs>'.length:0));
  const defs=definitions.length?['<defs>',definitions.blob(),'</defs>']:[];
  return new Blob([opening,...defs,body.blob(),closing],{type:'image/svg+xml;charset=utf-8'});
}
