import type {GeometryValue} from './construction.ts';

export const planeCoordinateModes=['cartesian','affine','homogeneous','barycentric'] as const;
export type PlaneCoordinateMode=typeof planeCoordinateModes[number];
export type PlaneLocalFrame={
  readonly mode:PlaneCoordinateMode;
  readonly basis:{readonly triangle:string}|{readonly points:readonly [string,string,string]};
  readonly unit:string;
  readonly orientation:1|-1;
};

// A view stores only IDs and the local coordinate convention. Camera axes
// and projected pixels never cross this boundary.
export function readPlaneLocalFrame(value:unknown):PlaneLocalFrame|undefined{
  if(!value||typeof value!=='object')return;
  const {mode,basis,unit,orientation}=value as PlaneLocalFrame;
  const id=(x:unknown):x is string=>typeof x==='string'&&x.length>0&&x.length<=4096;
  if(!planeCoordinateModes.includes(mode)||!id(unit)||!unit.trim()||orientation!==1&&orientation!==-1||
    !basis||typeof basis!=='object'||Array.isArray(basis))return;
  if('triangle' in basis){
    if(id(basis.triangle)&&!('points' in basis))return {mode,unit,orientation,basis:{triangle:basis.triangle}};
    return;
  }
  const p=basis.points;
  if(Array.isArray(p)&&p.length===3&&p.every(id)&&new Set(p).size===3)
    return {mode,unit,orientation,basis:{points:[p[0],p[1],p[2]]}};
}

export const planeLocalInputs=(carrier:string,basis:PlaneLocalFrame['basis'])=>
  'triangle' in basis?[carrier,basis.triangle]:[carrier,...basis.points];

export type PlaneLocalQuery={
  readonly frame:PlaneLocalFrame;
  readonly inputs:readonly GeometryValue[];
  readonly point?:GeometryValue;
  readonly values?:readonly string[];
};
export type PlaneLocalInspection={
  error?:string;
  coordinates?:readonly string[];
  ideal?:boolean;
  approximate?:boolean;
  pointError?:string;
  inputError?:string;
};
