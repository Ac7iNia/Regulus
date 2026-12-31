import {wgsl,wgslFn} from 'three/tsl';
import {quadricGradient,quadricRoots} from './quadric.ts';

// A directional, continuous sky shared by the background and every
// reflected ray. Z is up and the sky remains fixed during camera orbits.
const sky=wgsl(`fn skyColor(dir:vec3f,env:vec4f)->vec3f{
 let azimuth=mat2x2f(cos(env.w),-sin(env.w),sin(env.w),cos(env.w));
 let d=vec3f(azimuth*dir.xy,dir.z);
 let h=clamp(d.z,0.0,1.0);
 let horizon=smoothstep(-0.045,0.04,d.z);
 let down=smoothstep(-0.82,0.04,d.z);
 let sun=normalize(vec3f(-0.64,0.77,select(0.15,0.48,env.x>2.5)));
 let sunlit=max(0.0,dot(sun,d));
 var top=vec3f(0.095,0.38,0.82);
 var edge=vec3f(0.89,0.94,0.98);
 var ground=mix(vec3f(0.14,0.21,0.29),vec3f(0.51,0.67,0.75),down);
 var sunTint=vec3f(1.0,0.93,0.82);
 if(env.x<1.5){
   top=vec3f(0.002,0.006,0.035);
   edge=vec3f(0.079,0.148,0.255);
   ground=mix(vec3f(0.005,0.009,0.023),vec3f(0.025,0.059,0.095),down);
   sunTint=vec3f(0.42,0.65,1.0);
 }else if(env.x<2.5){
   top=vec3f(0.095,0.043,0.26);
   edge=vec3f(1.0,0.48,0.28);
   ground=mix(vec3f(0.082,0.027,0.095),vec3f(0.63,0.18,0.15),down);
   sunTint=vec3f(1.0,0.69,0.18);
 }
 let dome=mix(edge,top,pow(h,0.5));
 let disk=smoothstep(0.9979,0.9987,sunlit);
 return mix(ground,dome,horizon)+sunTint*(0.49*pow(sunlit,35.0)+1.2*disk);
}`);

export const studioBackground=wgslFn(`fn studioBackground(ndc:vec2f,paper:vec3f,halo:vec3f,env:vec4f,projection:mat4x4f,world:mat4x4f)->vec3f{
 if(env.x<0.5){return paper+halo*(1.0-ndc.x*ndc.x)*(1.0-ndc.y*ndc.y);}
 let focal=vec2f(projection[0][0],projection[1][1]);
 let xy=select(ndc/focal,ndc*0.45*vec2f(focal.y/focal.x,1.0),projection[3][3]>0.5);
 return skyColor(normalize((world*vec4f(xy,-1.0,0.0)).xyz),env);
}`,[sky]);

