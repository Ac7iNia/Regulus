import type {ReactNode} from 'react';
import {PropertyDetails,type PropertyKey} from './PropertyBookmarks';
import {Formula,MathText} from './Formula';
import {Icon} from './Icon';

export function FieldLabel({text}:{text:string}){
  const bound=/^([a-zA-Z])\s*(min|max)$/.exec(text);
  return bound?<Formula>{bound[1]+'_{\\mathrm{'+bound[2]+'}}'}</Formula>:<MathText>{text}</MathText>;
}

export function ModeSwitch<T extends string>({label,value,options,onChange}:{
  label:string;value:T;options:readonly {id:T;text:string;title?:string;disabled?:boolean}[];onChange(next:NoInfer<T>):void;
}){
  if(options.length<=1)return null;
  return <div className="coordinate-switch" role="group" aria-label={label}>
    {options.map(o=><button type="button" key={o.id} aria-label={o.title??o.text} title={o.title??o.text}
      aria-pressed={value===o.id} disabled={o.disabled} onClick={()=>onChange(o.id)}>{o.text}</button>)}
  </div>;
}

export function CoordGrid({label,labels,values,columns}:{
  label:string;labels:readonly string[];values:readonly string[];columns?:1|2|3|4;
}){
  const maxLen=values.reduce((m,v)=>Math.max(m,v.length),0);
  const cols=maxLen>32?1:maxLen>14&&(!columns||columns>2)?2:columns;
  return <div className={'coord-grid'+(cols?' cols-'+cols:'')} role="group" aria-label={label}>
    {values.map((v,i)=><div className="coord-cell" key={i}>
      <span className="coord-label"><Formula>{labels[i]}</Formula></span>
      <div className="coord-value"><Formula>{v}</Formula></div>
    </div>)}
  </div>;
}

export function PropRow({label,children,stacked=false,math=false,title,className}:{
  label:ReactNode;children:ReactNode;stacked?:boolean;math?:boolean;title?:string;className?:string;
}){
  const classes=['property-row',stacked&&'stacked',math&&'math-value',className].filter(Boolean).join(' ');
  return <div className={classes} title={title}>
    <span>{label}</span>
    <div>{children}</div>
  </div>;
}

export function MathBlock({label,meta,children,compact=false}:{
  label?:ReactNode;meta?:ReactNode;children:ReactNode;compact?:boolean;
}){
  return <div className={'math-block'+(compact?' compact':'')}>
    {(label||meta)&&<div className="math-block-head">
      {label&&<span className="math-block-label">{label}</span>}
      {meta&&<span className="math-block-meta">{meta}</span>}
    </div>}
    <div className="math-slot">{children}</div>
  </div>;
}

export function PropDrawer({name,title,meta,open=false,className,children}:{
  name:PropertyKey;title:ReactNode;meta?:ReactNode;open?:boolean;className?:string;children:ReactNode;
}){
  return <PropertyDetails name={name} open={open} className={'prop-drawer exact-properties'+(className?' '+className:'')}>
    <summary>
      <Icon name="right" size={12}/>
      <span className="prop-drawer-title">{title}</span>
      {meta&&<span className="prop-drawer-meta">{meta}</span>}
    </summary>
    <div className="prop-drawer-body">{children}</div>
  </PropertyDetails>;
}

export function PropAccordion({children}:{children:ReactNode}){
  return <div className="prop-card prop-accordion">{children}</div>;
}

export function PropFootnote({evaluationText,resampleText}:{evaluationText:string;resampleText?:string}){
  return <div className="prop-footnote" title="上次求值和生成显示数据的耗时, 不含上游计算和画面绘制">
    <span>计算耗时 {evaluationText}</span>
    {resampleText&&<>
      <span className="prop-footnote-dot" aria-hidden="true">·</span>
      <span title="上次单独更新显示数据的耗时">重采样 {resampleText}</span>
    </>}
  </div>;
}
