import {Formula} from './Formula';
import {usePrecision} from './Precision';

export const numericTerm=(x:number,precision:number)=>
  String(Number(x.toPrecision(precision))).replace(/e\+?(-?\d+)$/,'\\times 10^{$1}');

export function NumericMatrix({rows,label}:{rows:readonly (readonly number[])[];label:string}){
  const precision=usePrecision();
  return <div className="matrix-result"><table aria-label={label}><tbody>
    {rows.map((row,i)=><tr key={i}>{row.map((v,j)=><td key={j}><Formula>{numericTerm(v,precision)}</Formula></td>)}</tr>)}
  </tbody></table></div>;
}
