import {maxLabelPt,minLabelPt,validLabelPt,type PrintOptions} from './publicationSettings.ts';

const positive=(x:number|undefined):x is number=>x!==undefined&&Number.isFinite(x)&&x>0;

// PDF widths and the projected style unit use 72 bp/in. Only the font
// size is in TeX pt (72.27/in). Scaling a whole figure uses a unitless
// width ratio, so a fixed TeX size must not be converted a second time.
export function paperLabelSizes(pageWidthPt:number|undefined,insertMm:number,targetPt:number,
  options:Pick<PrintOptions,'fontSize'|'labelSizePt'>,styleUnit?:number){
  const pageMm=positive(pageWidthPt)&&pageWidthPt<=14400?pageWidthPt*25.4/72:undefined;
  const exportPt=options.labelSizePt??(positive(styleUnit)?options.fontSize*styleUnit*72.27/72:undefined);
  const ratio=positive(pageMm)&&positive(insertMm)&&insertMm>=.1?insertMm/pageMm:undefined;
  const estimated=positive(ratio)&&positive(exportPt)?exportPt*ratio:undefined;
  const required=positive(ratio)&&positive(targetPt)?targetPt/ratio:undefined;
  const error=!positive(pageMm)?'请设置有效的导出页宽':
    !positive(ratio)?'插图宽度至少为 0.1 mm':
    !positive(targetPt)?'目标字号须大于 0':
    !validLabelPt(required)?'导出字号须在 '+minLabelPt+' 至 '+maxLabelPt+' pt 之间':undefined;
  return {pageMm,exportPt,estimated,required,error,canApply:!error};
}
