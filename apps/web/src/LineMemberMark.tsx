import {useLayoutEffect,useRef} from 'react';
import {geometryLabel,labelDrag,pointOutline,setGeometryLabel,setLabelHighlight} from '@projective3d/render';
import {labelContent} from './formulaMath';
import {linePointRadius,memberRadius,type LineVisual} from './lineVisual';

type Offset=readonly [number,number];
export type LabelMove=(id:string,offset:Offset)=>void;
export type LabelActions={
  extend?(id:string):void;multiple?:boolean;rename?(id:string,event:MouseEvent):void;
};
type Props=LabelActions&{
  id:string;style?:LineVisual;color:string;selectedByDrag?:boolean;hit?:string;gpu?:boolean;
  label?:string;select(id:string):void;labelMove?:LabelMove;placing?:boolean;
  x?:number;y?:number;labelUnit?:number;draggable?:boolean;
};

export function MemberLabel(props:Props){
  const {id,style,color,label,placing,x=8,y=-7,labelUnit=1}=props;
  const host=useRef<HTMLDivElement>(null);
  const latest=useRef(props);
  const current=useRef<{element:HTMLSpanElement|HTMLButtonElement;text:string;offset?:Offset;gesture:ReturnType<typeof labelDrag>;paint():void}|null>(null);
  const interactive=!!id&&!placing;
  useLayoutEffect(()=>{
    const element=geometryLabel(interactive);
    const gesture=labelDrag();
    const item={element,text:'',gesture,offset:undefined as Offset|undefined,paint(){
      const [dx,dy]=item.offset??[0,0];
      element.style.transform='translate('+dx+'px,'+dy+'px)';
    }};
    current.current=item;
    if(interactive){
      element.dataset.renameObject=id;
      gesture.bind(item,{
        target:()=>{
          const {multiple,extend,rename,select,labelMove}=latest.current;
          return {id,multiple,extend,rename,select,locked:()=>!labelMove};
        },
        preview:item.paint,
        commit:offset=>latest.current.labelMove?.(id,offset)
      });
    }
    host.current!.append(element);
    return ()=>{gesture.cancel();element.remove();current.current=null;};
  },[interactive,id]);
  useLayoutEffect(()=>{
    latest.current=props;
    const item=current.current!,{element,gesture}=item;
    if(!props.labelMove)gesture.cancel();
    if(!gesture.item)item.offset=style?.labelOffset;
    setGeometryLabel(item,label??'',labelContent);
    setLabelHighlight(element,!!style?.selected,!!style?.hovered);
    element.style.fontSize=style?.labelFontSize?style.labelFontSize+'px':'';
    element.style.color=style?.color??color;
    element.style.setProperty('--label-ink',style?.color??color);
    element.style.cursor=props.labelMove?'':'pointer';
    item.paint();
  });
  // The chart supplies SVG units per CSS pixel. Undo that scale for the
  // shared HTML label so font size and drag offsets stay in screen pixels.
  return <foreignObject transform={'translate('+(x-8)+' '+(y+7)+') scale('+labelUnit+')'}
    width="1" height="1" overflow="visible" pointerEvents="none" stroke="none">
    <div className="geometry-labels member-label" ref={host} data-left={x<0||undefined}/>
  </foreignObject>;
}

function MemberOutline({unit=1}:{unit?:number}){
  const host=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const outline=pointOutline(memberRadius/unit);
    host.current!.append(outline);
    return ()=>outline.remove();
  },[unit]);
  return <foreignObject data-guide="selection" transform={'scale('+unit+')'}
    width="1" height="1" overflow="visible" pointerEvents="none" stroke="none">
    <div className="geometry-labels member-label" ref={host}/>
  </foreignObject>;
}

export function LineMemberMark(props:Props){
  const {id,style,color,hit,gpu,selectedByDrag}=props;
  const ink=style?.color??color;
  return <>
    {style?.selected?<MemberOutline unit={props.labelUnit}/>:!id||selectedByDrag?<circle r="8" stroke={ink} strokeWidth="1.8" fill="none"/>:
      hit&&!style?.hovered&&<circle r="7" stroke={hit} strokeWidth="1.7" fill="none"/>}
    <circle r={linePointRadius(style)} data-member={id} data-draggable={props.draggable} fill={gpu?'transparent':ink}
      stroke={gpu?'none':'var(--canvas)'} strokeWidth="1.35"/>
    {props.label&&<MemberLabel {...props}/>}
  </>;
}
