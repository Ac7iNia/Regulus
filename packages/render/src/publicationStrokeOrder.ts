import type {VectorInk} from './publicationLines.ts';

type XY=[number,number];
type Box={x0:number;y0:number;x1:number;y1:number};
type Plane=(p:XY)=>number;
type Part=Box&{owner:number;ink:VectorInk;polygon:XY[];depth:Plane;segment:number;travel:number;center?:XY;next?:Part[]};
type Tree=Box&{left?:Tree;right?:Tree;parts?:Part[];uniform?:VectorInk};
type ClipBudget={vertices:number};
const splitLimit='线条遮挡分割超出预算, 请缩小裁剪范围';
const overlapLimit='线条交叠超出预算, 请缩小裁剪范围';

// A screen-space BVH over individual chords avoids comparing every
// segment of a long curve with all the others in the same surface band.
function index(parts:Part[]):Tree{
  const box:Tree={x0:Infinity,x1:-Infinity,y0:Infinity,y1:-Infinity,uniform:parts[0]?.ink};
  for(const p of parts){
    box.x0=Math.min(box.x0,p.x0);box.y0=Math.min(box.y0,p.y0);
    box.x1=Math.max(box.x1,p.x1);box.y1=Math.max(box.y1,p.y1);
    if(box.uniform&&!sameStroke(box.uniform,p.ink))box.uniform=undefined;
  }
  if(parts.length<=12)box.parts=parts;
  else{
    const horizontal=box.x1-box.x0>=box.y1-box.y0;
    parts.sort((a,b)=>horizontal?a.x0+a.x1-b.x0-b.x1:a.y0+a.y1-b.y0-b.y1);
    const mid=parts.length>>1;
    box.left=index(parts.slice(0,mid));box.right=index(parts.slice(mid));
  }
  return box;
}
const overlap=(a:Box,b:Box)=>a.x1>b.x0&&b.x1>a.x0&&a.y1>b.y0&&b.y1>a.y0;
function clip(loop:XY[],distance:Plane){
  const out:XY[]=[];
  let a=loop.at(-1)!,u=distance(a);
  for(const b of loop){
    const v=distance(b);
    if(u<0&&v>0||u>0&&v<0){
      const t=u/(u-v);
      out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);
    }
    if(v>=0)out.push(b);
    a=b;u=v;
  }
  return out;
}
function firstTurn(poly:XY[]){
  // A clip can leave several coincident or collinear vertices. Use local
  // differences so small contacts far from the page origin survive.
  const a=poly[0];
  for(let i=2;i<poly.length;i++){
    const b=poly[i-1],c=poly[i];
    const det=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
    if(det)return det;
  }
  return 0;
}
const hasArea=(poly:XY[])=>firstTurn(poly)!==0;
function intersection(p:Part,q:Part){
  let poly=q.polygon,a=p.polygon.at(-1)!;
  for(const b of p.polygon){
    poly=clip(poly,([x,y])=>(b[0]-a[0])*(y-a[1])-(b[1]-a[1])*(x-a[0]));
    if(poly.length<3)return [];
    a=b;
  }
  return hasArea(poly)?poly:[];
}
function chord(a:XY,b:XY,da:number,db:number):Plane{
  const dx=b[0]-a[0],dy=b[1]-a[1],slope=(db-da)/(dx*dx+dy*dy||1);
  return ([x,y])=>da+slope*((x-a[0])*dx+(y-a[1])*dy);
}
function compare(a:Part,b:Part):Plane{
  return p=>{
    const u=a.depth(p),v=b.depth(p);
    return Math.abs(u-v)<=64*Number.EPSILON*Math.max(Math.abs(u),Math.abs(v))?0:u-v;
  };
}

