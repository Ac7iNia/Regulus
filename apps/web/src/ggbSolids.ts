import type {GgbRecipe,GgbRef} from './ggbTypes.ts';

const xyz=['x','y','z'];
const squared=(v:string[])=>v.map(x=>x+'^2').join('+');

export function solidRecipes(name:string,inputs:readonly GgbRef[],count:number,
    helper:(recipe:GgbRecipe)=>GgbRef):GgbRecipe[]|undefined{
  const [a,b,c]=inputs,n=inputs.length;
  const aux=(kind:string,body:string)=>helper({kind,body}).label;
  const scalar=(expr:string)=>aux('数值','Scalar('+expr+')');
  // World coordinates for three-component Curve and Surface expressions.
  let unit:string|undefined;
  const measure=(length:string)=>scalar(length+'/x('+(unit??=aux('点','(1,0,0)'))+')');
  const position=(p:string)=>xyz.map(k=>measure(k+'('+p+')'));
  const vector=(from:string,to:string)=>aux('向量','Vector('+from+','+to+')');
  const cross=(x:string,y:string)=>aux('向量','Cross('+x+','+y+')');
  const scaled=(v:string,r:string)=>{
    const norm=aux('长度','Length('+v+')');
    return xyz.map(k=>scalar('v'+k+'('+v+')/'+norm+'*'+r));
  };
  // (D.(X-A))^2 = k |X-A|^2. QuadricForm stores full cross coefficients.
  const quadric=(p:string[],d:string[],k:string)=>{
    const s=scalar(p.map((x,i)=>x+'*'+d[i]).join('+'));
    const linear=(i:number)=>'2*('+d[i]+'*'+s+'-'+k+'*'+p[i]+')';
    const mixed=(i:number,j:number)=>'-2*'+d[i]+'*'+d[j];
    return 'QuadricForm('+[...d.map(x=>k+'-'+x+'^2'),k+'*('+squared(p)+')-'+s+'^2',
      mixed(0,1),mixed(0,2),linear(0),mixed(1,2),linear(1),linear(2)].join(',')+')';
  };
  if(name==='Locus'&&n===2&&count===1&&a.kind==='点'&&['点','常数','数值'].includes(b.kind))
    return [{kind:'轨迹',body:'Locus('+a.label+','+b.label+')'}];
  if(name==='CircumcircleArc'&&n===3&&count===1&&inputs.every(p=>p.kind==='点')){
    const args=inputs.map(p=>p.label).join(',');
    const circle=aux('圆','Circle('+args+')'),o=aux('点','Center('+circle+')');
    const r=vector(o,a.label),normal=cross(vector(a.label,b.label),vector(a.label,c.label));
    const u=xyz.map(k=>measure('v'+k+'('+r+')'));
    const v=scaled(cross(normal,r),measure(aux('长度','Length('+r+')')));
    // The ordered normal and supplementary inscribed angle select the arc through B.
    const theta=scalar('2*(pi-'+aux('数值','Angle('+args+')')+')');
    const f=position(o).map((x,i)=>x+'+'+u[i]+'*cos(t)+'+v[i]+'*sin(t)');
    return [{kind:'参数曲线',body:'Curve('+f.join(',')+',0,'+theta+')'}];
  }
  if(name==='InfiniteCone'&&n===3&&count===1&&a.kind==='点'&&b.kind==='直线'&&['常数','数值'].includes(c.kind)){
    const dir=aux('向量',b.label+'.dir'),d=xyz.map(k=>measure('v'+k+'('+dir+')'));
    // Keep the exact cosine supplied by Angle. Evaluating its size in radians
    // would turn an exact plane section into an unsupported numeric section.
    const cosine=scalar('cos('+c.label+')');
    // Supplementary axial angles describe the same double cone. Only the
    // zero-radius and right-angle cases collapse it to lower dimension.
    const guard=scalar(c.sourceType==='angle3d'
      ?cosine+'*(1-'+cosine+'^2)'
      :'sqrt('+c.label+')*sqrt(pi/2-('+c.label+'))');
    const k=scalar(cosine+'^2*('+squared(d)+')*('+guard+'/'+guard+')');
    return [{kind:'二次曲面',body:quadric(position(a.label),d,k)}];
  }
  if(name==='Cone'&&n===3&&count===3&&a.kind==='点'&&b.kind==='点'&&['常数','数值','长度','线段'].includes(c.kind)){
    const axis=aux('直线','Line('+a.label+','+b.label+')');
    const plane=aux('平面','PerpendicularPlane('+a.label+','+axis+')');
    const sphere=aux('球','Sphere('+a.label+','+(c.kind==='线段'?'1*':'')+c.label+')');
    const radius=measure(sphere+'.r');
    const e=vector(aux('点','Point('+plane+',0,0)'),aux('点','Point('+plane+',1,0)'));
    const u=scaled(e,radius),v=scaled(cross(axis+'.dir',e),radius);
    const base=position(a.label),apex=position(b.label);
    // The first patch spans the base disk and then the side. The third output
    // is the independently styled side only. Neither extends beyond the apex.
    const surface=(closed:boolean)=>{
      const h=closed?'((v-1+abs(v-1))/2)':'v',w=closed?'(1-abs(v-1))':'(1-v)';
      const f=base.map((x,i)=>x+'+('+apex[i]+'-'+x+')*'+h+'+('+u[i]+'*cos(u)+'+v[i]+'*sin(u))*'+w);
      return 'Surface('+f.join(',')+',0,2*pi,0,'+(closed?2:1)+')';
    };
    return [{kind:'有限圆锥',body:surface(true),cone:{base,apex,u,v}},
      {kind:'圆',body:'Intersect('+sphere+','+plane+')'},{kind:'参数曲面',body:surface(false)}];
  }
  if(name==='IntersectPath'&&n===2&&count===1){
    const q=inputs.find(i=>i.kind==='二次曲面'||i.kind==='有限圆锥');
    if(!q||!inputs.some(i=>i.kind==='轴平面'&&i.label==='xOyPlane'))return;
    let label=q.label;
    if(q.kind==='有限圆锥'){
      if(!q.cone)return;
      const {base,apex,u,v}=q.cone;
      // An untrimmed section is valid only if the whole base disk lies strictly
      // across z=0 from the apex. Keep both inequalities live after edits.
      const guard=scalar('sqrt(-'+base[2]+'*'+apex[2]+')*sqrt('+base[2]+'^2-'+u[2]+'^2-'+v[2]+'^2)');
      const d=base.map((x,i)=>scalar(x+'-'+apex[i]));
      const h=scalar(squared(d));
      const k=scalar(h+'^2/('+h+'+'+squared(u)+')*('+guard+'/'+guard+')');
      label=aux('二次曲面',quadric(apex,d,k));
    }
    const plane=aux('平面','HomogeneousPlane(0,0,1,0)');
    return [{kind:'圆锥曲线',body:'Intersect('+label+','+plane+')'}];
  }
}
