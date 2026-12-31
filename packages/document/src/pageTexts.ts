// The key is the spelling used in this text's template. Only the ID resolves
// it, including after a rename, a deletion followed by undo or a file reload.
export type PageReference={readonly key:string;readonly id:string};
// Coordinates are fractions of the page, independent of the camera's projection.
export type PageText={
  readonly id:string;readonly markdown:string;
  readonly name?:string;readonly visible?:boolean;
  readonly references?:readonly PageReference[];
  readonly x:number;readonly y:number;readonly width:number;
  readonly family:'serif'|'sans';readonly size:number;readonly color:string;
  readonly bold:boolean;readonly italic:boolean;readonly align:'left'|'center'|'right';
  readonly lineHeight:number;readonly background?:string;
};
export const pageTextLimit=32;
export const characterLimit=20000;
export const referenceLimit=256;
const singleLine=(s:unknown):s is string=>typeof s==='string'&&!!s.trim()&&!/[\u0000-\u001f\u007f]/.test(s);
function readReferences(value:unknown):PageReference[]|undefined{
  if(value===undefined)return;
  if(!Array.isArray(value)||value.length>referenceLimit)throw new Error('文本引用数量无效');
  const keys=new Set<string>();
  return value.map(entry=>{
    const key=entry?.key,id=entry?.id;
    // A missing target is legal. Never resurrect a reference by looking up
    // the current object of the same name when reading a drawing.
    if(!singleLine(key)||key.length>128||key!==key.trim()||/[{}]/.test(key)||keys.has(key)||
        !singleLine(id)||id.length>4096)throw new Error('文本引用无效');
    keys.add(key);
    return {key,id};
  });
}
export function readPageTexts(value:unknown):readonly PageText[]{
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.length>pageTextLimit)throw new Error('页面文本数量无效');
  const range=(x:unknown,a:number,b:number)=>typeof x==='number'&&x>=a&&x<=b;
  const color=(c:unknown)=>typeof c==='string'&&/^#[\da-f]{6}$/i.test(c);
  const ids=new Set<string>(),names=new Set<string>();
  return value.map(item=>{
    if(!item||typeof item!=='object')throw new Error('页面文本无效');
    const {id,name,visible,markdown,x,y,width,family,size,color:ink,bold,italic,align,lineHeight,background}=item;
    if(name!==undefined){
      if(!singleLine(name)||name.trim().length>128)throw new Error('文本名称应为 1 至 128 个字符');
      if(names.has(name.trim()))throw new Error('文本名称已使用');
      names.add(name.trim());
    }
    const references=readReferences(item.references);
    if(typeof id!=='string'||!id||id.length>128||ids.has(id)||typeof markdown!=='string'||!markdown.trim()||markdown.length>characterLimit||
      visible!==undefined&&typeof visible!=='boolean'||
      !range(x,0,.9)||!range(y,0,.98)||!range(width,.1,1)||x+width>1+Number.EPSILON||
      !['serif','sans'].includes(family)||!range(size,8,96)||!color(ink)||background!==undefined&&!color(background)||
      typeof bold!=='boolean'||typeof italic!=='boolean'||!['left','center','right'].includes(align)||!range(lineHeight,1,3))
      throw new Error('页面文本内容或样式无效');
    ids.add(id);
    return {id,...(name!==undefined&&{name:name.trim()}),...(visible!==undefined&&{visible}),markdown,
      ...(references&&{references}),x,y,width,family,size,color:ink,bold,italic,align,lineHeight,...(background&&{background})};
  });
}