// Iterative Kosaraju on the remainder after the fast topological pass.
// Partition only strongly connected paths. Descendants of a cycle can
// still be emitted as ordinary unsplit vector strokes.
function components(next:Iterable<number>[],count:number[]){
  const seen=new Set<number>(),post:number[]=[],reverse=new Map<number,number[]>();
  for(let root=0;root<count.length;root++){
    if(!count[root]||seen.has(root))continue;
    const stack=[root];
    while(stack.length){
      const id=stack.pop()!;
      if(id<0){post.push(~id);continue;}
      if(seen.has(id))continue;
      seen.add(id);stack.push(~id);
      for(const child of next[id]){
        let parents=reverse.get(child);
        if(!parents)reverse.set(child,parents=[]);
        parents.push(id);
        if(!seen.has(child))stack.push(child);
      }
    }
  }
  const groups:number[][]=[];
  while(post.length){
    const stack=[post.pop()!],group:number[]=[];
    while(stack.length){
      const id=stack.pop()!;
      if(!seen.delete(id))continue;
      group.push(id);
      for(const parent of reverse.get(id)??[])stack.push(parent);
    }
    if(group.length)groups.push(group.sort((a,b)=>a-b));
  }
  return groups;
}

// Independently sampled pairs of the same solid curve often overlap at
// their round caps. Their paints commute. Keep every stroke and all its
// constraints with other objects, even if a third stroke passes between.
function sameStroke(a:VectorInk,b:VectorInk){
  return a.stroke&&b.stroke&&a.originId!==undefined&&a.originId===b.originId&&
    a.color===b.color&&(a.opacity??1)===1&&(b.opacity??1)===1;
}

// A path can cross a second path twice, in opposite orders. Refine the
// cyclic paths into a graph of actual chord contacts. Assign each SCC its
// earliest paint pass and join consecutive uncut chords on the same pass.
function resolve(parts:Part[],pointScale:number,clipsLeft:ClipBudget){
  let budget=Math.min(8_000_000,1_000_000+2048*parts.length);
  const ids=new Map(parts.map((p,i)=>[p,i]));
  const next=parts.map(()=>[] as number[]),neighbours=parts.map(()=>[] as number[]);
  for(const [i,p] of parts.entries())for(const q of p.next??[]){
    const j=ids.get(q);
    if(j===undefined)continue;
    next[i].push(j);
    neighbours[i].push(j);neighbours[j].push(i);
  }
  const passes:VectorInk[][]=[];
  function emit(ink:VectorInk[],p:Part,last=p){
    const item=p.ink;
    const start=p.segment,end=last.segment+2;
    if(!item.stroke||start===0&&end===item.paths[0].length){ink.push(item);return;}
    const period=item.dash?.split(' ').reduce((s,n)=>s+Number(n),0);
    const dashOffset=period?((item.dashOffset??0)+p.travel/pointScale)%period:undefined;
    ink.push({...item,dashOffset,paths:[item.paths[0].slice(start,end)],tangents:item.tangents?.slice(start,end)});
  }
  // Only a remaining chord cycle needs a BSP. Partition at the busiest
  // crossing first. A chord need only respect the pivot plane where it
  // actually meets another paint in this subtree, including indirect
  // cycles. Its unopposed ends stay intact and retain native round caps.
  type Piece=Part&{id:number};
  function partition(batch:Piece[]){
    const active=new Map(batch.map(p=>[p.id,p]));
    const pivot=batch.reduce((a,b)=>neighbours[a.id].length>=neighbours[b.id].length?a:b,batch[batch.length>>1]);
    const behind:Piece[]=[],front:Piece[]=[],same:Piece[]=[];
    for(const part of batch){
      const side=compare(part,pivot);
      let far=part.polygon.some(p=>side(p)>0),near=part.polygon.some(p=>side(p)<0);
      if(far&&near){
        far=near=false;
        // Depth (negative reciprocal depth in perspective) is affine, so
        // extrema over each convex contact lie on its polygon vertices.
        for(const id of neighbours[part.id]){
          if(--budget<0)throw Error(splitLimit);
          const other=active.get(id);
          if(!other)continue;
          const contact=intersection(part,other);
          far||=contact.some(p=>side(p)>0);
          near||=contact.some(p=>side(p)<0);
          if(far&&near)break;
        }
      }
      if(!far||!near){(far?behind:near?front:same).push(part);continue;}
      function split(target:Piece[],cut:Plane){
        const polygon=clip(part.polygon,cut);
        const clips=part.ink.clips?.map(loop=>clip(loop,cut)).filter(hasArea)??[polygon];
        for(const loop of clips)clipsLeft.vertices-=loop.length;
        if(clipsLeft.vertices<0)throw Error(splitLimit);
        if(hasArea(polygon)&&clips.length)target.push({...part,polygon,ink:{...part.ink,clips}});
      }
      split(behind,side);
      split(front,p=>-side(p));
    }
    return {behind,same,front};
  }
  function visit(ink:VectorInk[],initial:Piece[]){
    // Explicit back-to-front traversal. Long chains consume work units,
    // never the JS call stack. A pivot always exits via the middle batch.
    const stack=[{batch:initial,paint:false}];
    while(stack.length){
      const {batch,paint}=stack.pop()!;
      if(paint||batch.length===1||batch.every(p=>sameStroke(p.ink,batch[0].ink))){
        for(const p of batch)emit(ink,p);
        continue;
      }
      budget-=batch.length;
      if(budget<0)throw Error(splitLimit);
      const {behind,same,front}=partition(batch);
      if(front.length)stack.push({batch:front,paint:false});
      stack.push({batch:same,paint:true});
      if(behind.length)stack.push({batch:behind,paint:false});
    }
  }
  const rank=new Int32Array(parts.length),cycle=new Set<number>();
  for(const group of components(next,parts.map(()=>1))){
    const pass=group.reduce((v,i)=>Math.max(v,rank[i]),0);
    passes[pass]??=[];
    for(const i of group)for(const j of next[i])rank[j]=Math.max(rank[j],pass+1);
    if(group.length>1){
      for(const i of group)cycle.add(i);
      visit(passes[pass],group.map(id=>({...parts[id],id})));
    }
  }
  for(let i=0;i<parts.length;i++){
    if(cycle.has(i))continue;
    const start=i;
    while(i+1<parts.length&&!cycle.has(i+1)&&parts[i+1].owner===parts[i].owner&&rank[i+1]===rank[start])i++;
    emit(passes[rank[start]],parts[start],parts[i]);
  }
  return passes.flat();
}

