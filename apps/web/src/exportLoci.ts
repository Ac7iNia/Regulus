import type {ConstructionDefinition as Definition,Equation,GeometryValue,ParameterTerm} from '@projective3d/contracts';
import type {ExportMath} from './exportMath.ts';

type Terms=Equation['terms']|readonly ParameterTerm[]|NonNullable<GeometryValue['isogonalSurface']>['terms'];
export function polynomial(m:ExportMath,terms:Terms,variables:string){
  const monomials=terms.map(t=>t.powers.flatMap((k,i)=>k?[variables[i]+(k===1?'':'^'+k)]:[]).join('*'));
  return m.polynomial(terms.map(t=>t.coefficient),monomials);
}
export function chart(m:ExportMath,source:Definition|undefined,frame:Equation['frame'],defs:readonly Definition[]){
  if(!frame)return m.text('世界齐次坐标');
  if(source?.tool.package==='projective3d.basic'&&/^(IsoconjugatePlane|PivotQuartic|ComplexQuartic|PivotSeptic).*Map$/.test(source.tool.name)){
    const id=source.inputs[0];
    source=defs.find(d=>d.id===id);
  }
  if(source&&['projective3d.basic','projective3d.tetrahedron'].includes(source.tool.package)&&
      /^(Bary|IsogonalPlane|Isoconjugat|PivotQuartic|ComplexQuartic|PivotSeptic)/.test(source.tool.name)){
    const inputs=source.inputs.slice(0,source.tool.name.endsWith('Points')?4:1);
    const names=inputs.map(id=>defs.find(d=>d.id===id)?.name??'?');
    return m.text('四面体 '+names.join(', ')+' | 齐次重心坐标');
  }
  // A personal tool need not expose an internal frame as one of its inputs.
  // In that case identify the chart by its actual ordered world columns.
  return m.text('重心标架的世界齐次顶点 ')+frame.map(p=>m.tuple(p)).join(', ');
}
function parameterLines(m:ExportMath,polys:readonly (readonly ParameterTerm[])[],variables:string,
  ranges:readonly string[],projective:boolean,product=false){
  const lines=polys.map((p,i)=>'xyzw'[i]+' = '+polynomial(m,p,variables));
  lines.push([...variables].join(', ')+(m.latex?'\\in\\mathbb{C}':' ∈ ℂ'));
  if(polys.length===4)lines.push(m.real('(x,y,z,w) ≠ (0,0,0,0)'));
  if(product)lines.push(m.text('实显示参数域 ℝP¹ × ℝP¹'));
  else if(projective)lines.push(m.text('实显示参数域 '+(variables.length===2?'ℝP²':'ℝP¹')));
  else if(ranges.length===2*variables.length){
    const intervals=[...variables].map((x,i)=>x+(m.latex?'\\in ':' ∈ ')+'['+m.real(ranges[2*i])+', '+m.real(ranges[2*i+1])+']');
    lines.push(m.text('实显示区间 ')+intervals.join(', '));
  }
  return lines;
}
export function homogeneousRows(v:GeometryValue){
  const entries=v.cubic?.entries??v.isogonalCurve?.entries;
  if(!entries)return;
  const terms=entries.length===8?['s','t']:entries.length===12?['s^2','s*t','t^2']:['s^3','s^2*t','s*t^2','t^3'];
  return [...'xyzw'].map((name,i)=>({name,coefficients:entries.slice(i*terms.length,(i+1)*terms.length),terms}));
}
export function locusLines(m:ExportMath,d:Definition,v:GeometryValue,defs:readonly Definition[],inline=false){
  // A single formula sits in the author's own sentence. A mixed-chart system
  // must still distinguish its equations, even when embedded inline.
  const header=(label:string)=>inline?[]:[label];
  const quartic=v.quartic??v.interpolatedQuartic??v.symmetricQuartic;
  if(quartic)return [...header(chart(m,d,quartic.frame,defs)),polynomial(m,quartic.terms,'xyzw')+' = 0'];
  if(v.isogonalSurface)return [...header(chart(m,d,v.isogonalSurface.frame,defs)),polynomial(m,v.isogonalSurface.terms,'xyzw')+' = 0'];
  const rows=homogeneousRows(v);
  if(rows){
    const lines=[...header(m.text('世界齐次坐标')),...rows.map(({name,coefficients,terms})=>name+' = '+m.polynomial(coefficients,terms)),
      m.latex?'[s:t]\\in\\mathbb{P}^{1}(\\mathbb{C})':'[s:t] ∈ ℙ¹(ℂ)'];
    if(v.isogonalCurve&&!inline){
      const {chart:[i,j],excluded}=v.isogonalCurve;
      lines.push(m.text('原像重心坐标 ')+(m.latex?'[s:t]=[\\lambda_{'+i+'}:\\lambda_{'+j+'}]':'[s:t] = [λ'+i+':λ'+j+']'));
      for(const {parameter,multiplicity} of excluded)
        lines.push(m.text('原像基点 ')+'(s:t) = '+m.tuple(parameter)+m.text(', 约去 '+multiplicity+' 次因子'));
    }
    return lines;
  }
  const eqs=v.triangleCubic?.polynomial??v.equations;
  if(eqs){
    const labels=eqs.map((e,i)=>{
      const source=d.tool.name.startsWith('Intersect')?defs.find(p=>p.id===d.inputs[i]):d;
      return chart(m,source,e.frame,defs);
    });
    const same=labels.every(x=>x===labels[0]);
    return [...(same?header(labels[0]):[]),...eqs.map((e,i)=>
      (same?'':labels[i]+(m.latex?'\\quad ':' | '))+polynomial(m,e.terms,'xyzw')+' = 0')];
  }
  if(v.surfaceSection){
    const {world,realPlotRanges,polynomial:restriction}=v.surfaceSection;
    return [...header(m.text('世界齐次坐标')),...parameterLines(m,world,'uv',realPlotRanges,false),
      m.text('参数域方程 ')+polynomial(m,restriction,'uv')+' = 0'];
  }
  const map=v.parameterMap!;
  return [...header(map.homogeneous?chart(m,d,map.frame,defs):m.text('世界直角坐标')),
    ...parameterLines(m,map.polynomials,map.variables.join(''),map.realPlotRanges,!!d.appearance?.projectiveDomain,
      map.variables.length===2&&!!d.appearance?.biprojectiveDomain)];
}