// Both analytic and sampled surfaces use the same normal orientation,
// ordered palette and highlight roll-off. Only the light rig can be
// attached to the camera. World lights rotate around the world Z axis.
const polish=wgsl(`fn polish(eye:vec3f,gradient:vec3f,ink:vec4f,first:vec4f,last:vec3f,coat:vec4f,rig:vec4f,env:vec4f,x:f32,world:mat4x4f)->vec3f{
 let q=dot(gradient,gradient);
 let unit=select(eye,gradient*inverseSqrt(max(q,1e-20)),q>1e-20);
 let n=select(-unit,unit,dot(unit,eye)>0.0);
 let rot=mat2x2f(rig.x,-rig.y,rig.y,rig.x)*mat2x2f(cos(env.w),-sin(env.w),sin(env.w),cos(env.w));
 let r=reflect(-eye,n);
 let wn=(world*vec4f(n,0.0)).xyz;
 let wr=(world*vec4f(r,0.0)).xyz;
 let aWorld=vec3f(rot*wn.xy,wn.z);
 let bWorld=vec3f(rot*wr.xy,wr.z);
 let a=select(vec3f(rot*n.xy,n.z),vec3f(aWorld.x,aWorld.z,-aWorld.y),env.y>0.5);
 let b=select(vec3f(rot*r.xy,r.z),vec3f(bWorld.x,bWorld.z,-bWorld.y),env.y>0.5);
 let dark=rig.w;
 let gloss=coat.x;
 let f=1.0-clamp(dot(eye,n),0.0,1.0);
 let sheen=f*f*f*f;
 let key=normalize(vec3f(-0.60,0.85,0.54));
 let fill=normalize(vec3f(1.0,0.21,0.43));
 let dif=0.05+0.82*smoothstep(-0.38,0.91,dot(key,a))+0.29*smoothstep(-0.39,0.98,dot(fill,a));
 let bounce=vec3f(0.08,0.16,0.22)*(1.0-smoothstep(-0.95,0.05,a.y));
 let direct=mix(vec3f(dif)+bounce,vec3f(0.016+0.98*smoothstep(-0.25,0.91,dot(key,a))+0.09*max(a.x,0.0)),dark);
 let ambient=select(vec3f(0.19,0.21,0.24),skyColor(wn,env)*0.36+vec3f(0.08),env.x>0.5);
 let diffuse=mix(ambient,direct,min(1.0,env.z))+direct*max(env.z-1.0,0.0);
 let diff=mix(diffuse,ambient+vec3f(0.34)*env.z,0.28*first.w*first.w);
 let u=x+0.42*sin(ink.w)+0.32*b.x+0.23*a.y;
 let ramp=mix(mix(first.rgb,ink.rgb,smoothstep(-0.9,0.19,u)),last,smoothstep(-0.03,0.91,u));
 let film=0.5+0.5*cos(vec3f(0.0,2.094,4.189)+vec3f(11.3*f+0.85*b.y));
 let tint=mix(ramp,film,coat.z*(0.14+0.36*f));

 // Apparent shape of a broad window and a pair of long strip lights in
 // the reflection direction. Dark flags between the panels define edges.
 let blur=first.w*first.w;
 let wide=1.0-smoothstep(0.75-blur,1.03+blur,max(abs((b.x+0.38)*1.58),abs((b.y-0.70)*2.91)));
 let box=wide*smoothstep(-0.20,0.28,b.z);
 let strip=(1.0-smoothstep(0.04-0.4*blur,0.22+0.4*blur,abs(b.x-0.75+0.12*b.y)))*(1.0-smoothstep(0.32,0.87,abs(b.y-0.05)));
 let low=(1.0-smoothstep(0.03-0.4*blur,0.19+0.4*blur,abs(b.y+0.59+0.29*b.x)))*smoothstep(-0.65,0.15,b.z);
 let horizon=smoothstep(-0.07-blur,0.09+blur,b.y);
 let dome=mix(vec3f(0.05,0.11,0.13),vec3f(0.50,0.70,0.83),horizon);
 let rim=smoothstep(0.35,0.68,-b.z)*(1.0-smoothstep(0.05,0.24,abs(b.x+0.46+0.18*b.y)));
 let panels=vec3f(1.38,1.32,1.23)*box
    +vec3f(0.99,1.06,1.15)*strip+vec3f(0.55,0.89,0.95)*low*(0.67-0.34*dark)
    +vec3f(1.0,0.96,0.79)*rim*(0.96-0.39*dark);
 var reflected=dome*(1.0-0.93*dark)*(0.44+0.43*b.z)+panels*env.z;
 if(env.x>0.5){reflected=skyColor(wr,env)+panels*0.19*env.z;}
 reflected=mix(reflected,ambient+direct*0.36,blur*0.84);
 let glossColor=mix(vec3f(1.0),tint,0.18);
 let fresnel=gloss*(0.21+0.76*sheen);
 let glint=env.z*gloss*(0.35+0.55*gloss)*pow(clamp(dot(key,b),0.0,1.0),mix(18.0+24.0*gloss,1.5,blur))*(1.0-0.85*blur);
 let radiance=tint*diff*(1.07-fresnel)+glossColor*(reflected*(fresnel+0.34*gloss)+vec3f(glint))
   +gloss*sheen*vec3f(0.06,0.08,0.11);
 let soft=0.45*f*f+0.42*pow(max(0.0,dot(key,b)),5.0);
 let satin=coat.w*soft*mix(tint,vec3f(1.0),0.52)*env.z;
 return mix(radiance+satin,reflected*mix(vec3f(1.0),tint,0.115)+tint*0.027,coat.y);
}`,[sky]);

