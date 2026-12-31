import {Vector3} from 'three/webgpu';
import type {DisplayComplexGuide,DisplayVector3 as Vec} from '@projective3d/contracts';
import {negativeInverse} from './projectiveBall.ts';
import type {Span} from './surfaceTexture.ts';
import type {ViewportState} from './viewport.ts';

type XY=readonly [number,number];
type Project=(p:Vec)=>XY|undefined;
const add=(a:Vec,b:Vec,t=1):Vec=>[a[0]+b[0]*t,a[1]+b[1]*t,a[2]+b[2]*t];
const unit=(p:Vec)=>Math.hypot(...p);
const point=(p:XY)=>p.map(v=>Math.round(v*10)/10).join(',');
const screen=(p:XY|undefined)=>p&&p.every(Number.isFinite)?point(p):'';
const namespace='http://www.w3.org/2000/svg';
function node<K extends keyof SVGElementTagNameMap>(tag:K,attrs:Record<string,string|number>){
  const el=document.createElementNS(namespace,tag);
  for(const [key,value] of Object.entries(attrs))el.setAttribute(key,String(value));
  return el;
}
function path(spans:readonly Span[],project:Project){
  let d='';
  for(const [a,b] of spans){
    const p=screen(project(a)),q=screen(project(b));
    if(p&&q&&p!==q)d+='M'+p+'L'+q;
  }
  return d;
}
function run(points:Vec[]):Span[]{
  return points.slice(1).map((p,i)=>[points[i],p]);
}
function orbit(center:Vec,radius:number,axis:number){
  return Array.from({length:65},(_,i)=>{
    const t=i*Math.PI/32;
    const p:[number,number,number]=[...center];
    p[(axis+1)%3]+=radius*Math.cos(t);p[(axis+2)%3]+=radius*Math.sin(t);
    return p;
  });
}
// An inspection layer owns no mathematical picks, WebGPU resources or
// construction samples. A guide can only select its original document ID.
export function visualOverlays(view:ViewportState,overlay:HTMLElement){
  let root:SVGSVGElement|undefined;
  const vector=new Vector3();
  const project:Project=p=>{
    vector.set(...p).project(view.camera);
    if(vector.z>=-1&&vector.z<=1)return [(vector.x+1)*view.width/2,(1-vector.y)*view.height/2];
  };
  function select(element:SVGElement,id:string,label:string){
    if(!view.interaction||view.interaction.toolActive?.())return;
    element.style.pointerEvents='visiblePainted';
    element.style.cursor='pointer';
    element.setAttribute('role','button');element.setAttribute('tabindex','0');
    element.setAttribute('aria-label','选择'+label);
    element.onpointerdown=e=>e.stopPropagation();
    element.onclick=e=>{e.stopPropagation();view.interaction?.select(id);};
    element.onkeydown=e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();view.interaction?.select(id);}
    };
  }
  function text(parent:SVGElement,at:XY,label:string,color:string){
    const el=node('text',{x:at[0],y:at[1],fill:color,stroke:'var(--canvas)','stroke-width':3,'paint-order':'stroke','font-size':12});
    el.textContent=label;parent.append(el);
  }
  function complex(g:DisplayComplexGuide){
    if(g.kind==='ideal')return;
    const center=g.center,spans:Span[]=[],ticks:Vec[]=[center];
    let name:string,imageLabel:string|undefined;
    if(g.kind==='sphere'){
      name='负反演球';
      for(let i=0;i<3;i++)spans.push(...run(orbit(center,g.radius,i)));
      const selected=view.currentSnapshot.points.find(p=>p.id===view.selectedId);
      const source=selected?(view.dragPreview?.id===selected.id?view.dragPreview.position:selected.position):
        add(center,[g.radius,0,0],1.5);
      const inverse=negativeInverse(center,g.radius,source);
      if(inverse){
        spans.push([source,inverse]);ticks.push(source,inverse);
        if(selected&&selected.labelVisible!==false)imageLabel=selected.label+'′';
      }
    }else if(g.kind==='point'){
      name='虚部标尺';
      const a=add(center,g.imaginary),b=add(center,g.imaginary,-1);
      ticks.push(a,b);
      const length=Math.max(1.4,8/unit(g.imaginary));
      spans.push([add(center,g.imaginary,-length),add(center,g.imaginary,length)]);
    }else{
      name=g.imaginary?'共轭线实标尺':'虚线实交点';
      if(g.imaginary){
        for(const t of [-1,0,1]){
          const p=add(center,g.u,t),v=add(g.imaginary,g.v,t);
          spans.push([add(p,v,-1),add(p,v)]);
          if(t)ticks.push(p);
        }
        spans.push([add(center,g.u,-1),add(center,g.u)]);
      }else for(const d of [g.u,g.v])if(unit(d))spans.push([center,add(center,d,.55/unit(d))]);
    }
    const ink=view.isSelected(g.id)?'var(--point-ink)':g.color;
    const group=node('g',{'data-guide':g.kind,stroke:ink,'stroke-width':view.isSelected(g.id)?2.3:1.6});
    const title=node('title',{});title.textContent=g.label+' · '+name;group.append(title);
    group.append(node('path',{d:path(spans,project),'stroke-dasharray':'5 4'}));
    for(const p of ticks){
      const q=project(p);
      if(q&&q.every(Number.isFinite))group.append(node('circle',{cx:q[0],cy:q[1],r:p===center?4:3,fill:'var(--canvas)'}));
    }
    const q=project(g.kind==='point'?ticks[1]:center);
    if(view.options.labels&&q&&q.every(Number.isFinite))text(group,[q[0]+7,q[1]-8],g.label+' · '+name,ink);
    if(view.options.labels&&imageLabel){
      const p=project(ticks[2]);
      if(p&&p.every(Number.isFinite))text(group,[p[0]+7,p[1]-8],imageLabel,ink);
    }
    select(group,g.id,g.label+' '+name);root!.append(group);
  }
  function dispose(){
    root?.remove();root=undefined;
  }
  function update(){
    const {options:o,currentSnapshot:s}=view;
    if(!o.complexGuides&&!o.multiplicityMarkers){
      if(root)dispose();
      return;
    }
    if(!root){
      root=node('svg',{width:'100%',height:'100%',fill:'none','data-layer':'visual-overlays'});
      root.style.cssText='position:absolute;inset:0;pointer-events:none;overflow:hidden';
      overlay.prepend(root);
    }
    root.replaceChildren();
    if(o.complexGuides)for(const g of s.complexGuides??[])complex(g);
    if(o.multiplicityMarkers)for(const p of s.points){
      const n=p.multiplicity;
      if(!n||n<2||!Number.isSafeInteger(n)||!view.inside(p.position))continue;
      const xy=project(p.position);
      if(xy)text(root,[xy[0]+7,xy[1]+14],'×'+n,'var(--point-ink)');
    }
  }
  return {update,dispose};
}
