import {gcd} from './polynomial.ts';
import {encode,type Poly} from './roots.ts';

const limit=1n<<8192n,small=1n<<32n;
const bits=(n:bigint)=>n?(n<0n?-n:n).toString(2).length:0;

// For reduced a_i/b_i let D=lcm(b_i), G=gcd(a_i). G and D are
// coprime, so the integer coordinates (a_i/G)(D/b_i) are primitive.
// Keep the entire expression grouped: a downstream square must also
// square the scale. This uses the ordinary scalar grammar throughout.
export function encodeSelected(prefix:string,p:Poly,extended:boolean){
  const plain=()=>prefix+p.map(encode).join(',')+')';
  if(!extended||p.length<4||p.every(([x,d])=>x> -small&&x<small&&d<small))return plain();
  let width=0,content=0n,denominator=1n;
  for(const [x,d] of p){
    if(x>=limit||x<= -limit||d>=limit)return plain();
    width+=bits(x)+bits(d);
    if(content!==1n)content=gcd(content,x);
    if(d!==1n&&d!==denominator)denominator=denominator/gcd(denominator,d)*d;
    if(denominator>=limit)return plain();
  }
  if(width<2048||!content||content===1n&&denominator===1n)return plain();
  let cost=bits(content)+bits(denominator);
  const values:bigint[]=[];
  for(const [x,d] of p){
    const n=(x/content)*(denominator/d);
    cost+=bits(n);
    // Preserve single-root literals unless the vector at least halves,
    // or the uncompressed map is approaching the scalar byte limit.
    if(n>=limit||n<= -limit||cost*(width<262144?2:1)>width)return plain();
    values.push(n);
  }
  return '('+encode([content,denominator])+'*'+prefix+values.join(',')+'))';
}
