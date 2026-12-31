type XY=[number,number];

export type CoverageBox=[number,number,number,number];
type Sample={id:number,p:XY,keys:number[]};
type Growth={a:number[],b:number[],changes:number,length:number,error:number};
type Cell={x:number,y:number,size:number,parent?:Growth,checked?:boolean};
type HalfEdge={end:XY,via?:XY};
function identical(a:number[],b:number[]){
  if(a.length!==b.length)return false;
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
  return true;
}
const ringIndices=[0,1,2,5,8,7,6,3];

// Cell discovery alone does not bound how often a single edge can change
// labels, or the number of rings contributed by a transparent stack.
export const contourLimits={
  leaves:720001,samples:5200000,probes:12000000,events:800000,retries:8192,rechecks:131072,
  segments:1200000,links:1200000,rings:120000,vertices:1200000
};
type Work=keyof typeof contourLimits;
export type ContourPool=Partial<Record<Work,number>>;
type ContourOptions={
  pool?:ContourPool;
  budget?:number;sampled?:boolean;analytic?:boolean;
  limits?:Partial<Record<Work,number>>;source?:string;
  recheck?:(x:number,y:number)=>number[];
};

// The neighbouring pairs of a 3x3 stencil estimate projected length by
// counting horizontal and vertical crossings. A straight boundary cuts
// at most six lines. Repeated crossings of the same labels can be real
// (holes, folds, contacts). Use this only to request a second evaluation.
function localGrowth(nodes:Sample[],sx:number,sy:number){
  let result:Growth|undefined;
  const pairs:Growth[]=[];
  function edge(i:number,j:number,span:number){
    const a=nodes[i].keys,b=nodes[j].keys;
    if(!a.length||!b.length||identical(a,b))return;
    let pair=pairs.find(p=>identical(p.a,a)&&identical(p.b,b)||identical(p.a,b)&&identical(p.b,a));
    if(!pair)pairs.push(pair={a,b,changes:0,length:0,error:0});
    pair.changes++;
    pair.length+=span/2;
    pair.error=pair.length*Math.max(sx,sy);
    if(pair.changes>=6&&(!result||pair.changes>result.changes))result=pair;
  }
  for(let i=0;i<9;i++){
    if(i%3<2)edge(i,i+1,sy);
    if(i<6)edge(i,i+3,sx);
  }
  return result as Growth|undefined;
}
function growing(g:Growth,p:Growth){
  // Compare to a quarter of the parent's uncertain area. A smooth
  // advancing edge gets shorter as the stencil diameter is halved.
  return g.error>=p.error/4&&g.length>=p.length/2&&
    (identical(g.a,p.a)&&identical(g.b,p.b)||identical(g.b,p.a)&&identical(g.a,p.b));
}

type Reduced=[raw:XY[],loops:XY[][],index:number];

