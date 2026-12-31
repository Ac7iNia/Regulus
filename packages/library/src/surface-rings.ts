// Corner bits are x=1, y=2, z=4. Each face starts at its least
// corner and goes counterclockwise looking from outside the cube.
// Two neighbours therefore reverse the same directed boundary arcs.
export const faces=[
  [0,4,6,2],[1,3,7,5],[0,1,5,4],[2,6,7,3],[0,2,3,1],[4,5,7,6]
];
function edge(a:number,b:number){
  return 8*Math.min(a,b)+(a^b);
}
function build(mask:number,choice:number){
  const next=new Int8Array(64).fill(-1);
  for(let i=0;i<6;i++){
    const face=faces[i];
    let start=-1,end=-1;
    const saddle=choice>>i&1;
    for(let j=0;j<4;j++){
      const a=face[j],b=face[(j+1)%4];
      if(((mask>>a)^(mask>>b))&1){
        const e=edge(a,b);
        if(mask>>b&1)start=e;
        else end=e;
      }
    }
    if(start<0)continue;
    const [a,b,c,d]=face;
    if(((mask>>a)^(mask>>c))&1||((mask>>b)^(mask>>d))&1){
      next[start]=end;
    }else{
      // Alternating signs. Pair crossings around the two corners
      // opposite to the connected diagonal, for either sign pattern.
      for(let j=saddle;j<4;j+=2){
        const corner=face[j];
        const p=edge(face[(j+3)%4],corner),q=edge(corner,face[(j+1)%4]);
        if(mask>>corner&1)next[p]=q;else next[q]=p;
      }
    }
  }
  const rings:number[][]=[];
  for(let a=0;a<64;a++)if(next[a]>=0){
    const path:number[]=[];
    let b=a;
    do{
      path.push(b);
      const t=next[b];
      next[b]=-1;b=t;
    }while(b!==a);
    rings.push(path);
  }
  return rings;
}

const cuts=/* @__PURE__ */ Array.from({length:256},(_,mask)=>{
  const ambiguous=faces.flatMap(([a,b,c,d],i)=>{
    const signs=(mask>>a&1)+2*(mask>>b&1)+4*(mask>>c&1)+8*(mask>>d&1);
    return signs===5||signs===10?[i]:[];
  });
  return {ambiguous,base:build(mask,0),choices:new Map<number,number[][]>()};
});

// Bilinear asymptotic decider. Both neighbours use the same products
// even at an exact tie. No rounded values become incidence predicates.
export function surfaceRings(mask:number,f:Float64Array,decide?:(side:number)=>boolean|undefined){
  const {base,ambiguous,choices}=cuts[mask];
  if(!ambiguous.length)return base;
  let choice=0;
  for(const i of ambiguous){
    const [a,b,c,d]=faces[i];
    const m=Math.max(Math.abs(f[a]),Math.abs(f[b]),Math.abs(f[c]),Math.abs(f[d]));
    if(decide?.(i)??((f[a]/m)*(f[c]/m)>=(f[b]/m)*(f[d]/m)))choice|=1<<i;
  }
  if(!choice)return base;
  let result=choices.get(choice);
  if(!result)choices.set(choice,result=build(mask,choice));
  return result;
}
