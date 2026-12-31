import type {ConstructionDefinition} from '@projective3d/contracts';

type Input=Pick<ConstructionDefinition,'id'|'name'|'inputs'>;
type Vertex={
  id:string;x:number;y:number;width:number;rank:number;above:number;below:number;
  parents:Vertex[];children:Vertex[];
};
type Edge={from:Vertex;to:Vertex;start:number;end:number;lane?:number};
type Component={vertices:Vertex[];edges:Edge[];width:number;height:number};

const mean=(links:Vertex[])=>links.reduce((sum,v)=>sum+v.x,0)/links.length;

// Rank by the longest input path, not the shortest route from the inspected
// object. A direct input may also feed a different input several levels up.
function rank(vertices:Vertex[]){
  const remaining=new Map<Vertex,number>(),ready:Vertex[]=[],rows:Vertex[][]=[];
  for(const v of vertices){
    remaining.set(v,v.parents.length);
    if(!v.parents.length)ready.push(v);
  }
  for(const v of ready){
    (rows[v.rank]??=[]).push(v);
    for(const child of v.children){
      child.rank=Math.max(child.rank,v.rank+1);
      const n=remaining.get(child)!-1;
      if(n===0)ready.push(child);
      remaining.set(child,n);
    }
  }
  return rows;
}

function arrange(row:Vertex[],side:'parents'|'children',gap:number){
  const desired=new Map(row.map(v=>[v,v[side].length?mean(v[side]):v.x]));
  row.sort((a,b)=>desired.get(a)!-desired.get(b)!);
  const width=row.reduce((sum,v)=>sum+v.width+gap,-gap);
  let x=-width/2;
  for(const v of row){
    v.x=x+v.width/2;
    x+=v.width+gap;
  }
}

// Keep adjacent nodes in roughly the same column. Narrower rows can slide
// toward their neighbours as long as they don't overlap or widen the drawing.
function align(row:Vertex[],side:'parents'|'children',gap:number,width:number){
  let right=width/2;
  for(let i=row.length-1;i>=0;i--){
    const v=row[i];
    v.x=Math.min(right-v.width/2,v[side].length?mean(v[side]):v.x);
    right=v.x-v.width/2-gap;
  }
  let left=-width/2;
  for(const v of row){
    v.x=Math.max(left+v.width/2,v.x);
    left=v.x+v.width/2+gap;
  }
}

function component(vertices:Vertex[],gap:number,height:number):Component{
  const rows=rank(vertices);
  for(const row of rows)arrange(row,'parents',gap);
  for(let i=rows.length-2;i>=0;i--)arrange(rows[i],'children',gap);
  for(const row of rows)arrange(row,'parents',gap);
  const width=rows.reduce((w,row)=>Math.max(w,row.reduce((sum,v)=>sum+v.width+gap,-gap)),0);
  for(let i=rows.length-2;i>=0;i--)align(rows[i],'children',gap,width);
  for(let i=1;i<rows.length;i++)align(rows[i],'parents',gap,width);

  // A connection across one intermediate level can use a gap on that row.
  // Longer paths use an outside rail, never passing through another node.
  const edges:Edge[]=[],incoming=new Map<Vertex,Edge[]>();
  const passages=rows.map(row=>row.slice(1).map((v,i)=>{
    const low=row[i].x+row[i].width/2,high=v.x-v.width/2;
    return {low,high,mid:(low+high)/2,links:[] as Edge[]};
  }));
  let left=0,right=0;
  const port=(node:Vertex,i:number,n:number)=>(i-(n-1)/2)*Math.min(gap,(node.width-14)/n);
  for(const from of vertices){
    const exiting:Edge[]=[];
    for(const to of from.children){
      const edge:Edge={from,to,start:0,end:0};
      if(to.rank===from.rank+2){
        const row=passages[from.rank+1],mid=(from.x+to.x)/2;
        let lo=0,hi=row.length;
        while(lo<hi){
          const i=(lo+hi)>>>1;
          if(row[i].mid<mid)lo=i+1;else hi=i;
        }
        const slot=lo>0&&(lo===row.length||mid-row[lo-1].mid<row[lo].mid-mid)?row[lo-1]:row[lo];
        if(slot&&Math.abs(slot.mid-mid)<width/2-Math.abs(mid)+gap){
          edge.lane=slot.mid;
          slot.links.push(edge);
        }
      }
      if(to.rank>from.rank+1&&edge.lane===undefined){
        const useLeft=from.x+to.x<0||from.x+to.x===0&&left<=right;
        const offset=gap+(useLeft?left++:right++)*7;
        edge.lane=(useLeft?-1:1)*(width/2+offset);
      }
      edges.push(edge);
      exiting.push(edge);
      if(!incoming.has(to))incoming.set(to,[]);
      incoming.get(to)!.push(edge);
    }
    exiting.sort((a,b)=>(a.lane??a.to.x)-(b.lane??b.to.x));
    exiting.forEach((edge,i)=>edge.start=port(from,i,exiting.length));
  }
  for(const [to,links] of incoming){
    links.sort((a,b)=>(a.lane??a.from.x)-(b.lane??b.from.x));
    links.forEach((edge,i)=>edge.end=port(to,i,links.length));
  }
  for(const row of passages)for(const {low,high,links} of row){
    links.sort((a,b)=>a.from.x-b.from.x||a.to.x-b.to.x);
    links.forEach((edge,i)=>edge.lane=low+(high-low)*(i+1)/(links.length+1));
  }
  // Only horizontal travel in each channel requires extra vertical space.
  // Interior levels of a long outside rail carry no bends.
  const channels=rows.map(()=>({span:0,count:0}));
  function cross(rank:number,dx:number){
    const channel=channels[rank];
    channel.span=Math.max(channel.span,Math.abs(dx));
    channel.count++;
  }
  for(const {from,to,start,end,lane} of edges){
    cross(from.rank,from.x+start-(lane??to.x+end));
    if(lane!==undefined)cross(to.rank-1,to.x+end-lane);
  }
  const gaps=channels.map(({span,count})=>88-height+Math.ceil(Math.min(160,span*.09+4*Math.log2(Math.max(1,count)))));
  const margin=(n:number)=>n?gap+(n-1)*7:0;
  const center=width/2+margin(left);
  let bottom=0;
  for(const [i,row] of rows.entries()){
    const above=gaps[i-1]??0;
    bottom+=above+height;
    for(const v of row){
      v.x+=center;
      v.y=bottom-height/2;
      v.above=above;
      v.below=gaps[i];
    }
  }
  for(const e of edges)if(e.lane!==undefined)e.lane+=center;
  return {vertices,edges,width:width+margin(left)+margin(right),height:bottom};
}

