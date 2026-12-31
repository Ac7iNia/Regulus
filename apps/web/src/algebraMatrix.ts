import {mathLimits} from '@projective3d/contracts';

export const gridSize=8;

// Limit allocation before expanding the template. The shared formula editor
// already switches long serialized LaTeX drafts to source editing.
export function matrixTemplate(rows:number,columns:number){
  if(!Number.isSafeInteger(rows)||!Number.isSafeInteger(columns)||rows<1||columns<1)return;
  if(rows*columns>1024){
    if(Math.max(rows,columns)>mathLimits.matrixAxis)return;
    return '\\operatorname{Matrix}('+rows+','+columns+')';
  }
  if(rows*(columns*3+1)+columns+64>4096)return;
  const row=Array(columns).fill('#?').join('&');
  const cells=Array(rows).fill(row).join('\\\\');
  return matrixLatex(cells,columns);
}

export function matrixLatex(cells:string,columns:number){
  // MathLive wraps bmatrix after ten columns, even in static markup.
  // Give a wider array an explicit column spec to keep its shape on re-edit.
  return columns<=10?'\\begin{bmatrix}'+cells+'\\end{bmatrix}':
    '\\left[\\begin{array}{'+'c'.repeat(columns)+'}'+cells+'\\end{array}\\right]';
}

// Empty editor slots have a default only inside a matrix, on commit. A
// partially entered expression such as a fraction keeps its missing operand.
export function fillMatrixCells(text:string){
  if(!text.includes('\\begin{'))return text;
  return text.replace(/(\\begin\{([bpv]?matrix|array)\}(?:\{c+\})?)([\s\S]*?)(\\end\{\2\})/g,
    (all,start:string,_env:string,body:string,end:string)=>{
      if(body.includes('\\begin{'))return all;
      const rows=body.split('\\\\');
      const cells=rows.map((row,index)=>{
        if(index&&index===rows.length-1&&!row.trim())return row;
        return row.split('&').map(cell=>{
          if(!cell.trim())return '0';
          return cell.replace(/^(\s*)(?:\\placeholder(?:\[[^\]]*\])?\{\s*\}|#\?|\{\})(\s*)$/,(_,left,right)=>left+'0'+right);
        }).join('&');
      });
      return start+cells.join('\\\\')+end;
    });
}
