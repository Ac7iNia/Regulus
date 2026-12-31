import type {Appearance,ConstructionDefinition,DefaultStyles,ObjectKind} from '@projective3d/contracts';

// A range edit may reuse the last evaluated geometry, but never combine a
// new formula, domain, or tool with the old result under a reused ID.
export function compareRanges(before:readonly ConstructionDefinition[],after:readonly ConstructionDefinition[],
  defaults:DefaultStyles,nextDefaults:DefaultStyles):'same'|'range'|'other'{
  if(before.length!==after.length)return 'other';
  let changed=false;
  function check(a:Appearance={},b:Appearance={}){
    if(a===b)return true;
    const {bounds,localRange,...rest}=a;
    const {bounds:nextBounds,localRange:nextRange,...next}=b;
    if(JSON.stringify(rest)!==JSON.stringify(next))return false;
    changed||=bounds!==nextBounds||JSON.stringify(localRange)!==JSON.stringify(nextRange);
    return true;
  }
  if(defaults!==nextDefaults){
    for(const kind of Object.keys({...defaults,...nextDefaults}) as ObjectKind[]){
      if(!check(defaults[kind],nextDefaults[kind]))return 'other';
    }
  }
  if(before!==after)for(let i=0;i<before.length;i++){
    if(before[i]===after[i])continue;
    const {appearance,...source}=before[i],{appearance:next,...target}=after[i];
    if(!check(appearance,next)||JSON.stringify(source)!==JSON.stringify(target))return 'other';
  }
  return changed?'range':'same';
}
