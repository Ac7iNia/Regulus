import type {PublicationLabel} from '@projective3d/render';

// Screen and export share measured MathLive boxes. Text and rules remain
// separate so raster and vector output can use the same positions.
export type MathNode={localName:string;textContent:string|null;children:ArrayLike<MathNode>};
type Glyph={text:string;size:number;italic:boolean;x:number;y:number;family?:string;bold?:boolean};
type Rule={points:number[][];weight:number;accent?:{paths:string[];matrix:number[]}};
export type Mark=Glyph|Rule;
export type Box={width:number;above:number;below:number;marks:Mark[]};
type Measure=(text:string,size:number,italic:boolean)=>number;
type Bounds=Pick<TextMetrics,'actualBoundingBoxLeft'|'actualBoundingBoxRight'|'actualBoundingBoxAscent'|'actualBoundingBoxDescent'>;

// Test the positioned ink, never the source point. A dragged name can be
// inside the crop while its point is outside it, or the other way around.
// Keep all pieces of a partly visible formula and let the viewport clip it.
export function labelInFrame(marks:readonly Mark[],width:number,height:number,fontSize:number,halo:boolean,
  bounds:(text:string,size:number,italic:boolean,family?:string,bold?:boolean)=>Bounds){
  const intersects=(left:number,top:number,right:number,bottom:number,pad:number)=>
    !(right< -pad||bottom< -pad||left>width+pad||top>height+pad);
  return marks.some(mark=>{
    if('text' in mark){
      const box=bounds(mark.text,mark.size,mark.italic,mark.family,mark.bold);
      const {actualBoundingBoxLeft:l,actualBoundingBoxRight:r,actualBoundingBoxAscent:a,actualBoundingBoxDescent:d}=box;
      if(![l,r,a,d].every(Number.isFinite))return true;
      return intersects(mark.x-l,mark.y-a,mark.x+r,mark.y+d,1+(halo?mark.size*.07:0));
    }
    const x=mark.points.map(p=>p[0]),y=mark.points.map(p=>p[1]);
    return intersects(Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y),1+mark.weight/2+(halo?fontSize*.07:0));
  });
}
export function place(box:Box,dx:number,dy:number):Mark[]{
  return box.marks.map(m=>'text' in m?{...m,x:m.x+dx,y:m.y+dy}:
    {...m,points:m.points.map(([x,y])=>[x+dx,y+dy])});
}
export function formulaBox(source:string,math:MathNode|Box|undefined,measure:Measure,size:number,typeset=false){
  if(math&&'marks' in math)return math;
  // Retain compatibility for non-browser callers supplying explicit MathML.
  function glyph(text:string,size:number,italic:boolean):Box{
    return {width:measure(text,size,italic),above:.78*size,below:.22*size,marks:[{text,size,italic,x:0,y:0}]};
  }
  function layout(node:MathNode,size:number,depth=0):Box{
    if(depth>40)throw new Error('标签嵌套过深');
    const tag=node.localName,parts=Array.from(node.children);
    const child=(i:number,factor=1)=>layout(parts[i],size*factor,depth+1);
    if(tag==='math'||tag==='mrow'||tag==='mstyle'||tag==='mtd'){
      const row:Box={width:0,above:0,below:0,marks:[]};
      for(let i=0;i<parts.length;i++){
        const b=child(i);
        const operator=typeset&&parts[i].localName==='mo'?parts[i].textContent??'':'';
        const unary=/^[+−-]$/.test(operator)&&(i===0||/^[(:=,<>+−]$/.test(parts[i-1].textContent??''));
        const gap=operator===':'?size*.13:!unary&&/^[=+−⋅×÷±⇒⇔∼⟂<>≤≥]$/.test(operator)?size*.18:0;
        row.width+=gap;
        row.marks.push(...place(b,row.width,0));row.width+=b.width;
        row.width+=gap;
        row.above=Math.max(row.above,b.above);row.below=Math.max(row.below,b.below);
      }
      return row;
    }
    if(tag==='msubsup'){
      const base=child(0),sub=child(1,.7),sup=child(2,.7);
      const y1=Math.max(.3*size,base.below),y2=Math.min(-.5*size,.3*size-base.above);
      return {width:base.width+Math.max(sub.width,sup.width),above:sup.above-y2,below:sub.below+y1,
        marks:[...base.marks,...place(sub,base.width,y1),...place(sup,base.width,y2)]};
    }
    if(tag==='mover'||tag==='munder'){
      const base=child(0);
      if(tag==='mover'&&['⃗','→','¯'].includes(parts[1].textContent??'')){
        const y=-base.above-size*.12,end=base.width;
        const arrow=parts[1].textContent==='¯'?[]:[[end-.15*size,y-size*.12],[end,y],[end-.15*size,y+size*.12]];
        return {...base,above:base.above+size*.3,marks:[...base.marks,{points:[[0,y],[end,y],...arrow],weight:size*.045}]};
      }
      const accent=child(1,.78),width=Math.max(base.width,accent.width),top=tag==='mover';
      const y=top?-base.above-accent.below:base.below+accent.above;
      return {width,above:top?accent.above-y:base.above,below:top?base.below:accent.below+y,
        marks:[...place(base,(width-base.width)/2,0),...place(accent,(width-accent.width)/2,y)]};
    }
    if(tag==='mtable'){
      const rows=parts.map(row=>Array.from(row.children,c=>layout(c,size,depth+1)));
      const metrics=rows.map(row=>({above:Math.max(...row.map(cell=>cell.above)),below:Math.max(...row.map(cell=>cell.below))}));
      const widths=Array.from({length:Math.max(...rows.map(row=>row.length))},(_,i)=>Math.max(...rows.map(row=>row[i]?.width??0)));
      const height=metrics.reduce((n,m)=>n+m.above+m.below+size*.3,0);
      const marks:Mark[]=[];
      const above=height/2+size*.25;
      let y=-above;
      rows.forEach((row,i)=>{
        let x=0;
        y+=metrics[i].above+size*.15;
        row.forEach((cell,j)=>{marks.push(...place(cell,x+(widths[j]-cell.width)/2,y));x+=widths[j]+size*.6;});
        y+=metrics[i].below+size*.15;
      });
      return {width:widths.reduce((n,w)=>n+w+size*.6,0)-size*.6,above,below:height-above,marks};
    }
    if(tag==='msub'||tag==='msup'){
      const base=child(0),script=child(1,.7);
      const dy=tag==='msub'?Math.max(.24*size,base.below):Math.min(-.48*size,.3*size-base.above);
      return {width:base.width+script.width,above:Math.max(base.above,script.above-dy),below:Math.max(base.below,script.below+dy),
        marks:[...base.marks,...place(script,base.width,dy)]};
    }
    if(tag==='mfrac'){
      const a=child(0,.8),b=child(1,.8),width=Math.max(a.width,b.width)+size*.2;
      const bar=-size*.25,y1=bar-.12*size-a.below,y2=bar+.12*size+b.above;
      return {width,above:a.above-y1,below:b.below+y2,
        marks:[...place(a,(width-a.width)/2,y1),...place(b,(width-b.width)/2,y2),
          {points:[[0,bar],[width,bar]],weight:size*.055}]};
    }
    if(tag==='msqrt'){
      const a=child(0),width=.78*size+a.width,above=a.above+size*.11;
      return {width,above,below:a.below,marks:[...place(a,.72*size,0),
        {points:[[0,-size*.25],[size*.15,-size*.36],[size*.32,a.below],[size*.57,-above],[width,-above]],weight:size*.06}]};
    }
    if(!['mn','mo','mi','mtext','mspace'].includes(tag))throw new Error('不支持的公式标签');
    if(tag==='mspace')return glyph(' ',size,false);
    const text=node.textContent??'';
    return glyph(text,size,tag==='mi'&&!/^(sin|cos|tan|log|ln|exp|abs|or)$/.test(text));
  }
  try{
    if(math){
      const box=layout(math,size);
      if(box.width>0&&Number.isFinite(box.width)&&Number.isFinite(box.above+box.below))return box;
    }
  }catch{/* Retain the source for unsupported markup. */}
  return glyph(source,size,true);
}
export function labelMarks(label:PublicationLabel,math:MathNode|Box|undefined,measure:Measure,fontSize=21){
  const size=label.axis?fontSize*19/21:fontSize;
  const box=formulaBox(label.text,math,measure,size);
  // Match the on-screen label anchor, including its minimum button width.
  const x=label.axis?5:13+Math.max(0,(13-box.width)/2);
  return place(box,label.x+x,label.y-(label.axis?4:7));
}