// Record depth by path identity. Surface clipping copies the ink and keeps
// its path; no camera geometry or callback escapes to the encoding worker.
export function strokeOrder(eye:boolean,pointScale:number){
  const fields=new WeakMap<VectorInk['paths'],Plane|number[]>();
  const centers=new WeakMap<VectorInk['paths'],XY>();
  const depth=(d:number)=>eye?-1/d:d;
  function stroke(item:VectorInk,a:number,b:number,replace=false){
    const values=fields.get(item.paths);
    if(!Array.isArray(values))fields.set(item.paths,[depth(a),depth(b)]);
    else if(replace)values[values.length-1]=depth(b);
    else values.push(depth(b));
  }
  function marker(item:VectorInk,d:number,center:XY){
    fields.set(item.paths,()=>depth(d));
    centers.set(item.paths,center);
  }
  function arrow(item:VectorInk,a:XY,b:XY,da:number,db:number){
    fields.set(item.paths,chord(a,b,depth(da),depth(db)));
  }
  function sort(items:VectorInk[],clipsLeft:ClipBudget){
    if(items.length<2||items.every(item=>sameStroke(item,items[0])))return items;
    const parts:Part[]=[];
    function add(owner:number,polygon:XY[],depth:Plane,segment=0,travel=0){
      if(parts.length>=500_000)throw Error(overlapLimit);
      const x=polygon.map(p=>p[0]),y=polygon.map(p=>p[1]);
      parts.push({owner,ink:items[owner],polygon,depth,segment,travel,center:centers.get(items[owner].paths),
        x0:Math.min(...x),x1:Math.max(...x),y0:Math.min(...y),y1:Math.max(...y)});
    }
    for(const [i,item] of items.entries()){
      const line=item.paths[0],field=fields.get(item.paths)!;
      if(!Array.isArray(field)){
        // Either operand can become the clip polygon in a local contact.
        // Orient the convex hull for clipping, leaving the native path alone.
        add(i,firstTurn(line)<0?line.toReversed():line,field);
        continue;
      }
      let travel=0;
      for(let j=1;j<line.length;j++){
        const a=line[j-1],b=line[j],dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
        if(!length)continue;
        const r=item.stroke!*pointScale/(2*length),u=r*dx,v=r*dy;
        // The square caps conservatively enclose round caps and joins.
        add(i,[[a[0]-u+v,a[1]-v-u],[b[0]+u+v,b[1]+v-u],
          [b[0]+u-v,b[1]+v+u],[a[0]-u-v,a[1]-v+u]],
          chord(a,b,field[j-1],field[j]),j-1,travel);
        travel+=length;
      }
    }
    const tree=index(parts.slice()),next=items.map(()=>new Set<number>()),count=items.map(()=>0);
    // BVH leaf probes are cheap, actual directed contacts allocate memory.
    // Allow larger scenes more probes without lifting the graph storage cap.
    let budget=Math.min(32_000_000,4_000_000+1024*parts.length),edges=4_000_000;
    function before(p:Part,q:Part){
      if(--edges<0)throw Error(overlapLimit);
      (p.next??=[]).push(q);
      const a=p.owner,b=q.owner;
      if(next[a].has(b))return;
      next[a].add(b);count[b]++;
    }
    function visit(p:Part,node:Tree){
      if(!overlap(p,node)||node.uniform&&sameStroke(p.ink,node.uniform))return;
      if(!node.parts){visit(p,node.left!);visit(p,node.right!);return;}
      for(const q of node.parts){
        if(--budget<0)throw Error(overlapLimit);
        if(p.owner>=q.owner||!overlap(p,q)||sameStroke(p.ink,q.ink))continue;
        const overlapArea=intersection(p,q);
        if(!overlapArea.length)continue;
        const side=compare(p,q);
        // A vertex at its own shaft endpoint keeps the full disk, even
        // when an oblique edge recedes through the marker's depth plane.
        const dot=p.center?p:q.center?q:undefined;
        if(dot){
          const line=dot===p?q:p,c=dot.center!;
          if(line.ink.stroke&&side(c)===0&&[line.segment,line.segment+1].some(i=>{
            const [x,y]=line.ink.paths[0][i];
            return Math.hypot(x-c[0],y-c[1])<=1e-8;
          })){
            before(line,dot);continue;
          }
        }
        const behind=overlapArea.some(v=>side(v)>0),front=overlapArea.some(v=>side(v)<0);
        if(behind||!front)before(p,q);
        if(front)before(q,p);
      }
    }
    for(const p of parts)visit(p,tree);
    const ready:number[]=[],out:VectorInk[]=[];
    for(const [id,n] of count.entries())if(!n)ready.push(id);
    for(const id of ready){
      out.push(items[id]);
      for(const other of next[id])if(!--count[other])ready.push(other);
    }
    if(out.length!==items.length){
      const grouped=new Map<number,Part[]>();
      for(const p of parts)if(count[p.owner]){
        let group=grouped.get(p.owner);
        if(!group)grouped.set(p.owner,group=[]);
        group.push(p);
      }
      for(const ids of components(next,count)){
        if(ids.length===1)out.push(items[ids[0]]);
        else for(const item of resolve(ids.flatMap(i=>grouped.get(i)!),pointScale,clipsLeft))out.push(item);
      }
    }
    return out;
  }
  function order(ink:VectorInk[]){
    const out:VectorInk[]=[];
    // Bound the extra clip geometry across the page, including temporary
    // fragments. This guard is independent of the per-component work cap.
    const clipsLeft={vertices:2_000_000};
    for(let i=0;i<ink.length;){
      let end=i+1;
      while(end<ink.length&&ink[end].layer===ink[i].layer)end++;
      const group=ink.slice(i,end),ordered=sort(group.filter(item=>fields.has(item.paths)),clipsLeft);
      let j=0;
      for(const item of group){
        if(fields.has(item.paths))out.push(ordered[j++]);
        else out.push(item);
      }
      while(j<ordered.length)out.push(ordered[j++]);
      i=end;
    }
    return out;
  }
  return {stroke,marker,arrow,order};
}
