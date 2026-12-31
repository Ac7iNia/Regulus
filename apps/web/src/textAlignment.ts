type Box={x:number;y:number;width:number;height:number};
type Guides={x?:number;y?:number};

// Work in CSS pixels so a 5 px catchment stays the same in a narrow pane.
function closest(anchors:number[],targets:number[],low:number,high:number){
  let delta=0,guide:number|undefined;
  for(const target of targets)for(const anchor of anchors){
    const step=target-anchor;
    if(step<low||step>high||Math.abs(step)>5||guide!==undefined&&Math.abs(step)>=Math.abs(delta))continue;
    guide=target;delta=step;
  }
  return {delta,guide};
}
const marks=(start:number,size:number)=>[start,start+size/2,start+size];
export function alignText(box:Box,peers:readonly Box[],w:number,h:number,resize:boolean){
  const {x,y,width,height}=box;
  const guides:Guides={};
  const horizontal=closest(resize?[x+width]:marks(x,width),peers.flatMap(p=>marks(p.x,p.width)),
    resize?w*.1-width:-x,w-x-width);
  guides.x=horizontal.guide;
  if(resize)return {guides,x,y,width:width+horizontal.delta};
  const vertical=closest(marks(y,height),peers.flatMap(p=>marks(p.y,p.height)),-y,h*.98-y);
  guides.y=vertical.guide;
  return {guides,x:x+horizontal.delta,y:y+vertical.delta,width};
}