// A short chord can cross another side of a thin fold even though its
// distance bound holds. Restore offending chains on *all* incident layers.
// Endpoints are the shared event objects, so no proximity welding is needed.
export function protectContours(paths:Map<number,XY[][]>,reduced:Reduced[]){
  if(!reduced.length)return;
  // Short loops may visit the same saddle more than once. A chord
  // through a lobe can reverse its winding without a proper crossing.
  const pinned=new Set<XY>();
  for(const [raw] of reduced)if(raw.length<=128&&new Set(raw).size<raw.length)
    for(const p of raw)pinned.add(p);
  if(pinned.size)for(const [raw,loops,k] of reduced){
    const keep=new Set(loops[k]);
    loops[k]=raw.filter(p=>keep.has(p)||pinned.has(p));
  }
  type Edge={a:XY;b:XY;top:number;bottom:number};
  const side=([x,y]:XY,[u,v]:XY,[p,q]:XY)=>(u-x)*(q-y)-(v-y)*(p-x);
  let budget=4000000;
  for(let pass=0;pass<6&&budget>0;pass++){
    const edges:Edge[]=[],conflict=new Set<XY>();
    const seen=new Map<XY,Set<XY>>();
    for(const loops of paths.values())for(const loop of loops)for(let i=0;i<loop.length;i++){
      let a=loop.at(i-1)!,b=loop[i];
      if(a[0]>b[0]||a[0]===b[0]&&a[1]>b[1])[a,b]=[b,a];
      let ends=seen.get(a);
      if(ends?.has(b))continue;
      if(!ends)seen.set(a,ends=new Set());
      ends.add(b);
      edges.push({a,b,top:Math.min(a[1],b[1]),bottom:Math.max(a[1],b[1])});
    }
    edges.sort((e,f)=>e.a[0]-f.a[0]);
    for(let i=0;i<edges.length&&budget>0;i++){
      const {a,b,top,bottom}=edges[i];
      for(let j=i+1;j<edges.length&&edges[j].a[0]<=b[0];j++){
        if(--budget<=0)break;
        const {a:c,b:d,top:t,bottom:u}=edges[j];
        if(t>bottom||u<top||a===c||a===d||b===c||b===d)continue;
        if(side(a,b,c)*side(a,b,d)>0||side(c,d,a)*side(c,d,b)>0)continue;
        conflict.add(a).add(b).add(c).add(d);
      }
    }
    if(budget<=0)break;
    if(!conflict.size)return;
    const restore=new Set<XY>();
    for(const [raw,loops,k] of reduced){
      const keep=new Set(loops[k]);
      let prev=raw.findLastIndex(p=>keep.has(p))-raw.length;
      for(let i=0;i<raw.length;i++)if(keep.has(raw[i])){
        if(i>prev+1&&conflict.has(raw.at(prev)!)&&conflict.has(raw[i]))
          for(let j=prev+1;j<i;j++)restore.add(raw.at(j)!);
        prev=i;
      }
    }
    if(!restore.size)return;
    for(const [raw,loops,k] of reduced){
      const keep=new Set(loops[k]);
      loops[k]=raw.filter(p=>keep.has(p)||restore.has(p));
    }
  }
  // The acceleration budget limits simplification only, never the drawing.
  for(const [raw,loops,k] of reduced)loops[k]=raw;
}

// Reduce only a chain whose incident layers see the same two neighbours.
// Shared chains have the same orientation during fitting, even when one
// face traverses a hole in reverse. Distance to a finite segment bounds
// the entire old polyline by convexity, and continuous projection of the
// chain onto that segment gives the reverse bound.
function simplify(paths:Map<number,XY[][]>,error:number,width:number,height:number,maxSpan:number){
  const reduced:Reduced[]=[];
  const neighbours=new Map<XY,[XY,XY]|null>();
  const crop=([x,y]:XY)=>x===0||x===width||y===0||y===height;
  const before=(a:XY,b:XY)=>a[0]<b[0]||a[0]===b[0]&&a[1]<b[1];
  for(const loops of paths.values())for(const loop of loops)for(let i=0;i<loop.length;i++){
    const p=loop[i],a=loop.at(i-1)!,b=loop[(i+1)%loop.length],old=neighbours.get(p);
    if(crop(p)&&(!crop(a)||!crop(b))||loop.length<8)neighbours.set(p,null);
    else if(old===undefined)neighbours.set(p,[a,b]);
    else if(old&&!(old[0]===a&&old[1]===b||old[1]===a&&old[0]===b))neighbours.set(p,null);
  }
  for(const loops of paths.values())for(const [k,loop] of loops.entries()){
    const n=loop.length,keep=new Set<number>();
    for(let i=0;i<n;i++)if(!neighbours.get(loop[i]))keep.add(i);
    if(!keep.size)keep.add(loop.reduce((j,p,i)=>before(p,loop[j])?i:j,0));
    if(keep.size===1){
      const [x,y]=loop[keep.values().next().value!];
      const dist=([a,b]:XY)=>(x-a)**2+(y-b)**2;
      keep.add(loop.reduce((j,p,i)=>dist(p)>dist(loop[j])||dist(p)===dist(loop[j])&&before(p,loop[j])?i:j,0));
    }
    const anchors=[...keep].sort((a,b)=>a-b),pending=anchors.map((i,j)=>[i,anchors[j+1]??n+anchors[0]]);
    while(pending.length){
      const [l,r]=pending.pop()!;
      if(r-l<=1)continue;
      let a=loop[l%n],b=loop[r%n];
      if(before(b,a))[a,b]=[b,a];
      const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy||1;
      let worst=error*error,split=-1;
      for(let i=l+1;i<r;i++){
        const p=loop[i%n],x=p[0]-a[0],y=p[1]-a[1];
        const t=Math.max(0,Math.min(1,(x*dx+y*dy)/length));
        const d=(x-t*dx)**2+(y-t*dy)**2;
        if(d>worst||d===worst&&split!==-1&&before(p,loop[split%n])){worst=d;split=i;}
      }
      // Interpolation bounds on a sampled chart also depend on chord span.
      if(split===-1&&length>maxSpan*maxSpan){
        const mid=(l+r)/2;
        split=before(loop[l%n],loop[r%n])?Math.floor(mid):Math.ceil(mid);
      }
      if(split!==-1){keep.add(split%n);pending.push([l,split],[split,r]);}
    }
    if(keep.size>=3&&keep.size<n){
      reduced.push([loop,loops,k]);
      loops[k]=loop.filter((_,i)=>keep.has(i));
    }
  }
  protectContours(paths,reduced);
  return paths;
}

