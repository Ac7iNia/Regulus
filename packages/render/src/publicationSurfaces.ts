import {ContourError} from './publicationJob.ts';
import {lightingBudget,meshRequired} from './publicationParallel.ts';
import {backdrop,paintLayer} from './publicationBlend.ts';
import {matchMark} from './publicationMarksBlend.ts';
import {svgGradient} from './publicationGradient.ts';
import {publicationPatches,publicationChart} from './publicationPatches.ts';
import {lightingMesh} from './publicationMesh.ts';
import {planeColor,publicationSample,type LightOptions} from './publicationLighting.ts';
import {planeBorderInk,wireInk} from './publicationWire.ts';
import {planeFadeAt,planeFadeInk} from './publicationPlaneStyle.ts';
import {Color,PerspectiveCamera,Ray,Vector3,WebGLCoordinateSystem,type OrthographicCamera} from 'three/webgpu';
import type {DisplaySnapshot} from '@projective3d/contracts';
import {PointVisibility,type Sheet,type SheetHit,type PublicationHit} from './pointVisibility.ts';
import {sharedContours} from './publicationContours.ts';
import {publicationCoverage,type CoverageIssue} from './publicationCoverage.ts';
import {integers,type PlaneInstance} from './publicationPlanes.ts';
import {evaluate as evaluateQuadric} from './publicationQuadricRoots.ts';
import type {VectorInk} from './publicationLines';
import type {Crop} from './publication';

