import type {PublicationPage} from '@projective3d/contracts';
import {unpackInk,type PackedInk} from '@projective3d/render/publication-packed';
import {pageBuilder,validatePublicationPage} from './vectorModel.ts';
import {placeInk} from './vectorInk.ts';

export type LayoutJob={packed:PackedInk;pos:{x:number;y:number;k:number};styleUnit:number};

// A private page clone already contains the measured labels and text
// column. Place the projected ink below the labels in the same crop group.
export function completeLayout(page:PublicationPage,{packed,pos,styleUnit}:LayoutJob){
  const builder=pageBuilder(...page.sizePt,undefined,page);
  const scene=page.root.items.find(item=>item.origin.part==='drawing');
  if(scene?.kind!=='group')throw Error('矢量页面缺少绘图区域');
  const labels=scene.items;
  scene.items=[];
  placeInk(builder,scene,unpackInk(packed),pos,styleUnit);
  for(const label of labels)scene.items.push(label);
  validatePublicationPage(page);
}
