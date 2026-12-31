import {algebraGlyph} from './algebraExtendedGlyphs';
import {classicalLatex,classicalValue,mapSignature} from './algebraNotation';
import type {Scope} from './algebraScope';
import {Formula} from './Formula';
import {matrixLatex} from './algebraMatrix';
import type {AlgebraValue} from '@projective3d/basic/algebra';

export function AlgebraGlyph({kind,tool,size=22,object=false}:{
  kind:string;tool?:string;size?:number;object?:boolean;
}){
  const {token,factor}=algebraGlyph(kind,tool,object);
  return <span className="algebra-glyph" aria-hidden="true"
    style={{width:size+5,height:size,fontSize:size*factor}}>
    <Formula>{token}</Formula>
  </span>;
}

export function ValueLabel({value,scope}:{value:AlgebraValue;scope?:Scope}){
  if(classicalValue(value)){
    const tex=classicalLatex(value.display);
    return tex?<Formula>{tex}</Formula>:<>{value.display}</>;
  }
  if(value.kind==='classification'&&Array.isArray(value.cases))return <span className="algebra-cases">
    {value.cases.map(({condition,result})=><span key={condition}><Formula>{condition}</Formula><span>{result}</span></span>)}
  </span>;
  if(typeof value.latex==='string')return <Formula>{value.latex}</Formula>;
  // Let Formula parse the exact expression before any generic script rewriting.
  if(value.kind==='polynomial')return <Formula>{value.display}</Formula>;
  if(value.kind==='matrix'&&value.frameId&&Array.isArray(value.entries)){
    return <span className="algebra-column" role="math" aria-label={value.display}>
      {value.entries.map(([z],i)=><Formula key={i}>{z.display}</Formula>)}
    </span>;
  }
  if(value.kind==='orbit'&&value.family==='tetrahedral'&&Number(value.size)>1)return <Formula>{'|\\mathrm{Orb}|='+value.size}</Formula>;
  if(value.kind==='stabilizer'&&value.family==='tetrahedral')return <Formula>{'|\\mathrm{Stab}|='+value.size}</Formula>;
  if((value.kind==='map'||value.kind==='homSpace')&&scope){
    const signature=mapSignature(value,scope);
    if(value.kind==='homSpace'){
      const endpoint=(v:AlgebraValue)=>v.objectId&&scope.objects.get(v.objectId)?.name;
      const from=endpoint(value.source as AlgebraValue),to=endpoint(value.target as AlgebraValue);
      if(from&&to)return <Formula>{'\\mathrm{Hom}('+from+','+to+')'}</Formula>;
    }else if(signature)return <Formula>{signature}</Formula>;
  }
  if(value.family==='abstract')return <Formula>{value.display}</Formula>;
  const text=value.display;
  if(text.length<=160&&/^\[\[[0-9+i.,/\s\]\[-]+\]\]$/.test(text)){
    const body=text.slice(2,-2).replace(/\]\s*,\s*\[/g,'\\\\').replaceAll(',','&');
    return <Formula>{matrixLatex(body,body.split('\\\\')[0].split('&').length)}</Formula>;
  }
  if(value.kind==='nullspace'&&text.length<=160){
    const basis=value.basis as AlgebraValue[][];
    return <Formula>{basis.length?'\\operatorname{span}\\{'+basis.map(v=>'('+v.map(a=>a.display).join(',')+')').join(',')+'\\}':'\\{0\\}'}</Formula>;
  }
  if(text.length>160)return <>{text}</>;
  if(value.kind==='orbit')return <Formula>{'\\left\\{'+text.slice(1,-1)+'\\right\\}'}</Formula>;
  if(value.kind==='stabilizer')return <Formula>{'\\{g\\mid '+String(value.condition)+'\\}'}</Formula>;
  const latex=text.replaceAll('ℚ','\\mathbb{Q}').replaceAll('ℂ','\\mathbb{C}').replaceAll('ℝ','\\mathbb{R}')
    .replaceAll('↷','\\curvearrowright ').replaceAll('→','\\to ').replaceAll('∶','\\colon ')
    .replaceAll('𝔽','\\mathbb{F}').replaceAll('ℤ','\\mathbb{Z}').replace(/([_^])(\d+)/g,'$1{$2}');
  return <Formula>{latex}</Formula>;
}