export type LayerIssue=CoverageIssue&{displayOrder?:readonly [string,string]};
export type CoverageCache={
  regions?:Map<number,VectorInk['paths']>;
  styles?:{key:number;id:number;opacity:number;occurrence:number;crossings?:number}[];
  issues:LayerIssue[];
};
// A single outline and one painter's order cannot describe two intersecting
// surfaces. Trace the domains of **ordered hits** instead. A closed shell may
// contribute on both sides of a plane along one and the same camera ray.
export function publicationLayers(snapshot:DisplaySnapshot,camera:PerspectiveCamera|OrthographicCamera,
  width:number,height:number,crop:Crop,limit:number,outputScale=1,diagnose?:(issue:LayerIssue)=>void,lighting=false,light:LightOptions={},styleScale=1){
  const sheets:Sheet[]=[...snapshot.faces,...snapshot.spheres??[],...snapshot.surfaces??[],
    ...snapshot.maps?.filter(m=>m.kind==='surface')??[]];
  const follow=lighting&&light.followView;
  const visible=new PointVisibility(snapshot,true,follow);
  const tints=new Map(sheets.map(s=>[s,new Color(s.color??'#7797c7').toArray() as [number,number,number]]));
  const fades=new Map<Sheet,ReturnType<typeof planeFadeAt>>();
  function lit(hit:PublicationHit,direction:readonly number[],x:number,y:number){
    const s=hit.surface;
    const sample=publicationSample(hit,tints.get(s)!,direction,light.gloss,light);
    if(follow&&'planeFade' in s&&s.planeFade&&!s.wireframe){
      let fade=fades.get(s);
      if(!fade)fades.set(s,fade=planeFadeAt(s,camera,width,height,crop,limit,styleScale,outputScale));
      sample.alpha=hit.opacity*fade(x,y);
    }
    return sample;
  }
  const ids=new Map(sheets.map((s,i)=>[s,i]));
  const eye=camera instanceof PerspectiveCamera,ray=new Ray();
  const forward=new Vector3().setFromMatrixColumn(camera.matrixWorld,2).negate();
  const near=camera.coordinateSystem===WebGLCoordinateSystem?-1:0;
  const paints=new Map<number,{surface:Sheet;opacity:number;occurrence:number;crossings?:number}>();
  // Orient each quadric by the value at the projection centre (ideal in
  // orthographic mode). Along a perspective tangent a*t²+b*t+c=a*(t-t0)²,
  // so c=F(eye) has the sign of a. This gives a double root the same key as
  // the adjacent front sheet even for an indefinite form or its negative.
  const centre=lighting?integers(eye?[...camera.position.toArray(),1]:[...forward.toArray(),0]):[];
  const orientations=sheets.map(s=>{
    if(!lighting)return 0;
    if(!('coefficients' in s))return 'center' in s?1:0;
    const [x,y,z,w]=centre;
    const value=evaluateQuadric(integers(s.coefficients),x,y,z,w);
    return value<0n?-1:value>0n?1:Math.sign(s.coefficients.find(x=>x!==0)??1);
  });
  // Lift document order into repeated passes. Each adjacent pair on any
  // ray has strictly decreasing keys, so the graph of visible fragments
  // is acyclic even if the graph of uncut objects has a cycle. Tracing
  // each key's domain splits the conflicting objects only where required.
  // A stroke uses the same prefix and fits between two integer keys.
  function keysOf(hits:(Omit<SheetHit,'distance'>&{side?:number})[],register=false){
    const keys:number[]=[];
    const counts=lighting&&hits.length>8?new Map<Sheet,number>():undefined;
    let pass=0,last=sheets.length;
    for(let i=0;i<hits.length;i++){
      const {surface,opacity,crossings}=hits[i];
      if(!opacity)continue;
      if(!lighting&&surface.wireframe&&hits.some((h,j)=>j<i&&h.surface===surface))continue;
      const id=ids.get(surface)!;
      // A paint pass may represent a back hit here and a front hit
      // elsewhere. Separate those chart domains before interpolating.
      let occurrence=0;
      const orientation=lighting?orientations[id]:0;
      if(orientation)occurrence=Number(orientation*hits[i].side!>0);
      else if(counts){
        occurrence=counts.get(surface)??0;
        counts.set(surface,occurrence+1);
      }else if(lighting)for(let j=i-1;j>=0;j--)if(hits[j].surface===surface)occurrence++;
      // Adjacent front and back roots already have strictly decreasing
      // subkeys. Keep the back in its band when a cut removes the front.
      if(id>last||id===last&&!(orientation&&occurrence===1))pass-=sheets.length;
      last=id;
      // A fourth-order surface may gain a root pair in front of a
      // previously visible sheet. Partition the projected domains there.
      const offset=occurrence+(crossings===undefined?0:256-crossings)*256;
      const key=lighting?(pass+id)*65536-offset:pass+id;
      if(lighting&&(offset<0||offset>=65536||!Number.isSafeInteger(2*key)))throw Error('光照层数量超出预算');
      keys.push(key);
      if(register&&!paints.has(key))paints.set(key,{surface,opacity,occurrence,crossings});
    }
    return keys;
  }
  const paint=new Map<number,VectorInk[]>();
  const band=(key:number)=>{
    let batch=paint.get(key);
    if(!batch)paint.set(key,batch=[]);
    return batch;
  };
  const ties=new Set<string>();
  const hiddenStrokes=new Set<Sheet>();
  function reportTie(first:string,second:string,objectId:string){
    const pair=JSON.stringify([first,second]);
    if(ties.has(pair))return;
    ties.add(pair);
    const issue:LayerIssue={objectId,displayOrder:[first,second],bounds:[0,0,crop.width,crop.height],reason:'重合深度按显示顺序排列, 前者优先 '+pair};
    light.coverage?.issues.push(issue);diagnose?.(issue);
  }
  function tie(a:PublicationHit,b:PublicationHit){
    if(a.valid&&b.valid&&Math.abs(a.normal.reduce((dot,c,i)=>dot+c*b.normal[i],0))>=1-1e-12)
      reportTie(a.chart,b.chart,a.sourceId);
  }
  function planeKeys(ordered:PlaneInstance[]){
    const hits:Omit<SheetHit,'distance'>[]=[];
    for(const [i,{surface,support}] of ordered.entries()){
      const opacity=surface.opacity??.28;
      if(diagnose&&ordered[i-1]?.support===support){
        const prev=ordered[i-1].surface;
        reportTie(prev.id,surface.id,prev.ownerId??prev.id);
      }
      hits.push({surface,opacity});
      if(!surface.wireframe&&(visible.publicationOpaque(surface,opacity)||surface.occlude))break;
    }
    return keysOf(hits,true);
  }
  function currentLayer(distance:number,carriers?:readonly string[],unit=0,dashed=false){
    const far=(camera.far-camera.near)/forward.dot(ray.direction);
    const front=visible.publicationHits(ray,far,limit,distance,carriers,unit,undefined,true);
    // Even in the hidden-line convention (dashes painted on top), the
    // stroke belongs to an intermediate sheet and prevents layer merging.
    if(dashed)for(const hit of front)hiddenStrokes.add(hit.surface);
    if(front.some(h=>!h.surface.wireframe&&(visible.publicationOpaque(h.surface,h.opacity)||h.occlude||dashed&&h.opacity>0)))return -Infinity;
    return (keysOf(front).at(-1)??Infinity)-.5;
  }
  function stroke(position:Vector3,carriers?:readonly string[],unit=0,dashed=false){
    if(eye){
      ray.direction.copy(position).sub(camera.position).normalize();
      ray.origin.copy(camera.position).addScaledVector(ray.direction,camera.near/forward.dot(ray.direction));
    }else{
      ray.direction.copy(forward);
      ray.origin.copy(position).addScaledVector(forward,camera.near+camera.position.dot(forward)-position.dot(forward));
    }
    return currentLayer(ray.origin.distanceTo(position),carriers,unit,dashed);
  }
  function cast(x:number,y:number){
    ray.origin.set((x+crop.left)*2/width-1,1-(y+crop.top)*2/height,near).unproject(camera);
    if(eye)ray.direction.copy(ray.origin).sub(camera.position).normalize();
    else ray.direction.copy(forward);
    return forward.dot(ray.direction);
  }
  function stack(x:number,y:number,register=false,recheck=false){
    const far=(camera.far-camera.near)/cast(x,y);
    return keysOf(visible.publicationHits(ray,far,limit,Infinity,undefined,0,diagnose?tie:undefined,!recheck,recheck),register);
  }

  // A marker or arrow can cover several ordered ray domains. Clip a
  // single native outline into the corresponding paint bands, retaining
  // opacity 1. Surface transmission is applied by the overlying fills.
  function fragment(item:VectorInk,depth:(x:number,y:number)=>number,carriers?:readonly string[],unit=0){
    const points=item.paths.flat(),xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
    const x0=Math.max(0,Math.min(...xs)),y0=Math.max(0,Math.min(...ys));
    const w=Math.min(crop.width,Math.max(...xs))-x0,h=Math.min(crop.height,Math.max(...ys))-y0;
    if(!(w>0&&h>0))return;
    const at=(x:number,y:number)=>{
      const d=depth(x+x0,y+y0);
      return currentLayer((d-camera.near)/cast(x+x0,y+y0),carriers,unit);
    };
    const pitch=Math.min(Math.max(w,h)/4,1/Math.sqrt(outputScale));
    let hidden=false;
    const regions=sharedContours(w,h,(x,y)=>{
      const key=at(x,y);
      if(key===-Infinity){hidden=true;return [];}
      return [key];
    },(a,b,c,d)=>Math.max(c-a,d-b)>pitch,.03/outputScale,
    ([a,b,c,d],reason)=>diagnose?.({objectId:item.originId??'',bounds:[a+x0,b+y0,c+x0,d+y0],reason}),
    {source:item.originId,pool:light.pool});
    for(const [key,paths] of regions){
      if(regions.size===1&&!hidden){band(key).push(item);return;}
      const clips=paths.map(loop=>loop.map(([x,y]):[number,number]=>[x+x0,y+y0]));
      if(clips.length)band(key).push({...item,clips});
    }
  }

  // A single shared event grid makes exact coordinate comparison possible.
  function samePaths(a:VectorInk['paths'],b:VectorInk['paths']){
    return a.length===b.length&&a.every((p,k)=>p.length===b[k].length&&p.every(([x,y],i)=>
      b[k][i][0]===x&&b[k][i][1]===y));
  }
  function draw(coverageOnly=false,pointScale=styleScale){
    if(pointScale!==styleScale){styleScale=pointScale;fades.clear();}
    if(!sheets.length)return;
    const cache=light.coverage;
    let regions=cache?.regions;
    if(regions&&cache?.styles){
      for(const {id,key,...meta} of cache.styles)paints.set(key,{...meta,surface:sheets[id]});
      for(const issue of cache.issues)diagnose?.(issue);
    }else{
      const report=cache?(issue:LayerIssue)=>{cache.issues.push(issue);diagnose?.(issue);}:diagnose;
      const planar=sheets.length===snapshot.faces.length?{planes:visible.publicationPlanes(),keys:planeKeys}:undefined;
      regions=publicationCoverage(sheets,camera,width,height,crop,limit,outputScale,stack,report,light.balanced,planar,light.pool,lighting);
      if(cache){
        cache.regions=regions;
        cache.styles=Array.from(paints,([key,{surface,...meta}])=>({id:ids.get(surface)!,key,...meta}));
      }
    }
    if(coverageOnly)return;
    const limits=lightingBudget(crop,outputScale);
    const allowances=lighting?limits.ledger(light.layerBudgets??limits.plan(regions,paints,light.gloss,light)):undefined;
    let remaining=limits.page;
    const styled=new Set<Sheet>();
    for(const [key,paths] of regions){
      const {surface,opacity,occurrence,crossings}=paints.get(key)!;
      const originId='ownerId' in surface?surface.ownerId??surface.id:surface.id;
      if(!paths.length)continue;
      const color=surface.color??'#7797c7';
      const plane='vertices' in surface&&!('kind' in surface);
      if(!lighting&&!plane){
        band(key).push({color,originId,opacity,paths,gradient:svgGradient(surface,camera,width,height,crop),wire:surface.wireframe?surface.wireDensity??1:undefined});
        continue;
      }
      // Use the exact same ordering as the domain query, including repeated
      // passes through a transparent shell. A missing layer is not its neighbour.
      // Once the global prefix and occurrence are fixed, transparent
      // neighbours cannot hide a polynomial hit. Keep the full query if
      // any other sheet can stop transmission, even at zero opacity.
      const rays=!follow&&crossings!==undefined&&'indices' in surface&&surface.polynomial?.length&&
        sheets.every(s=>s===surface||s.wireframe||!s.occlude&&s.opacity!==undefined&&s.opacity<1)
        ?new PointVisibility({...snapshot,faces:[],surfaces:[],spheres:[],maps:[surface]},true):visible;
      const orientation=lighting?orientations[ids.get(surface)!]:0;
      const clippedQuadric=orientation&&'coefficients' in surface&&surface.cut;
      const hitsAt=(x:number,y:number)=>rays.publicationHits(ray,(camera.far-camera.near)/cast(x,y),limit);
      const select=(hits:PublicationHit[])=>{
        // At an exact double root both limits coincide. At every regular
        // point, including one-sided probes, sample only the requested side.
        if(orientation)return hits.find(h=>h.surface===surface&&
          (!h.side||Number(orientation*h.side>0)===occurrence));
        // At an intersection the adjacent domain can put the same globe
        // hit into another paint pass. Extend that side to the shared clip,
        // preserving the exact front/back choice and any opaque occluder.
        if('center' in surface||crossings!==undefined){
          let side=0;
          for(const h of hits)if(h.surface===surface&&h.crossings===crossings&&side++===occurrence)return h;
          return;
        }
        const selected=hits.filter(h=>h.opacity);
        return selected[keysOf(selected).indexOf(key)];
      };
      const hitAt=(x:number,y:number)=>select(hitsAt(x,y));
      if(!surface.wireframe){
        if(plane&&(!lighting||surface.shading!=='height'&&!meshRequired(surface,light,paints.size))){
          const direction=eye?new Vector3().fromArray(surface.vertices[0]).sub(camera.position).normalize():forward;
          const fill=lighting&&(follow||surface.shading!=='flat')?planeColor(surface,color,direction.toArray(),light):undefined;
          const items=surface.planeFade?
            planeFadeInk(surface,paths,originId,opacity,color,camera,width,height,crop,limit,pointScale,outputScale):
            [{color,originId,opacity,paths,gradient:!lighting?svgGradient(surface,camera,width,height,crop):undefined}];
          const bg=backdrop(light.transparent);
          for(const item of items){
            const linearRGB=fill&&follow?paintLayer(bg,fill.linearRGB,item.opacity??opacity):fill?.linearRGB;
            band(key).push({...item,...fill,linearRGB});
          }
        }else if(!lighting)band(key).push({color,originId,opacity,paths,gradient:svgGradient(surface,camera,width,height,crop)});
        else if(!meshRequired(surface,light,paints.size))band(key).push({color,originId,opacity,paths});
        else{
          if(remaining<=0)throw Error('光照网格超出整页预算');
          const tint=tints.get(surface)!;
          const partitions=new Map<string,number>();
          let gamut=false;
          const sample=(x:number,y:number)=>{
            const hits=hitsAt(x,y),hit=select(hits);
            if(!hit||!hit.valid&&!(follow&&'coefficients' in surface))return;
            const direction=ray.direction.toArray();
            const result=lit(hit,direction,x,y);
            if(!follow||opacity===1&&result.alpha===undefined)return result;
            // Reconstruct the backing paint on this very ray. Never assume
            // the back of a closed shell is also present at a cut or fold.
            const bg=backdrop(light.transparent);
            let stack='';
            for(let j=hits.length-1;j>=0&&hits[j]!==hit;j--){
              const h=hits[j];
              if(!h.opacity||h.surface.wireframe)continue;
              const below=lit(h,direction,x,y);
              paintLayer(bg,below.rgb,below.alpha??h.opacity);
              if(sheets.length>1)stack+='/'+ids.get(h.surface)+'.'+(below.band??'')+'.'+(below.branch??'');
            }
            // At a zero-alpha boundary the ink is invisible. Use the
            // one-sided limiting tint for interpolation, keeping alpha zero.
            const alpha=result.alpha??hit.opacity;
            result.rgb=paintLayer(bg,result.rgb,alpha===0?1e-8:alpha);
            if(!bg.exact&&!gamut){
              gamut=true;
              diagnose?.({objectId:originId,bounds:[x,y,x,y],reason:'局部叠色超出可用色域, 已保留原始透明着色'});
            }
            if(sheets.length>1){
              // A boundary of the layer below also separates the effective
              // colours above it. Do not interpolate across that boundary.
              const id=(result.branch??'')+stack;
              if(!partitions.has(id))partitions.set(id,partitions.size);
              result.branch=partitions.get(id);
            }
            return result;
          };
          const budget=Math.min(remaining,allowances!.available(key,crossings));
          let cause='',empty=false;
          const mesh=lightingMesh(paths,sample,outputScale,(bounds,reason)=>{
            cause=reason;
            diagnose?.({objectId:originId,bounds,reason});
          },{budget,opacity,onEmpty:()=>{empty=true;},fallback:tint,balanced:light.balanced&&crossings!==undefined,
            layerSignature:crossings===undefined&&!clippedQuadric?undefined:(x:number,y:number)=>{
              const far=(camera.far-camera.near)/cast(x,y);
              const hits=rays.publicationHits(ray,far,limit,Infinity,undefined,0,undefined,true);
              if(!clippedQuadric)return hits.find(h=>h.surface===surface)?.crossings??0;
              // A cut and the silhouette can enclose a very narrow wedge.
              // Distinguish its two rims even when both return a single hit.
              let sides=0;
              for(const h of hits)if(h.surface===surface)sides|=h.side<0?1:h.side>0?2:3;
              return sides;
            },
            orderedLayer:crossings!==undefined||'indices' in surface||'coefficients' in surface});
          if(empty){
            allowances!.settle(key,0);
            continue;
          }
          if(!mesh){
            const message=originId+' '+(cause||'光照网格生成失败')+', 请缩小裁剪范围或选择矢量线稿';
            throw cause==='可见域剖分失败'?new ContourError(message):new Error(message);
          }
          allowances!.settle(key,mesh.indices.length/3);
          remaining-=mesh.indices.length/3;
          const mode=light.meshMode??'auto';
          if(!mesh.alpha&&mode!==4&&!crossings&&surface.shading!=='bands'){
            const chart='indices' in surface?publicationChart(surface,camera,width,height,crop):undefined;
            const patches=(!('indices' in surface)||chart)&&publicationPatches(paths,sample,outputScale,mesh,mode,chart);
            if(patches)mesh.patches=patches;
          }
          band(key).push({color,originId,opacity,paths,mesh});
        }
      }
      if(surface.wireframe||'planeGrid' in surface&&surface.planeGrid){
        const support=plane&&!eye?visible.publicationPlanes().find(p=>p.surface===surface)?.support:undefined;
        if(support){
          // Extend the plane beyond the patch for the affine grid fit.
          // The original visible paths still own all clipping.
          const {origin,normal}=support,den=normal.dot(forward),delta=new Vector3();
          const at=(x:number,y:number)=>{
            cast(x,y);
            const t=normal.dot(delta.subVectors(origin,ray.origin))/den;
            return {chart:surface.id,side:Math.sign(den),valid:Number.isFinite(t),position:ray.at(t,delta).toArray()};
          };
          band(key).push(...wireInk(paths,at,surface,originId,opacity,outputScale,true));
        }else band(key).push(...wireInk(paths,hitAt,surface,originId,opacity,outputScale));
      }
      if(plane){
        if(surface.planeBorder)
          band(key).push(...planeBorderInk(surface,paths,originId,opacity,camera,width,height,crop,limit,pointScale,outputScale));
        if(!styled.has(surface)){
          styled.add(surface);
          const bounds:LayerIssue['bounds']=[0,0,crop.width,crop.height];
          if(surface.planeFade&&!(follow&&meshRequired(surface,light,paints.size)))diagnose?.({objectId:originId,bounds,reason:surface.wireframe||lighting&&surface.shading==='height'
            ?'平面边缘渐隐按均匀不透明度输出':'平面渐隐按分层透明度近似, 网格和边线单独绘制'});
        }
      }
    }
  }
  // Marks and surface coverage can be computed on different workers.
  // Recover the same optical stack directly without depending on a cache
  // of completed meshes, which can be partial or in another worker.
  function layersAt(x:number,y:number){
    const far=(camera.far-camera.near)/cast(x,y);
    const hits=visible.publicationHits(ray,far,limit).filter(h=>h.opacity);
    const keys=keysOf(hits),direction=ray.direction.toArray();
    return hits.flatMap((hit,i)=>{
      if(hit.surface.wireframe)return [];
      const sample=lit(hit,direction,x,y);
      return [{key:keys[i],rgb:sample.rgb,alpha:sample.alpha??hit.opacity}];
    });
  }
  function finish(){
    const ink:VectorInk[]=[];
    let previous:Sheet|undefined;
    for(const key of [...paint.keys()].sort((a,b)=>a-b)){
      const surface=paints.get(key)?.surface;
      const last=ink.at(-1),batch=paint.get(key)!;
      // Only identical constant-colour fills with adjacent paint
      // operations can share one equivalent source-over operation.
      if(!lighting&&surface&&previous===surface&&last&&batch.length===1&&!surface.wireframe&&!hiddenStrokes.has(surface)&&
        !last.clips&&!batch[0].clips&&last.color===batch[0].color&&samePaths(batch[0].paths,last.paths)){
        last.opacity=1-(1-last.opacity!)*(1-batch[0].opacity!);
      }else for(const item of batch){
        const correction=follow&&Number.isFinite(key)&&!Number.isInteger(key)?
          matchMark(item,key,layersAt,!!light.transparent):undefined;
        ink.push({...item,...correction,layer:2*(Number.isFinite(key)?key:sheets.length*(lighting?65536:1))});
      }
      previous=surface;
    }
    return ink;
  }
  return {visible,band,stroke,fragment,draw,finish,stack};
}
