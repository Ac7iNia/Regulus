import {createElement,memo} from 'react';
import {rootScope,rootText} from './isolatedRoot';
import {formulaLatex,formulaTemplate,mathTextRuns,semanticMarkup} from './formulaMath';
import {PropertyDetails} from './PropertyBookmarks';
import {Icon} from './Icon';

export const Formula=memo(function Formula({children:s}:{children:string}){
  if(s?.includes('alg('))s=rootText(s);
  const latex=formulaLatex(s);
  if(!latex)return <>{s}</>;
  const html=formulaTemplate(latex)?.innerHTML;
  if(html)return <span className="formula" role="math" aria-label={s} dangerouslySetInnerHTML={{__html:html}}/>;
  const xml=typeof document==='undefined'&&semanticMarkup(latex);
  return xml?createElement('math',{className:'formula','aria-label':s,dangerouslySetInnerHTML:{__html:xml}}):
    <span className="formula" role="math" aria-label={s}>{s}</span>;
});

export function MathText({children:text}:{children:string}){
  return <>{mathTextRuns(text).map((part,i)=>typeof part==='string'?part:<Formula key={i}>{part.math}</Formula>)}</>;
}

export function RootInterval({interval:[lo,hi],variable='α'}:{interval:readonly [string,string];variable?:string}){
  if(lo===hi)return <code><Formula>{variable+' = '+lo}</Formula></code>;
  if(lo.length+hi.length>32)return <>
    <code><Formula>{variable+' > '+lo}</Formula></code>
    <code><Formula>{variable+' < '+hi}</Formula></code>
  </>;
  return <code><Formula>{lo+' < '+variable+' < '+hi}</Formula></code>;
}

export function RootDefinition({source}:{source:string}){
  const {definitions}=rootScope(source);
  if(!definitions.length)return null;
  return <PropertyDetails name="detail:root-definitions" className="prop-drawer exact-properties">
    <summary><Icon name="right" size={12}/><span className="prop-drawer-title">代数根定义</span></summary>
    <div className="prop-drawer-body">
      {definitions.map(root=><div className="root-definition math-slot" key={root.variable}>
        <Formula>{root.equation}</Formula>
        <RootInterval interval={root.interval} variable={root.variable}/>
      </div>)}
    </div>
  </PropertyDetails>;
}
