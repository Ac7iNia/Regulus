import {coefficient,fraction} from '@projective3d/library';
import {formulaLatex} from './formulaMath';

const rationalPattern=/^-?\d+(?:\/\d+)?$/;
const tex=(s:string)=>formulaLatex(s)??s;

function bigGcd(a:bigint,b:bigint):bigint{
  a=a<0n?-a:a;
  b=b<0n?-b:b;
  while(b)[a,b]=[b,a%b];
  return a;
}

function isqrt(n:bigint):bigint{
  if(n<2n)return n;
  let x=n,y=(x+1n)>>1n;
  while(y<x){x=y;y=(x+n/x)>>1n;}
  return x;
}

function splitSquareFactor(n:bigint):{outside:bigint;inside:bigint}{
  if(n<=0n)return {outside:0n,inside:n};
  if(n===1n)return {outside:1n,inside:1n};
  const root=isqrt(n);
  if(root*root===n)return {outside:root,inside:1n};
  let outside=1n,rem=n;
  while(rem%4n===0n){outside*=2n;rem/=4n;}
  const limit=10000n;
  for(let d=3n;d<=limit&&d*d<=rem;d+=2n){
    const sq=d*d;
    while(rem%sq===0n){outside*=d;rem/=sq;}
  }
  const remRoot=isqrt(rem);
  if(remRoot*remRoot===rem){outside*=remRoot;rem=1n;}
  return {outside,inside:rem};
}

function formatScaledRadical(sign:string,num:bigint,inside:bigint,den:bigint):string{
  if(num===0n||inside===0n)return '0';
  const body=inside===1n?String(num):(num===1n?'':String(num))+'\\sqrt{'+inside+'}';
  return sign+(den===1n?body:'\\frac{'+body+'}{'+den+'}');
}

function parseRational(s:string):readonly [bigint,bigint]|null{
  if(!rationalPattern.test(s))return null;
  try{
    const [n,d]=coefficient(s);
    return d===0n?null:fraction(n,d);
  }catch{return null;}
}

export function exactSqrtLatex(squared:string):string{
  const q=parseRational(squared);
  if(!q||q[0]<0n)return '\\sqrt{'+tex(squared)+'}';
  const [p,d]=q;
  if(p===0n)return '0';
  const {outside,inside}=splitSquareFactor(p*d);
  const g=bigGcd(outside,d);
  return formatScaledRadical('',outside/g,inside,d/g);
}

export function exactCosineLatex(numerator:string,denominatorSquared:string):string{
  const num=parseRational(numerator),den=parseRational(denominatorSquared);
  if(!num||!den||den[0]<=0n)return '\\frac{'+tex(numerator)+'}{\\sqrt{'+tex(denominatorSquared)+'}}';
  const [a,b]=num,[c,d]=den;
  if(a===0n)return '0';
  const sign=a<0n?'-':'';
  const absA=a<0n?-a:a;
  const {outside,inside}=splitSquareFactor(c*d);
  const top=absA*outside,bot=b*c;
  const g=bigGcd(top,bot);
  return formatScaledRadical(sign,top/g,inside,bot/g);
}
