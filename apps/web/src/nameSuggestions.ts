import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import {formulaText} from '@projective3d/basic';
import {indexedSpelling} from '@projective3d/library';

const words='alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega'.split(' ');
const letters='αβγδεζηθικλμνξοπρστυφχψω';
const greek=new Map<string,string>();
words.forEach((word,i)=>{
  greek.set(word,letters[i]);
  greek.set(word[0].toUpperCase()+word.slice(1),letters[i].toUpperCase());
});

// Only suggest whole identifiers. A path, an embedded digit or a suffix in
// an arbitrary word may be significant, e.g. T.A1 or alphaBeta.
function suggestedStem(stem:string){
  return greek.get(stem)??(/^[A-Za-zΑ-Ωα-ω]$/.test(stem)?stem:undefined);
}

export function nameSuggestion(input:string,target:Definition,definitions:readonly Definition[],names?:ReadonlyMap<string,string>){
  const raw=input.trim(),match=/^([A-Za-zΑ-Ωα-ω]+)(?:_?(\d+))?('*)$/.exec(raw);
  if(!match||raw.length>4096)return;
  const [,stem,index,prime]=match,letter=suggestedStem(stem);
  if(!letter)return;
  const label=letter+(index?'_'+index:'')+prime;
  if(label===raw)return;
  // Use the command reader's real spelling for π, α_1 and θ_1. In particular
  // a scalar called π would be unreachable because pi is a constant.
  const name=formulaText(label,false);
  if(name.length>4096||name===target.name||target.kind==='scalar'&&name==='pi')return;
  const spellings=new Set([label,name,stem+(index?'_'+index:'')+prime]);
  const taken=(s:string)=>spellings.has(indexedSpelling(s));
  if(definitions.some(d=>d.id!==target.id&&(taken(d.name)||taken(names?.get(d.id)??''))))return;
  return {name,label};
}

// Rewrite a complete range only. Keep the original order, padding, primes
// and repeated prefix, then let the ordinary batch preview validate it.
export function templateSuggestion(input:string){
  const raw=input.trim();
  const match=/^([A-Za-zΑ-Ωα-ω]+)_?(\{(?:i|\d+\.\.\d+)\}|\d+\.\.\d+)('*)$/.exec(raw);
  const pair=/^([A-Za-zΑ-Ωα-ω]+)_?(\d+)('*)\.\.\1_?(\d+)\3$/.exec(raw);
  const parts=match??pair;
  if(!parts)return;
  const letter=suggestedStem(parts[1]);
  if(!letter)return;
  const prefix=formulaText(letter+'_',false);
  const value=prefix+parts[2]+parts[3]+(pair?'..'+prefix+pair[4]+pair[3]:'');
  if(value!==raw)return value;
}