export const studioLight=wgslFn(`fn studioLight(p:vec3f,gradient:vec3f,ink:vec4f,first:vec4f,last:vec3f,coat:vec4f,rig:vec4f,env:vec4f,projection:mat4x4f,world:mat4x4f)->vec3f{
 let eye=select(normalize(-p),vec3f(0.0,0.0,1.0),projection[3][3]>0.5);
 let clip=projection*vec4f(p,1.0);
 return polish(eye,gradient,ink,first,last,coat,rig,env,clip.x/max(0.00001,clip.w),world);
}`,[polish]);

// Preserve the bright panels in linear HDR through interreflection.
// Compress the shoulder only once, immediately before display output.
const expose=wgsl(`fn expose(light:vec3f,rig:vec4f)->vec3f{
 let contrast=max(0.35*light,1.43*light-vec3f(0.157));
 let rgb=mix(light,contrast,rig.z*(1.0-0.3*rig.w));
 let knee=vec3f(0.78);
 return min(knee,rgb)+0.22*(1.0-exp(-max(rgb-knee,vec3f(0.0))/0.22));
}`);

// Secondary rays in the world's display coordinates, including parts
// beyond the crop. Find the nearest retained root, not just the nearest
// proxy, and shade it from the direction of the actual incoming ray.
const mirrors=wgsl(`
struct ReflectionHit {
 pos:vec3f,
 row:i32,
 normal:vec3f
}
fn reflectionNormal(p:vec3f,c:vec4f,e:vec4f,f:vec4f)->vec3f{
 ${quadricGradient}
}
fn retained(p:vec3f,models:texture_2d<f32>,j:i32)->bool{
 let cut=textureLoad(models,vec2i(19,j),0);
 if(dot(p,cut.xyz)<cut.w){return false;}
 let limits=textureLoad(models,vec2i(2,j),0);
 if(any(abs(p)>vec3f(limits.z+0.0001))){return false;}
 let flags=textureLoad(models,vec2i(10,j),0);
 for(var i=0;i<i32(flags.w);i++){
   let h=textureLoad(models,vec2i(11+i,j),0);
   if(dot(p,h.xyz)<h.w){return false;}
 }
 for(var i=0;i<3;i++){
   let region=textureLoad(models,vec2i(select(7+i,3,i==0),j),0);
   let d=p-region.xyz;
   let dist=select(max(max(abs(d.x),abs(d.y)),abs(d.z)),length(d),region.w>0.0);
   let slack=select(0.0,0.00001,flags[i]==0.0);
   if(select(dist>abs(region.w)+slack,(dist<region.w),flags[i]>0.0)){return false;}
 }
 return true;
}
fn texel(tree:texture_2d<f32>,i:i32)->vec4f{
 let width=i32(textureDimensions(tree,0).x);
 return textureLoad(tree,vec2i(i%width,i/width),0);
}
fn nearestMirror(origin:vec3f,rd:vec3f,reach:f32,bias:f32,models:texture_2d<f32>,count:i32,tree:texture_2d<f32>,lengthInTexels:i32)->ReflectionHit{
 var closest=reach;
 var hit=ReflectionHit(vec3f(0.0),-1,vec3f(0.0));
 for(var j=0;j<count;j++){
   let c=textureLoad(models,vec2i(0,j),0);
   let e=textureLoad(models,vec2i(1,j),0);
   let f=textureLoad(models,vec2i(2,j),0);
   ${quadricRoots}
   for(var i=0;i<2;i++){
     let t=select(near,far,i!=0);
     if(t+shift<=bias||t+shift>=closest){continue;}
     let p=ro+t*rd;
     if(!retained(p,models,j)){continue;}
     closest=t+shift;
     hit=ReflectionHit(p,j,reflectionNormal(p,c,e,f));
   }
 }
 // A reflected ray can return to another triangle of its own mesh. Use a
 // distance bias, never an object ID exclusion. The traversal limit bounds
 // work for pathological overlapping or nearly coplanar triangles.
 let invDir=1.0/select(rd,vec3f(1e-15),abs(rd)<vec3f(1e-15));
 var at=0;
 for(var step=0;step<512;step++){
   if(at>=lengthInTexels){break;}
   let lo=texel(tree,at);
   let hi=texel(tree,at+1);
   let next=i32(lo.w);
   let t0=(lo.xyz-origin-vec3f(bias*0.1))*invDir;
   let t1=(hi.xyz-origin+vec3f(bias*0.1))*invDir;
   let enter=min(t0,t1);
   let leave=max(t0,t1);
   let begin=max(max(enter.x,enter.y),max(enter.z,bias));
   let end=min(min(leave.x,leave.y),min(leave.z,closest));
   if(begin>end){at=next;continue;}
   at+=2;
   if(hi.w==0.0){continue;}
   let row=i32(hi.w)-1;
   for(var triangle=0;triangle<4;triangle++){
     if(at>=next){break;}
     let start=at;
     at+=6;
     let a=texel(tree,start).xyz;
     let e1=texel(tree,start+1).xyz-a;
     let e2=texel(tree,start+2).xyz-a;
     let pvec=cross(rd,e2);
     let det=dot(e1,pvec);
     if(abs(det)<1e-18){continue;}
     let diff=origin-a;
     let u=dot(diff,pvec)/det;
     if(u<0.0||u>1.0){continue;}
     let qvec=cross(diff,e1);
     let v=dot(rd,qvec)/det;
     if(v<0.0||u+v>1.0){continue;}
     let t=dot(e2,qvec)/det;
     if(t<=bias||t>=closest){continue;}
     let p=origin+t*rd;
     if(!retained(p,models,row)){continue;}
     let n=(1.0-u-v)*texel(tree,start+3).xyz+u*texel(tree,start+4).xyz+v*texel(tree,start+5).xyz;
     closest=t;
     hit=ReflectionHit(p,row,n*inverseSqrt(max(dot(n,n),1e-30)));
   }
 }
 return hit;
}`);

