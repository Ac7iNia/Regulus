import type {ExactComplexInput as NumberInput} from '@projective3d/contracts';
import {complexLiteral} from '@projective3d/library';
import {rootDefinition,rootText} from './isolatedRoot.ts';

// Drawing names are arbitrary text. Do not allow a name to introduce TeX
// commands, alignment columns or comments in a copied formula.
function escapeText(s:string){
  const special:Record<string,string>={'\\':'\\textbackslash{}','^':'\\textasciicircum{}','~':'\\textasciitilde{}'};
  return s.replace(/[\r\n\t]/g,' ').replace(/[\\{}#$%&_~^]/g,c=>special[c]??'\\'+c);
}

// Only allow known math atoms. A renamed object is never raw TeX.
const greekNames='alpha beta gamma delta varepsilon zeta eta theta iota kappa lambda mu nu xi o pi rho varsigma sigma tau upsilon varphi chi psi omega'.split(' ');
const greekSymbols=new Map([...('αβγδεζηθικλμνξοπρςστυφχψωΓΔΘΛΞΠΣΥΦΨΩϵϕϑϖϱ')].map((c,i)=>
  [c,[...greekNames,...'Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega epsilon phi vartheta varpi varrho'.split(' ')][i]]));
const greekCommands=new Set(greekSymbols.values());
function nameAtom(atom:string){
  if(greekCommands.has(atom)&&atom!=='o')return '\\'+atom;
  return [...atom].map((c,i)=>{
    const letter=greekSymbols.get(c);
    if(letter)return letter==='o'?'o':'\\'+letter+(/[a-zA-Z]/.test(atom[i+1]??'')?' ':'');
    const k='ΑΒΕΖΗΙΚΜΝΟΡΤΧ'.indexOf(c);
    return k<0?c:'ABEZHIKMNOPTX'[k];
  }).join('');
}
function mathName(name:string){
  const token=name.replace(/[₀-₉]+/g,digits=>'_'+digits.normalize('NFKC'))
    .replace(/′/g,"'").replace(/″/g,"''").replace(/‴/g,"'''")
    .replace(/_\{([A-Za-z0-9Α-Ωα-ω]+)\}/g,'_$1');
  const m=/^([a-zA-ZΑ-ΡΣ-Ωα-ωϵϕϑϖϱ][a-zA-Z0-9Α-ΡΣ-Ωα-ωϵϕϑϖϱ]*)('*)((?:_[a-zA-Z0-9Α-ΡΣ-Ωα-ωϵϕϑϖϱ]+)*)('*)$/.exec(token);
  if(!m)return;
  return nameAtom(m[1])+(m[3]?'_{'+m[3].slice(1).split('_').map(nameAtom).join(',')+'}':'')+m[2]+m[4];
}

export class ExportMath {
  readonly latex:boolean;
  private readonly roots=new Map<string,string>();
  constructor(latex:boolean){this.latex=latex;}
  text(label:string){return this.latex?'\\text{'+escapeText(label)+'}':label;}
  identifier(name:string){
    return this.latex?mathName(name)??this.text(name):name;
  }
  unit(dimension=0){
    return !dimension?'':this.latex?'\\,\\mathrm{L}'+(dimension===1?'':'^{'+dimension+'}'):' · L'+(dimension===1?'':'^'+dimension);
  }
  // Format internal math tokens before inserting any escaped identifiers.
  real(source:string):string{
    if(!this.latex)return source;
    const scoped=source.replace(/\balg\(([-\d,/]+;[-\d/]+;[-\d/]+);[-\d,/]+\)/g,(literal,key:string)=>{
      const root=rootDefinition(literal)!;
      if(!this.roots.has(key)){
        const id=this.roots.size+1;
        const name='α'+id;
        const equation=this.real(root.equation.replaceAll('α',name));
        this.roots.set(key,equation+',\\quad '+this.real(root.interval[0]+' < '+name+' < '+root.interval[1]));
      }
      const index=[...this.roots.keys()].indexOf(key)+1;
      return rootText(literal).replaceAll('α','α'+index);
    });
    let out='';
    const close:string[]=[];
    for(const token of scoped.match(/sqrt\(|α\d+|\d+\/\d+|\^-?\d+|[eE][+-]?\d+|./gu)??[]){
      if(token==='sqrt('){out+='\\sqrt{';close.push('}');}
      else if(token==='('){out+='\\left(';close.push('\\right)');}
      else if(token===')')out+=close.pop()??')';
      else if(token.startsWith('α'))out+='\\alpha_{'+token.slice(1)+'}';
      else if(/^\d+\//.test(token))out+='\\frac{'+token.replace('/','}{')+'}';
      else if(token.startsWith('^'))out+='^{'+token.slice(1)+'}';
      else if(/^[eE]/.test(token))out+='\\times 10^{'+token.slice(1)+'}';
      else if(token==='*')out+='\\,';
      else if(token==='≠')out+='\\ne ';
      else out+=escapeText(token);
    }
    return out;
  }
  number(input:NumberInput):string{
    const z=typeof input==='string'?complexLiteral(input):input;
    if(typeof z==='string')return this.real(z);
    const [re,im]=z;
    if(im==='0')return this.real(re);
    if(!this.latex)return 'Complex('+re+','+im+')';
    const negative=/^-\d+(?:\/\d+)?$/.test(im);
    const abs=negative?im.slice(1):im;
    const factor=abs==='1'?'':/^\d+(?:\/\d+)?$/.test(abs)?this.real(abs):this.real('('+abs+')');
    return (re==='0'?'':this.real(re))+(negative?'-':re==='0'?'':'+')+factor+'\\mathrm{i}';
  }
  tuple(values:readonly NumberInput[],homogeneous=true){
    const items=values.map(x=>this.number(x));
    return this.latex?'\\left('+items.join(homogeneous?' : ':',\\, ')+'\\right)':'('+items.join(homogeneous?' : ':', ')+')';
  }
  matrix(rows:readonly (readonly string[])[]){
    return this.latex?'\\begin{pmatrix}'+rows.map(r=>r.join(' & ')).join(' \\\\ ')+'\\end{pmatrix}':
      '['+rows.map(r=>'['+r.join(', ')+']').join(', ')+']';
  }
  polynomial(coefficients:readonly NumberInput[],monomials:readonly string[]){
    const terms:string[]=[];
    coefficients.forEach((z,i)=>{
      const raw=typeof z==='string'?z:z[1]==='0'?z[0]:undefined;
      if(raw==='0')return;
      const simple=raw!==undefined&&/^-?\d+(?:\/\d+)?$/.test(raw);
      const negative=simple&&raw.startsWith('-');
      const variable=this.real(monomials[i]);
      const c=simple?this.real(raw.replace(/^-/,'').replace(/^1$/,variable?'':'1')):this.number(z);
      const factor=simple||!variable?c:this.latex?'\\left('+c+'\\right)':'('+c+')';
      const operator=negative?terms.length?' - ':'-':terms.length?' + ':'';
      terms.push(operator+factor+(factor&&variable?(this.latex?'\\,':'*'):'')+variable);
    });
    return terms.join('')||'0';
  }
  format(title:string,lines:string[]){
    if(!this.latex)return title?[title,...lines].join('\n'):lines.join('\n');
    const list=[...(title?[this.text(title)]:[]),...lines,...this.roots.values()];
    if(list.length===1)return list[0];
    if(list.length===2)return list.join('\\quad ');
    return '\\begin{aligned}\n&'+list.join(' \\\\\n&')+'\n\\end{aligned}';
  }
}
