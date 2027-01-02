import type {CSSProperties,ReactNode} from 'react';
import {lineFamilyEntry} from './lineFamilyEntries';
import {toolInk} from './toolShelf';
import {toolIconArt,type IconNode,type Ink} from './toolIconArt';

const inkColor:Record<Ink,string>={
  b:'currentColor',
  a:'var(--tool-ink)',
  p:'var(--icon-paper)',
  n:'none',
};

function renderNode(node:IconNode,key:number):ReactNode{
  switch(node.t){
    case 'p':
      return <path key={key} d={node.d} stroke={node.s?inkColor[node.s]:undefined} strokeWidth={node.w}
        strokeDasharray={node.da} opacity={node.op} fill={node.f?inkColor[node.f]:undefined}
        fillOpacity={node.fo} fillRule={node.fr}/>;
    case 'c':
      return <circle key={key} cx={node.cx} cy={node.cy} r={node.r} stroke={node.s?inkColor[node.s]:undefined}
        strokeWidth={node.w} strokeDasharray={node.da} opacity={node.op}
        fill={node.f?inkColor[node.f]:undefined} fillOpacity={node.fo}/>;
    case 'e':
      return <ellipse key={key} cx={node.cx} cy={node.cy} rx={node.rx} ry={node.ry}
        stroke={node.s?inkColor[node.s]:undefined} strokeWidth={node.w} strokeDasharray={node.da}
        opacity={node.op} fill={node.f?inkColor[node.f]:undefined} fillOpacity={node.fo} transform={node.tr}/>;
    case 'g':
      return <g key={key} transform={node.tr} aria-label={node.al} fill={node.f?inkColor[node.f]:undefined}
        stroke={node.s?inkColor[node.s]:undefined} fontFamily={node.ff} fontStyle={node.fs}
        fontWeight={node.fw} fontSize={node.fz}>{node.ch.map(renderNode)}</g>;
    case 'x':
      return <text key={key} x={node.x} y={node.y} textAnchor={node.ta} fill={node.f?inkColor[node.f]:undefined}
        fontFamily={node.ff} fontStyle={node.fs} fontWeight={node.fw} fontSize={node.fz}>{node.v}</text>;
  }
}

function resolveArt(kind:string,id:string):readonly IconNode[]{
  if(id==='SectionPoint')return toolIconArt.SectionPoint;
  if(id==='Locus')return toolIconArt.Locus;
  if(id==='Cremona'||id==='JoinLocus'||id==='RuledSurface'||id==='QuadraticComplex'||
     id==='ComplexCone'||id==='FocalSurface')return toolIconArt[id];
  switch(kind){
    case 'move':return toolIconArt.move;
    case 'camera':return toolIconArt.camera;
    case 'personal':return toolIconArt.personal;
    case 'point':return toolIconArt[id]??toolIconArt.Point;
    case 'line':return id.startsWith('Perpendicular')?toolIconArt.PerpendicularLine:toolIconArt[id]??toolIconArt.Line;
    case 'plane':return id.startsWith('Perpendicular')?toolIconArt.PerpendicularPlane:toolIconArt[id]??toolIconArt.Plane;
    case 'intersection':return id==='AutoIntersect'||id==='AutoIntersectCurve'?toolIconArt.AutoIntersect:toolIconArt.Intersect;
    case 'circle':return toolIconArt[id]??toolIconArt.CircleThreePoints;
    case 'conic':return toolIconArt[id]??toolIconArt.ConicPoints;
    case 'sphere':
      if(id==='RadicalPlane'||id==='RadicalAxis'||id==='RadicalCenter')return toolIconArt.Radical;
      return toolIconArt[id]??toolIconArt.SphereRadius;
    case 'sphereGeometry':return toolIconArt[id]??toolIconArt.ContactSphere;
    case 'quadric':return toolIconArt[id]??toolIconArt.AutoQuadric;
    case 'cubic':return toolIconArt[id]??toolIconArt.CubicSurface;
    case 'quartic':return toolIconArt[id]??toolIconArt.WeddleQuartic;
    case 'triangle':return toolIconArt[id]??toolIconArt.Triangle;
    case 'polytopes':return id==='CompletePentahedron'?toolIconArt.CompletePentahedron:toolIconArt.Polygon;
    case 'polyhedron':
    case 'tetrahedron':return toolIconArt[id]??toolIconArt.Tetrahedron;
    case 'numeric':
    case 'linear':return toolIconArt[id]??toolIconArt.Scalar;
    case 'equation':return toolIconArt[id]??toolIconArt.Curve;
    case 'symmetry':return toolIconArt[id]??toolIconArt.Mirror;
    case 'lineGeometry':return toolIconArt[lineFamilyEntry.get(id)?.icon??id]??toolIconArt.LineCongruence;
    case 'projective':return toolIconArt[id]??toolIconArt.InfinityPlane;
    case 'polarity':return toolIconArt[id]??toolIconArt.Polarity;
    case 'spaceCurve':return toolIconArt[id.replace(/^Curve/,'')]??toolIconArt.Asymptote;
    case 'ellipticQuartic':return toolIconArt[id]??toolIconArt.EllipticQuartic;
    case 'twistedCubic':return toolIconArt[id]??toolIconArt.TwistedCubic;
    case 'differential':return toolIconArt[id]??toolIconArt.MovingFrame;
    default:return toolIconArt[id]??toolIconArt.Point;
  }
}

type StrokeStyles=import('@projective3d/document').ToolPresentation['strokeStyles'];
export const strokeWidths=[8,12,15.5,20,26];
export function ToolStrokes({lines,styles}:{lines:number[][];styles?:StrokeStyles}){
  return <g transform="scale(0.1)">
    {lines.map((points,i)=>{
      const style=styles?.[i],ink=style?.color??'currentColor',width=strokeWidths[(style?.width??3)-1];
      return points.length===2?
        <circle key={i} cx={points[0]} cy={points[1]} r={width/2} stroke="none" fill={ink}/>:
        <polyline key={i} points={points.join(' ')} stroke={ink} strokeWidth={width}/>;
    })}
  </g>;
}

export function ToolIcon({kind,variant='',tone:toneOverride,strokes,strokeStyles}:{kind:string;variant?:string;tone?:string;strokes?:number[][];strokeStyles?:StrokeStyles}){
  if(variant.startsWith('projective3d.personal.')||kind.startsWith('personal:'))kind='personal';
  const tone=toneOverride??(kind==='personal'?'plane':toolInk(kind));
  const id=variant.replace(/^Bary|^Homogeneous/,'');
  return <svg className="tool-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    style={{'--tool-ink':'var(--'+tone+'-ink, currentColor)'} as CSSProperties} data-tool={variant||kind}
    strokeLinecap="round" strokeLinejoin="round" strokeWidth="0.98" aria-hidden="true">
    {strokes?.length?<ToolStrokes lines={strokes} styles={strokeStyles}/>:resolveArt(kind,id).map(renderNode)}
  </svg>;
}