// One conforming subdivision for the whole hit stack. Integer dyadic addresses
// make a coarse edge and all its children refer to the same event vertices.
// All of this is display geometry, independent of the construction graph.
export function sharedContours(width:number,height:number,stack:(x:number,y:number)=>number[],
  shouldRefine:(...box:CoverageBox)=>boolean,tolerance:number,
  unresolved?:(box:CoverageBox,reason:string)=>void,options:ContourOptions={}){
  let budget=options.budget??120000;
  const limits={...contourLimits,...options.limits};
  const used={leaves:0,samples:0,probes:0,events:0,retries:0,rechecks:0,segments:0,links:0,rings:0,vertices:0};
  const pool=options.pool;
  let area:CoverageBox=[0,0,width,height];
  function fail(reason:string):never{
    unresolved?.(area,reason);
    throw Error((options.source??'')+' 出版轮廓 '+reason+' ['+area.join(', ')+']');
  }
  function reserve(kind:Work,n=1){
    if((used[kind]+=n)>limits[kind])fail('超出预算 '+kind+' '+used[kind]+'/'+limits[kind]);
    const left=pool?.[kind];
    if(pool&&left!==undefined){
      if(left<n)fail('超出任务预算 '+kind+' '+n+'/'+left);
      pool[kind]=left-n;
    }
  }
  reserve('leaves');
  const pitch=Math.sqrt((options.analytic?256:64)*tolerance);
  const units=2**23,stride=units+1;
  const samples=new Map<number,Sample>(),split=new Set<number>(),leaves:Cell[]=[];
  const verified=new Set<number>();
  let precise=false;
  function verify(p:XY){
    reserve('rechecks');
    return options.recheck!(...p);
  }
  function probe(p:XY){
    reserve('probes');
    return precise?verify(p):stack(...p);
  }
  const at=(x:number,y:number):XY=>[width*x/units,height*y/units];
  function sample(x:number,y:number){
    const id=y*stride+x;
    let node=samples.get(id);
    if(!node){
      reserve('samples');
      const p=at(x,y);
      node={id,p,keys:precise?verify(p):stack(...p)};
      if(precise)verified.add(id);
      samples.set(id,node);
    }
    return node;
  }
  function midpoints(x:number,y:number,d:number){
    const i=y*stride+x,h=d/2;
    return [i+h,i+h*stride+d,i+d*stride+h,i+h*stride];
  }
  // Spend the discovery budget level by level. With depth-first descent
  // one singular contact can leave an entire distant quadrant unvisited.
  let frontier:Cell[]=[];
  function drain(){
    while(frontier.length){
      const level=frontier;
      frontier=[];
      for(const {x,y,size,parent,checked} of level)visit(x,y,size,parent,checked);
    }
  }
  function divide(x:number,y:number,d:number,parent?:Growth,checked=false){
    reserve('leaves',3);
    for(const id of midpoints(x,y,d))split.add(id);
    const h=d/2;
    frontier.push({x,y,size:h,parent,checked},{x:x+h,y,size:h,parent,checked},
      {x:x+h,y:y+h,size:h,parent,checked},{x,y:y+h,size:h,parent,checked});
  }
  let exhausted:CoverageBox|undefined;
  // A visit is synchronous. Its only recursive retry abandons the old
  // stencil, so all cells can reuse these nine sample references.
  const nodes:Sample[]=[];
  function visit(x:number,y:number,d:number,parent?:Growth,checked=false):void{
    const a=at(x,y),b=at(x+d,y+d),sx=b[0]-a[0],sy=b[1]-a[1];
    const h=d/2,box:CoverageBox=[...a,...b];
    area=box;
    precise=checked;
    let refine=shouldRefine(...box);
    let growth:Growth|undefined;
    if((!refine||options.recheck&&!checked)&&Math.max(sx,sy)>tolerance){
      // An order exchange or a saddle may occur without a silhouette.
      const middle=sample(x+h,y+h),center=middle.keys;
      let other:number[]|undefined,complex=false;
      for(let j=0;j<=2;j++)for(let i=0;i<=2;i++){
        const index=i+3*j;
        const node=nodes[index]=index===4?middle:sample(x+i*h,y+j*h);
        const keys=node.keys;
        if(identical(center,keys))continue;
        if(!other)other=keys;
        else if(!identical(keys,other))complex=true;
      }
      if(other&&options.recheck&&!checked){
        growth=localGrowth(nodes,sx,sy);
        if(growth&&(parent&&growing(growth,parent)||!budget)){
          reserve('retries');
          let changed=false;
          // No edge has been emitted yet. Correct each shared vertex
          // once, then use the same solver for this cell's descendants.
          for(const node of nodes)if(!verified.has(node.id)){
            const keys=verify(node.p);
            verified.add(node.id);
            if(!identical(keys,node.keys)){node.keys=keys;changed=true;}
          }
          if(changed)return visit(x,y,d,undefined,true);
        }
      }
      refine||=!!other&&(complex||Math.max(sx,sy)>pitch);
      if(other&&!refine&&d>=8){
        // A narrowing projected fold can enter and leave a half-edge
        // whose endpoints have the same stack. Inspect the edge halves
        // and the diagonals before accepting this local topology.
        for(let i=0;i<8&&!refine;i++){
          const a=ringIndices[i],keys=nodes[a].keys;
          for(let j=0;j<2;j++){
            const b=j?4:ringIndices[(i+1)%8];
            if(!identical(keys,nodes[b].keys))continue;
            const u=x+(a%3+b%3)*h/2,v=y+(Math.floor(a/3)+Math.floor(b/3))*h/2;
            if(!identical(keys,sample(u,v).keys)){
              refine=true;break;
            }
          }
        }
      }
    }
    if(refine&&d>=8&&budget>0){
      budget--;
      divide(x,y,d,growth,checked);return;
    }
    if(refine){
      if(!budget&&growth)fail('层序反复交换, 局部细分预算不足');
      if(!budget){
        const [l,t,r,b]=exhausted??box;
        exhausted=[Math.min(l,box[0]),Math.min(t,box[1]),Math.max(r,box[2]),Math.max(b,box[3])];
      }
      else unresolved?.(box,'resolution');
    }
    leaves.push({x,y,size:d,checked});
  }
  visit(0,0,units);
  drain();
  // Enforce 2:1 balance. A split made here can in turn affect a coarser
  // neighbour. The final walk below also handles a budget-limited grid.
  for(let changed=true;changed&&budget>0;){
    changed=false;
    for(let i=leaves.length-1;i>=0&&budget>0;i--){
      const {x,y,size:d,checked}=leaves[i];
      if(d<8)continue;
      if(!midpoints(x,y,d).some((id,k)=>{
        const half=d/4*(k%2?stride:1);
        return split.has(id-half)||split.has(id+half);
      }))continue;
      leaves[i]=leaves.at(-1)!;leaves.pop();
      budget--;divide(x,y,d,undefined,checked);changed=true;
    }
    drain();
  }
  if(exhausted)unresolved?.(exhausted,'budget');

  const layers=new Map<number,Map<XY,HalfEdge>>();
  type Transition={p:XY,from:number[],to:number[]};
  const events=new Map<number,Map<number,Transition[]>>();
  function crossing(first:Sample,second:Sample){
    const same=identical(first.keys,second.keys);
    if(same&&Math.max(Math.abs(first.p[0]-second.p[0]),Math.abs(first.p[1]-second.p[1]))>tolerance)return [];
    const [a,b]=first.id<second.id?[first,second]:[second,first];
    let ends=events.get(a.id);
    if(!ends)events.set(a.id,ends=new Map());
    let list=ends.get(b.id);
    if(!list){
      ends.set(b.id,list=[]);
      let swaps=0;
      // Keep intermediate labels. At tangency, a narrow strip between two
      // crossings may not contain *any* of the original lattice vertices.
      function localize(l:XY,r:XY,from:number[],to:number[],depth:number,cluster=false){
        const p:XY=[(l[0]+r[0])/2,(l[1]+r[1])/2];
        const span=Math.max(Math.abs(l[0]-r[0]),Math.abs(l[1]-r[1]));
        // A long stack is common behind a transparent shell. Deep bisection
        // separates clustered transitions, not every ordinary silhouette.
        const limit=cluster?tolerance/2048:tolerance/8;
        if(depth>=32||span<=limit){
          if(!identical(from,to)){
            const previous=list!.at(-1);
            if(previous&&identical(previous.from,to)&&identical(previous.to,from))swaps++;
            // Bound local pairing work before constructing a quadratic
            // saddle search. Never drop a short interval or a tiny loop.
            if(list!.length>=512)fail('单边层序转换超出预算 512, 反复交换 '+swaps+' 次');
            reserve('events');
            list!.push({p,from,to});
          }
          return;
        }
        const mid=probe(p);
        const left=!identical(from,mid),right=!identical(mid,to);
        if(left)localize(l,p,from,mid,depth+1,cluster||right);
        if(right)localize(p,r,mid,to,depth+1,cluster||left);
      }
      localize(a.p,b.p,a.keys,b.keys,0);
    }
    return first===a?list:list.map(({p,from,to})=>({p,from:to,to:from})).reverse();
  }
  function connect(key:number,a:XY,b:XY,via?:XY){
    reserve('segments');
    let edges=layers.get(key);
    if(!edges)layers.set(key,edges=new Map());
    if(edges.has(a))fail('同一轮廓起点存在多条出边');
    edges.set(a,{end:b,via});
  }
  function triangle(a:Sample,b:Sample,c:Sample){
    const crop=a.p[0]===b.p[0]&&(a.p[0]===0||a.p[0]===width)||
      a.p[1]===b.p[1]&&(a.p[1]===0||a.p[1]===height);
    if(!crop&&identical(a.keys,b.keys)&&identical(b.keys,c.keys)&&
      Math.max(Math.abs(a.p[0]-b.p[0]),Math.abs(a.p[1]-b.p[1]))>tolerance*2)return;
    const transitions=crossing(a,b).slice();
    if(crop){
      const starts=new Map(a.keys.map(k=>[k,a.p]));
      for(const {p,from,to} of transitions){
        for(const k of from)if(!to.includes(k)){connect(k,starts.get(k)!,p);starts.delete(k);}
        for(const k of to)if(!from.includes(k))starts.set(k,p);
      }
      for(const [k,p] of starts)connect(k,p,b.p);
    }
    const left=crossing(b,c),right=crossing(c,a);
    const first=transitions.length;
    transitions.push(...left,...right);
    // Peel matching arcs in cyclic order, never connecting two different
    // label pairs. On a four-event saddle the centre determines the side.
    while(transitions.length){
      let pair=-1;
      const candidates:number[]=[];
      for(let i=0;i<transitions.length;i++){
        const u=transitions[i],v=transitions[(i+1)%transitions.length];
        if(identical(u.from,v.to)&&identical(u.to,v.from))candidates.push(i);
      }
      if(!candidates.length)break;
      pair=candidates[0];
      if(transitions.length>2&&candidates.length===transitions.length){
        // Two crossings on one side bound a strip. Keep its opposite
        // sides separate instead of closing a zero-area path on that edge.
        if(transitions.length===4&&(first===2||left.length===2||right.length===2)){
          pair=first===1&&left.length===2?0:1;
        }else{
          const inside=probe([(a.p[0]+b.p[0]+c.p[0])/3,(a.p[1]+b.p[1]+c.p[1])/3]);
          if(identical(inside,transitions[pair].to))pair=candidates[1];
        }
      }
      const {p,from,to}=transitions[pair],q=transitions[(pair+1)%transitions.length].p;
      for(const k of from)if(!to.includes(k))connect(k,p,q);
      for(const k of to)if(!from.includes(k))connect(k,q,p);
      transitions.splice((pair+1)%transitions.length,1);
      transitions.splice(pair===transitions.length?pair-1:pair,1);
    }
    if(!transitions.length)return;
    const join:XY=[0,0],keys=new Set<number>();
    for(const {p,from} of transitions){
      join[0]+=p[0]/transitions.length;join[1]+=p[1]/transitions.length;
      for(const k of from)keys.add(k);
    }
    for(const k of keys){
      for(const event of transitions)if(event.from.includes(k)&&!event.to.includes(k)){
        let i=transitions.indexOf(event);
        while(!transitions[i].to.includes(k))i=(i+1)%transitions.length;
        connect(k,event.p,transitions[i].p,join);
      }
    }
  }
  for(const {x,y,size:d,checked} of leaves){
    precise=!!checked;
    area=[...at(x,y),...at(x+d,y+d)];
    const center=sample(x+d/2,y+d/2);
    // Include every hanging node. A coarse side can have more than one
    // transition even when its endpoints carry exactly the same labels.
    function side(u:number,v:number,s:number,t:number){
      const h=(s+u)/2,g=(v+t)/2;
      if(split.has(g*stride+h)){
        side(u,v,h,g);side(h,g,s,t);return;
      }
      const m=sample(h,g);
      triangle(sample(u,v),m,center);
      triangle(m,sample(s,t),center);
    }
    side(x,y,x+d,y);side(x+d,y,x+d,y+d);side(x+d,y+d,x,y+d);side(x,y+d,x,y);
  }
  const paths=new Map<number,XY[][]>();
  for(const [key,edges] of layers){
    const loops:XY[][]=[];
    for(const start of edges.keys()){
      area=[...start,...start];
      reserve('rings');
      let p=start;
      const loop:XY[]=[];
      function append(q:XY){
        const a=loop.at(-2),b=loop.at(-1);
        if(b&&q[0]===b[0]&&q[1]===b[1])return;
        if(a&&b&&(a[0]===b[0]&&b[0]===q[0]||a[1]===b[1]&&b[1]===q[1]))loop.pop();
        reserve('vertices');
        loop.push(q);
      }
      while(edges.has(p)){
        reserve('links');
        const {end,via}=edges.get(p)!;
        edges.delete(p);append(p);
        if(via)append(via);
        p=end;
      }
      if(p!==start)fail('open-path');
      if(loop.length>=3)loops.push(loop);
    }
    if(loops.length)paths.set(key,loops);
  }
  return simplify(paths,tolerance*.5,width,height,options.sampled?pitch:Infinity);
}