// The 8px marker has its notch at x=1.5. Keep the tip 2px above the node.
export const arrowNotch=1.5;
function route(edge:Edge,laneOffset:number,height:number){
  const {from,to,start,end,lane}=edge;
  const x=from.x+start,y=from.y+height/2,u=to.x+end,v=to.y-height/2-2-(8-arrowNotch);
  const approach=v-10;
  let path='M'+x+' '+y;
  function bend(a:number,b:number,c:number,d:number){
    const mid=(b+d)/2;
    return ' C'+a+' '+mid+' '+c+' '+mid+' '+c+' '+d;
  }
  if(lane!==undefined){
    const rail=lane+laneOffset;
    const exit=y+from.below,entry=to.y-height/2-to.above;
    path+=bend(x,y,rail,exit)+' V'+entry+bend(rail,entry,u,approach);
  }else path+=bend(x,y,u,approach);
  path+=' V'+v;
  return {from:from.id,to:to.id,path};
}

/** Lay out a validated drawing, or its induced upstream/downstream subgraph.
 * Weak components are packed independently, including disconnected points. */
export function layoutDependencies(objects:readonly Input[],compact=false,aspect=1.5){
  const height=compact?30:40,gap=compact?12:22;
  const vertices=new Map<string,Vertex>();
  for(const object of objects){
    const length=Array.from(object.name).reduce((n,ch)=>n+(/^[\u4e00-\u9fff]$/.test(ch)?16:10),0);
    const width=compact?Math.min(132,Math.max(56,length+30)):Math.min(200,Math.max(78,length+42));
    vertices.set(object.id,{id:object.id,x:vertices.size,y:0,width,rank:0,above:0,below:0,parents:[],children:[]});
  }
  for(const {id,inputs} of objects){
    const to=vertices.get(id)!;
    for(const input of new Set(inputs)){
      const from=vertices.get(input);
      if(from){to.parents.push(from);from.children.push(to);}
    }
  }
  const parts:Component[]=[];
  const seen=new Set<Vertex>();
  for(const v of vertices.values()){
    if(seen.has(v))continue;
    const group=[v];
    seen.add(v);
    for(const current of group)for(const other of [...current.parents,...current.children]){
      if(!seen.has(other)){group.push(other);seen.add(other);}
    }
    parts.push(component(group,gap,height));
  }
  parts.sort((a,b)=>b.height-a.height||b.width-a.width);
  const area=parts.reduce((n,p)=>n+(p.width+gap)*(p.height+gap),0);
  const target=parts.reduce((w,p)=>Math.max(w,p.width),Math.sqrt(area*aspect));
  let x=0,y=0,row=0,width=0;
  const edges:ReturnType<typeof route>[]=[];
  for(const part of parts){
    if(x>0&&x+part.width>target){y+=row+gap;row=0;x=0;}
    for(const v of part.vertices){v.x+=x;v.y+=y;}
    for(const edge of part.edges)edges.push(route(edge,x,height));
    row=Math.max(row,part.height);
    width=Math.max(width,x+part.width);
    x+=part.width+gap;
  }
  const nodes=Array.from(vertices.values(),({id,x,y,width})=>({id,x,y,width,height}));
  nodes.sort((a,b)=>a.y-b.y||a.x-b.x);
  return {nodes,edges,width,height:y+row};
}
