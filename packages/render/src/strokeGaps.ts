import type {LineStyle} from '@projective3d/contracts';

// Screen distances are CSS pixels. z,w are camera distances, before division.
// Only the displayed ink is interrupted. Geometry, picking and labels stay intact.
export type Strand={
  x:number;y:number;u:number;v:number;z:number;w:number;
  radius:number;phase:number;style?:LineStyle;path?:object;
};
type Chord=Strand&{i:number;dx:number;dy:number;length:number;left:number;right:number;bottom:number;top:number};
// Local ribbon coordinates (s,h) use distance along the centre and signed
// distance to its left normal. A foreground-parallel cut removes precisely
// from <= s - slope*h <= to. No opaque patch is painted over the scene.
export type Clearance=[from:number,to:number,slope:number];

// Same round dash caps and phase convention as strokeInk.
function painted(s:Chord,t:number,unit:number){
  if(!s.style||s.style==='solid')return true;
  const scale=unit*Math.max(1,Math.sqrt(s.radius/1.35));
  const period=s.style==='dotted'?7:s.style==='dashed'?16:23;
  const arc=(s.phase+t*s.length)/scale;
  const x=arc-period*Math.floor((arc+3.5)/period);
  const d=Math.max(-x,x-(s.style==='dotted'?0:9));
  return Math.min(d,s.style==='dash-dot'?Math.abs(x-16):Infinity)*scale<=s.radius*unit;
}

// One index per projection. Each internal node partitions the larger screen
// extent. A radius query also reaches adjacent short chords on a sampled curve.
function search(parts:Chord[]):(l:number,r:number,b:number,t:number,visit:(s:Chord)=>void)=>void{
  let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity;
  for(const s of parts){
    left=Math.min(left,s.left);right=Math.max(right,s.right);
    bottom=Math.min(bottom,s.bottom);top=Math.max(top,s.top);
  }
  if(parts.length<=12)return(l,r,b,t,visit)=>{
    for(const s of parts)if(l<=s.right&&r>=s.left&&b<=s.top&&t>=s.bottom)visit(s);
  };
  const horizontal=right-left>top-bottom;
  parts.sort((a,b)=>horizontal?a.left+a.right-b.left-b.right:a.bottom+a.top-b.bottom-b.top);
  const m=parts.length>>1,first=search(parts.slice(0,m)),second=search(parts.slice(m));
  return(l,r,b,t,visit)=>{
    if(r<left||l>right||b>top||t<bottom)return;
    first(l,r,b,t,visit);second(l,r,b,t,visit);
  };
}

export function crossingGaps(segments:Strand[],perspective:boolean,unit=1){
  const result=new Map<number,Clearance[]>();
  const chords:Chord[]=[];
  segments.forEach((s,i)=>{
    const {x,y,u,v}=s,dx=u-x,dy=v-y,length=Math.hypot(dx,dy);
    // Orthographic near is -far. A visible infinite line often has one
    // endpoint behind the eye. Only perspective divides by the distance.
    if(!(length>1e-6&&Number.isFinite(length+s.z+s.w))||perspective&&(s.z<=0||s.w<=0))return;
    chords.push({...s,i,dx,dy,length,left:Math.min(x,u),right:Math.max(x,u),bottom:Math.min(y,v),top:Math.max(y,v)});
  });
  const depth=(s:Chord,t:number)=>perspective?1/((1-t)/s.z+t/s.w):s.z*(1-t)+s.w*t;
  const nearby=search(chords);
  for(const a of chords)nearby(a.left,a.right,a.bottom,a.top,b=>{
    if(b.i<=a.i)return;
    const det=a.dx*b.dy-b.dx*a.dy,sin=Math.abs(det)/(a.length*b.length);
    if(sin<1e-7)return;
    const x=b.x-a.x,y=b.y-a.y;
    const t=(x*b.dy-y*b.dx)/det,u=(x*a.dy-y*a.dx)/det;
    if(t<0||t>1||u<0||u>1)return;
    const p=depth(a,t),q=depth(b,u);
    // Preserve true incidence, including shared sample ends rounded to f32.
    const rounding=64*Number.EPSILON*Math.max(Math.abs(a.z),Math.abs(a.w),Math.abs(b.z),Math.abs(b.w));
    if(Math.abs(p-q)<=Math.max(Math.abs(p),Math.abs(q))*2e-7+rounding)return;
    const front=p<q?a:b,rear=p<q?b:a;
    if(!painted(front,p<q?t:u,unit))return;
    const cx=a.x+t*a.dx,cy=a.y+t*a.dy;
    // The clear margin is measured across the FRONT pen, on each side.
    // At grazing angles taper only the margin, never the width of the ink.
    const band=unit*(front.radius+1.65*Math.min(1,sin/.4));
    const radius=unit*rear.radius;
    const r=(band+radius)/sin+radius;
    const cut=(s:Chord)=>{
      if(s!==rear&&(!rear.path||rear.path!==s.path))return;
      const dx=cx-s.x,dy=cy-s.y;
      const offset=(dx*s.dx+dy*s.dy)/s.length;
      const height=(dy*s.dx-dx*s.dy)/s.length;
      const cross=s.dx*front.dy-s.dy*front.dx;
      if(Math.abs(cross)<1e-9*s.length*front.length)return;
      const slope=(s.dx*front.dx+s.dy*front.dy)/cross;
      const center=offset-slope*height,half=band*s.length*front.length/Math.abs(cross);
      const start=center-half,end=center+half;
      const reach=radius*(1+Math.abs(slope));
      if(start-reach>=s.length||end+reach<=0)return;
      // A curve can cross itself. Do not clip its own foreground branch.
      if(s!==rear&&depth(s,Math.max(0,Math.min(1,offset/s.length)))<=(p+q)/2)return;
      const list=result.get(s.i);
      if(list)list.push([start,end,slope]);else result.set(s.i,[[start,end,slope]]);
    };
    if(rear.path)nearby(cx-r,cx+r,cy-r,cy+r,cut);
    else cut(rear);
  });
  for(const [index,list] of result){
    if(list.length<2)continue;
    // Merge only parallel strips. Two overlapping centre intervals can
    // leave a visible wedge at the outer edge of the rear stroke.
    const radius=segments[index].radius*unit;
    list.sort((a,b)=>a[0]-radius*Math.abs(a[2])-b[0]+radius*Math.abs(b[2]));
    let n=0;
    for(const interval of list){
      if(interval[2]===list[n][2]&&interval[0]<=list[n][1])list[n][1]=Math.max(list[n][1],interval[1]);
      else list[++n]=interval;
    }
    list.length=n+1;
  }
  return result;
}