// Trace changes of ray visibility, refining just the edges that cross a
// silhouette. Group the oriented loops in one paint operation so overlapping
// projections are not shaded repeatedly. Padding closes contours at the crop.
export function projectedContours(width:number,height:number,hit:(x:number,y:number)=>boolean,steps=192,
  sample?:(column:number,row:number)=>boolean,iterations=9,tolerance=0){
  const scale=Math.max(width,height)/steps;
  const cols=Math.max(1,Math.ceil(width/scale)),rows=Math.max(1,Math.ceil(height/scale));
  const stride=cols+3,inside=new Uint8Array(stride*(rows+3));
  const point=(i:number):XY=>[(i%stride-1)*width/cols,(Math.floor(i/stride)-1)*height/rows];
  for(let y=1;y<=rows+1;y++)for(let x=1;x<=cols+1;x++){
    const i=y*stride+x;
    inside[i]=Number(sample?sample(x-1,y-1):hit(...point(i)));
  }
  const edges=new Map<number,number>(),positions=new Map<number,XY>();
  function cross(i:number,j:number){
    const id=2*Math.min(i,j)+Number(Math.abs(i-j)>1);
    if(!positions.has(id)){
      const a=point(inside[i]?i:j),b=point(inside[i]?j:i);
      if(b[0]>=0&&b[0]<=width&&b[1]>=0&&b[1]<=height){
        for(let k=0;k<iterations;k++){
          const x=(a[0]+b[0])/2,y=(a[1]+b[1])/2;
          const p=hit(x,y)?a:b;
          p[0]=x;p[1]=y;
        }
      }
      positions.set(id,a);
    }
    return id;
  }
  for(let y=0;y<rows+2;y++)for(let x=0;x<cols+2;x++){
    const i=y*stride+x;
    const c=[i,i+1,i+1+stride,i+stride];
    if(c.every(k=>inside[k]===inside[i]))continue;
    const starts:number[]=[],ends:number[]=[];
    for(let a=0;a<4;a++){
      const b=(a+1)%4;
      if(inside[c[a]]===inside[c[b]])continue;
      (inside[c[a]]?starts:ends).push(a);
    }
    const join=starts.length===2&&hit((x-.5)*width/cols,(y-.5)*height/rows);
    for(const a of starts){
      const b=starts.length===1?ends[0]:(a+(join?1:3))%4;
      edges.set(cross(c[a],c[(a+1)%4]),cross(c[b],c[(b+1)%4]));
    }
  }
  // Refine a discovered contour in its own cell before simplifying
  // collinear edges. Test both sides of the chord, then search along
  // its normal for the local visibility transition. Never adjust a
  // crop boundary or infer a new connected component from proximity.
  let remaining=120000;
  function refine(a:XY,b:XY,path:XY[],depth=0){
    const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
    if(!tolerance||depth>=10||length<=2*tolerance||remaining<=0||
      !dx&&(a[0]===0||a[0]===width)||!dy&&(a[1]===0||a[1]===height))return;
    const x=(a[0]+b[0])/2,y=(a[1]+b[1])/2;
    function test(t:number){
      remaining--;
      const u=x-t*dy/length,v=y+t*dx/length;
      return u>=0&&u<=width&&v>=0&&v<=height&&hit(u,v);
    }
    let l=-tolerance,r=tolerance;
    const side=test(l);
    if(test(r)!==side)return;
    while(r<length/2){
      r=Math.min(r*2,length/2);
      if(test(r)!==side)break;
      if(test(-r)!==side){r=-r;break;}
      if(r===length/2)return;
    }
    while(Math.abs(r-l)>tolerance/8){
      const m=(l+r)/2;
      if(test(m)===side)l=m;else r=m;
    }
    const k=(l+r)/(2*length),m:XY=[x-k*dy,y+k*dx];
    refine(a,m,path,depth+1);path.push(m);refine(m,b,path,depth+1);
  }
  const paths:XY[][]=[];
  for(const start of edges.keys()){
    const path:XY[]=[];
    let id=start;
    while(edges.has(id)){
      const next=edges.get(id)!;
      edges.delete(id);
      const p=positions.get(id)!,a=path.at(-2),b=path.at(-1);
      if(!b||p[0]!==b[0]||p[1]!==b[1]){
        if(a&&b&&((a[0]===b[0]&&b[0]===p[0])||(a[1]===b[1]&&b[1]===p[1])))path.pop();
        path.push(p);
      }
      refine(p,positions.get(next)!,path);
      id=next;
    }
    if(id===start&&path.length>=3)paths.push(path);
  }
  return paths;
}