// RGB is the illuminated surface before interreflection. A stores signed
// view-space Z relative to the orbit target for better half-float precision.
// Empty texels are zero. Sampling the visible surface layer limits this
// effect to on-screen neighbours, with the studio taking over at the edges.
export const studioBounce=wgslFn(`fn studioBounce(p:vec3f,gradient:vec3f,lit:vec3f,coat:vec4f,roughness:f32,rig:vec4f,env:vec4f,projection:mat4x4f,layer:texture_2d<f32>,offset:f32,models:texture_2d<f32>,counts:vec3f,world:mat4x4f,tree:texture_2d<f32>)->vec3f{
 let size=vec2f(textureDimensions(layer,0));
 let ortho=projection[3][3]>0.5;
 let eye=select(normalize(-p),vec3f(0.0,0.0,1.0),ortho);
 let q=dot(gradient,gradient);
 let unit=select(eye,gradient*inverseSqrt(max(q,1e-20)),q>1e-20);
 let n=select(-unit,unit,dot(unit,eye)>0.0);
 let focal=vec2f(projection[0][0],-projection[1][1]);
 let w=select(-p.z,1.0,ortho);
 let center=(p.xy*focal*(0.5/max(w,0.00001))+0.5)*size;
 let span=2.0*w/projection[1][1];
 let pixel=span/size.y;

 // A spiral of camera-space horizon samples. A coplanar neighbour has
 // zero weight. Distance falloff avoids halos across a depth discontinuity.
 let reflected=reflect(-eye,n);
 var nearby=vec3f(0.0);
 var total=0.0;
 var occlusion=0.0;
 var bounced=vec3f(0.0);
 let seed=fract(52.982*fract(dot(floor(center),vec2f(0.06711,0.00584))));
 var axis=vec2f(cos(6.2831853*seed),sin(6.2831853*seed));
 let turn=mat2x2f(-0.737369,0.675490,-0.675490,-0.737369);
 for(var i=0;i<i32(counts.z);i++){
   axis=turn*axis;
   let t=(f32(i)+0.5)/counts.z;
   let xy=floor(center+axis*(1.8+t*t*size.y*0.134));
   if(any(xy<vec2f(0.0))||any(xy>=size)){continue;}
   let other=textureLoad(layer,vec2i(xy),0);
   if(all(other==vec4f(0.0))){continue;}
   let z=other.a-offset;
   let pos=vec3f(((xy+0.5)/size*2.0-1.0)*select(-z,1.0,ortho)/focal,z);
   let dp=pos-p;
   let ds=dot(dp,dp)+pixel*pixel;
   let cosine=dot(n,dp)*inverseSqrt(ds);
   let weight=max(cosine-0.055,0.0)/(1.0+ds/(span*span*0.010))*(48.0/counts.z);
   occlusion+=weight;
   bounced+=weight*other.rgb;
   let alignment=max(dot(reflected,dp)*inverseSqrt(ds),0.0);
   let contribution=weight*alignment*alignment*alignment*alignment;
   nearby+=contribution*other.rgb;
   total+=contribution;
 }
 let ao=exp(-occlusion*(0.105+0.018*rig.w));
 var result=lit*ao+bounced*0.004;
 var gloss=coat.x;
 var specular=coat.y;
 var rough=roughness;
 if(max(gloss,specular)<0.001){return expose(result,rig);}
 if(counts.x+counts.y<0.5){
   // Weighted cone of indirect light for meshes, avoiding hard screen
   // space ray intersections and their associated disocclusion bands.
   return expose(mix(result,nearby/max(total,0.0001),max(gloss,specular)*0.45*total/(1.0+total)),rig);
 }

 let view=transpose(mat3x3f(world[0].xyz,world[1].xyz,world[2].xyz));
 let bias=max(0.000002,span*0.00016);
 var origin=(world*vec4f(p,1.0)).xyz;
 var v=eye;
 var norm=n;
 var throughput=1.0;
 var base=result;
 for(var i=0;i<2;i++){
   let rd=reflect(-v,norm);
   let dir=(world*vec4f(rd,0.0)).xyz;
   let hit=nearestMirror(origin,dir,select(span*2.2,max(150.0,span*2.2),specular>0.0),bias,models,i32(counts.x),tree,i32(counts.y));
   if(hit.row<0){break;}
   let k=hit.row;
   let f2=textureLoad(models,vec2i(2,k),0);
   let tint=textureLoad(models,vec2i(4,k),0);
   let first=textureLoad(models,vec2i(5,k),0);
   let last=textureLoad(models,vec2i(6,k),0);
   let otherCoat=textureLoad(models,vec2i(7,k),0);
   let grad=view*hit.normal;
   let newP=view*(hit.pos-world[3].xyz);
   let clip=projection*vec4f(newP,1.0);
   let shade=polish(-rd,grad,tint,first,last.rgb,otherCoat,rig,env,clamp(clip.x/max(clip.w,0.001),-1.0,1.0),world);
   let d=length(hit.pos-origin)/span;
   let distanceAttenuation=1.0-smoothstep(0.14,2.2,d);
   let grazing=1.0-clamp(abs(dot(v,norm)),0.0,1.0);
   let soft=gloss*(0.48+0.50*grazing*grazing)*distanceAttenuation;
   throughput*=mix(soft,0.955,specular)*f2.w*(1.0-0.93*rough*rough);
   // Each additional reflection loses light inside the cavity, most
   // noticeably where two sheets meet and hide the studio panels.
   let mirror=shade*mix((0.09+0.74*ao)*select(1.0,0.44,i>0),select(0.94,0.78,i>0),specular);
   result+=throughput*(mirror-base);
   if(throughput<0.03||dot(grad,grad)<0.01||max(otherCoat.x,otherCoat.y)<0.001){break;}
   origin=hit.pos;
   rough=first.w;
   gloss=otherCoat.x;
   specular=otherCoat.y;
   base=mirror;
   v=-rd;
   norm=grad;
 }
 return expose(result,rig);
}`,[polish,mirrors,expose]);
