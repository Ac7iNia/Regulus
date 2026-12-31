import {defaultPointColor,type DisplayVector3 as Vec} from '@projective3d/contracts';
import {strokeRadius} from './screen-size.ts';

// The GPU view scales these same local segments to CSS pixels at the point.
type Axis={a:Vec;b:Vec;radius:number};
const horizontal:Axis[]=[
  {a:[-.28,0,0],b:[.28,0,0],radius:.005},
  {a:[0,-.28,0],b:[0,.28,0],radius:.005},
];
const vertical:Axis[]=[{a:[0,0,-.45],b:[0,0,.45],radius:.006}];
const strokeWidth=1.8;
export const pointGuide={
  horizontal,vertical,scale:85,ink:'#718e7e',foot:'#7797a0',footScale:.65,preview:defaultPointColor,
  dash:.12,gap:.08,markWidth:2.2,
  strokeWidth,segmentSize:strokeWidth/(2*strokeRadius),
  projection(p:Vec,up:boolean,vertex?:Vec):Vec|undefined{
    // A barycentric point moves towards its vertex, not along the world z axis.
    if(vertex)return up?vertex:undefined;
    return [p[0],p[1],0];
  },
};
