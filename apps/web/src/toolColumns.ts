// CSS pixels, shared with the measured rail via its custom properties.
export const toolMetrics={button:33,gap:2,divider:9,head:43};

// Keep a full first column. Only when both columns overflow do we balance
// them for scrolling. A divider at a column boundary needs no extra row.
export function toolColumns(dividers:readonly boolean[],height:number){
  const {button,gap,divider,head}=toolMetrics;
  const prefix=[0];
  for(const mark of dividers)prefix.push(prefix.at(-1)!+button+gap+(mark?divider:0));
  const size=(start:number,end:number)=>end<=start?0:
    prefix[end]-prefix[start]-gap-(dividers[start]?divider:0);
  const n=dividers.length;
  if(height<=0||head+size(0,n)<=height)return {split:n,scroll:false};
  let split=-1,balanced=0,best=Infinity;
  for(let i=0;i<=n;i++){
    const first=size(0,i),second=size(i,n);
    if(first+head<=height&&second<=height)split=i;
    if(Math.abs(first-second)<best){best=Math.abs(first-second);balanced=i;}
  }
  if(split>=0)return {split,scroll:false};
  return {split:balanced,scroll:true};
}
