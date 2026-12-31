type Face={family:string;italic:boolean;bold:boolean;rule:string};
let faces:Face[]=[];
let loading:Promise<void>|undefined;

// MathLive and the application's static renderer use these local font faces.
// An SVG opened as an image cannot read its parent page's web fonts, so embed
// only the faces used in each SVG. Keep the font payload out of the UI chunk.
export function loadFormulaFonts(){
  return loading??=import('./mathFontData.ts').then(async({fontData})=>{
    faces=Object.entries(fontData).flatMap(([file,url])=>{
      const parts=/(KaTeX_\w+)-(Regular|Bold|Italic|BoldItalic)\.woff2$/.exec(file);
      if(!parts||!/^data:font\/woff2;base64,[a-zA-Z0-9+/]+=*$/.test(url))return [];
      const [,family,variant]=parts,italic=variant.includes('Italic'),bold=variant.includes('Bold');
      const rule='@font-face{font-family:'+family+';font-style:'+(italic?'italic':'normal')+
        ';font-weight:'+(bold?700:400)+';src:url('+url+') format("woff2")}';
      return [{family,italic,bold,rule}];
    });
    if(!faces.length)throw new Error('未取得公式字体');
    await Promise.all(faces.map(({family,italic,bold})=>
      document.fonts.load((italic?'italic ':'')+(bold?'bold ':'')+'32px '+family)));
  });
}

export function withFormulaFonts(body:string){
  const used=new Set<string>();
  for(const m of body.matchAll(/<text [^>]*font-family="(KaTeX_\w+)"[^>]*>/g)){
    const family=m[1],italic=m[0].includes('font-style="italic"'),bold=m[0].includes('font-weight="bold"');
    const face=faces.find(f=>f.family===family&&f.italic===italic&&f.bold===bold)
      ??faces.find(f=>f.family===family&&f.italic===italic)??faces.find(f=>f.family===family);
    if(face)used.add(face.rule);
  }
  return used.size?'<style>'+[...used].join('')+'</style>'+body:body;
}
