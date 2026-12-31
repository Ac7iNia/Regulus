import type {PublicationCommand,PublicationGroup} from '@projective3d/contracts';
import type {PlanePrimitive} from './publishPlane.ts';
import type {PageComposition} from './publishPage.ts';
import {pageBuilder,rectangle,pathCommands,transform,validatePublicationPage} from './vectorModel.ts';
import {grid,placeMarks,placeText} from './vectorLayout.ts';
import {labelUnit,type DrawingWindow} from './publicationSettings.ts';
import {drawingPlacement} from './vectorPlacement.ts';
import {labelPainter,type LabelLayout} from './vectorLabelLayout.ts';

type PlaneRequest={width:number;height:number;pageWidthPt?:number;pageHeightPt?:number;fixedStyle?:boolean;
  labelLayout?:LabelLayout;
  fontSize?:number;labelSizePt?:number;halo?:boolean;
  crop?:{left:number;top:number;width:number;height:number};transparent?:boolean;dpi?:number;
  drawing:PlanePrimitive[];placement?:DrawingWindow;composition?:PageComposition};

function circle(cx:number,cy:number,r:number){
  const commands:PublicationCommand[]=[['M',cx+r,cy]];
  const count=8,step=Math.PI*2/count,k=r*4/3*Math.tan(step/4);
  for(let i=0;i<count;i++){
    const a=i*step,b=(i+1)*step;
    const x=cx+r*Math.cos(b),y=cy+r*Math.sin(b);
    commands.push(['C',cx+r*Math.cos(a)-k*Math.sin(a),cy+r*Math.sin(a)+k*Math.cos(a),
      x+k*Math.sin(b),y-k*Math.cos(b),x,y]);
  }
  commands.push(['Z']);return commands;
}
export async function buildPlanePage(request:PlaneRequest,signal:AbortSignal){
  signal.throwIfAborted();
  const {width,height,drawing,composition,placement}=request;
  const crop=request.crop??{left:0,top:0,width,height};
  const {w,h,pos,left,top,right,bottom,unit:paperUnit,styleUnit:unit}=
    drawingPlacement({...request,width:crop.width,height:crop.height,drawing:placement});
  // Unlike projected camera ink, sheet primitives are in uncropped coordinates.
  const source=placement?.crop??crop,k=pos.k,dx=pos.x-source.left*k,dy=pos.y-source.top*k;
  const builder=pageBuilder(w,h);
  const drawLabel=labelPainter(builder,request.labelLayout,[left,top,right,bottom]);
  const {page,path,clip,paint}=builder;
  const paper=path(rectangle(0,0,w,h));
  if(request.dpi)page.dpi=request.dpi;
  if(!request.transparent)paint(page.root,paper,{part:'paper'},{color:'white'});
  const scene=builder.group({part:'plane'},[clip(path(rectangle(left,top,right-left,bottom-top)))]);
  page.root.items.push(scene);
  const patterns=new Map<string,PlanePrimitive>();
  const halo=request.halo??true,legacy=request.labelSizePt===undefined&&request.fontSize===undefined;
  function stroke(a:PlanePrimitive['attrs']){
    return {color:a.stroke,width:unit*Number(a['stroke-width']??1),round:a['stroke-linecap']==='round',
      dash:a['stroke-dasharray']?.split(' ').map(n=>unit*Number(n))};
  }
  async function visit(nodes:PlanePrimitive[],parent:PublicationGroup,inherited='black'){
    for(const node of nodes){
      signal.throwIfAborted();
      const {tag,attrs:a,children,label}=node;
      const origin={objectId:node.objectId??parent.origin.objectId,part:tag};
      const fill=a.fill??inherited;
      const x=dx+Number(a.x??0)*k,y=dy+Number(a.y??0)*k;
      if(label){
        await drawLabel({objectId:origin.objectId,text:label.text,direction:label.direction},parent,origin,label.marks,label.color,
          {x:label.x*k+dx,y:label.y*k+dy,k:labelUnit(request,unit,label.size)},
          halo,label.size,signal,legacy);
      }else if(tag==='pattern')patterns.set(a.id,node);
      else if(tag==='defs'||tag==='g'){
        const group=builder.group(origin);
        await visit(children,group,fill);
        if(group.items.length)parent.items.push(group);
      }else if(tag==='text'){
        const size=Number(a['font-size']);
        await placeMarks(builder,parent,origin,[{text:node.text??'',size,x:0,y:0,family:a['font-family'],
          italic:a['font-style']==='italic',bold:a['font-weight']==='bold'}],fill,
          {x,y,k:labelUnit(request,unit,size)},halo,size,signal,undefined,legacy);
      }else{
        let id:number;
        if(tag==='circle'){
          const cx=dx+Number(a.cx??0)*k,cy=dy+Number(a.cy??0)*k,radius=Number(a.r)*(fill==='none'?k:unit);
          if(!radius)continue;
          id=path(circle(cx,cy,radius),'nonzero',{cx,cy,radius});
        }else if(tag==='rect'){
          id=path(rectangle(x,y,a.width==='100%'?width*k:Number(a.width)*k,a.height==='100%'?height*k:Number(a.height)*k));
        }else{
          const commands=pathCommands(tag==='polygon'?'M'+a.points+'Z':a.d);
          id=path(transform(commands,[k,0,0,k,dx,dy]));
        }
        const opacity=Number(a['fill-opacity']??1);
        if(fill.startsWith('url(')){
          const pattern=patterns.get(fill.slice(5,-1)),rule=pattern?.children.find(item=>item.tag==='path');
          if(!pattern||!rule)throw new Error('平面网格无效');
          const spacing=Number(pattern.attrs.width)*k,offset=tag==='rect'?0:spacing/2;
          grid(builder,parent,origin,{...stroke(rule.attrs),opacity},[clip(id)],w,h,
            dx+Number(pattern.attrs.x??0)*k+offset,dy+Number(pattern.attrs.y??0)*k+offset,spacing);
        }else if(fill!=='none')paint(parent,id,origin,{color:fill,opacity});
        if(a.stroke&&a.stroke!=='none'&&a['stroke-width']!=='0')paint(parent,id,origin,stroke(a));
      }
    }
  }
  await visit(drawing,scene);
  const shrink=await placeText(builder,composition,request.fixedStyle?.75:paperUnit,signal);
  signal.throwIfAborted();
  validatePublicationPage(page);
  return {page,shrink};
}
