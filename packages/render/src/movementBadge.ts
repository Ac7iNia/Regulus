import type {DisplayPoint} from '@projective3d/contracts';

export type ConstraintBadgeMode='line'|'segment'|'ray'|'plane';
export type MovementBadgeSpec=
  |{readonly mode:ConstraintBadgeMode;readonly label:string}
  |{readonly mode:'bary';readonly text:string};

const SVG_NS='http://www.w3.org/2000/svg';

const labels:Record<ConstraintBadgeMode,string>={
  line:'沿直线',
  segment:'沿线段',
  ray:'沿射线',
  plane:'平面内',
};

export function constraintBadge(constraint:NonNullable<DisplayPoint['constraint']>):MovementBadgeSpec{
  const mode:ConstraintBadgeMode=constraint.kind==='plane'
    ?'plane'
    :constraint.extent==='segment'
      ?'segment'
      :constraint.extent==='ray'
        ?'ray'
        :'line';
  return {mode,label:labels[mode]};
}

function svgNode<K extends keyof SVGElementTagNameMap>(tag:K,attrs:Record<string,string>):SVGElementTagNameMap[K]{
  const el=document.createElementNS(SVG_NS,tag);
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
  return el;
}

export function buildMovementIcon(mode:ConstraintBadgeMode):SVGSVGElement{
  const svg=svgNode('svg',{
    viewBox:'0 0 24 24',
    width:'15',
    height:'15',
    fill:'none',
    stroke:'currentColor',
    'stroke-width':'1.9',
    'stroke-linecap':'round',
    'stroke-linejoin':'round',
    'aria-hidden':'true',
  });
  if(mode==='line'){
    svg.append(
      svgNode('path',{d:'M4 20 20 4'}),
      svgNode('path',{d:'M15.5 4H20v4.5M8.5 20H4v-4.5','stroke-width':'1.7'}),
      svgNode('circle',{cx:'12',cy:'12',r:'2.7',fill:'currentColor',stroke:'none'}),
    );
  }else if(mode==='segment'){
    svg.append(
      svgNode('path',{d:'M6.8 17.2 17.2 6.8'}),
      svgNode('circle',{cx:'5.2',cy:'18.8',r:'1.8'}),
      svgNode('circle',{cx:'18.8',cy:'5.2',r:'1.8'}),
      svgNode('circle',{cx:'12',cy:'12',r:'2.7',fill:'currentColor',stroke:'none'}),
    );
  }else if(mode==='ray'){
    svg.append(
      svgNode('path',{d:'M6.6 17.4 20 4'}),
      svgNode('path',{d:'M15.5 4H20v4.5','stroke-width':'1.7'}),
      svgNode('circle',{cx:'5.2',cy:'18.8',r:'1.8'}),
      svgNode('circle',{cx:'12',cy:'12',r:'2.7',fill:'currentColor',stroke:'none'}),
    );
  }else{
    svg.append(
      svgNode('path',{d:'M2.8 16.8 7.8 7.2 21.2 9.2 16.2 18.8Z',fill:'currentColor','fill-opacity':'.16'}),
      svgNode('circle',{cx:'12',cy:'13',r:'2.6',fill:'currentColor',stroke:'none'}),
    );
  }
  return svg;
}

export function renderMovementBadge(badge:HTMLSpanElement,spec:MovementBadgeSpec|null,previousKey?:string):string{
  const key=spec?(spec.mode==='bary'?'bary:'+spec.text:spec.mode):'';
  if(key===previousKey)return key;
  if(!spec){
    if(badge.dataset){
      delete badge.dataset.mode;
      delete badge.dataset.icon;
    }
    badge.removeAttribute?.('aria-label');
    badge.removeAttribute?.('title');
    badge.textContent='';
    return '';
  }
  if(spec.mode==='bary'){
    if(badge.dataset){
      badge.dataset.mode='bary';
      delete badge.dataset.icon;
    }
    badge.removeAttribute?.('aria-label');
    badge.removeAttribute?.('title');
    badge.textContent=spec.text;
    return key;
  }
  if(badge.dataset){
    badge.dataset.mode=spec.mode;
    badge.dataset.icon='true';
  }
  badge.setAttribute?.('aria-label',spec.label);
  badge.title=spec.label;
  if(typeof document!=='undefined'&&typeof badge.replaceChildren==='function'){
    badge.replaceChildren(buildMovementIcon(spec.mode));
  }else{
    badge.textContent='';
  }
  return key;
}
