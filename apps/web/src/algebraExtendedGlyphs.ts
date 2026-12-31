// Keep the existing object category marks. Construction buttons describe
// the operation. The number scales longer TeX expressions into the same slot.
export const constructionMarks:Record<string,readonly [string,number]>={
  IsAbelian:['\\mathrm{Ab}',.72],IsNormal:['\\triangleleft',.9],IsField:['\\mathsf{Fld}',.6],
  IsInjective:['\\hookrightarrow',.84],IsSurjective:['\\twoheadrightarrow',.84],IsIsomorphism:['\\cong',.9],
  VertexAction:['\\curvearrowright_V',.7],EdgeAction:['\\curvearrowright_E',.7],
  FaceAction:['\\curvearrowright_F',.7],LineAction:['\\curvearrowright_L',.7],
  FixedPoints:['\\mathrm{Fix}',.57],PermutationRepresentation:['\\rho_X',.77],Invariants:['V^G',.78],
  StabGroup:['G_x',.8],Rank:['\\mathrm{rk}',.72],SymmetryGroup:['\\mathrm{Iso}',.6],
  RotationGroup:['\\mathrm{Iso}^{+}',.48],calculus:['\\partial',.92],
  TensorMap:['\\tau',.9],TensorFactor:['\\iota_i',.8],Coprojection:['\\iota_i',.8],
  Subgroup:['H\\le',.62],AlternatingSubgroup:['A_n\\le',.54],Ideal:['I\\triangleleft',.64],
  IdealElement:['a_I',.84],Matrix:['[a_{ij}]',.58],Projection:['\\pi',.86],BilinearForm:['\\mathrm{Bil}',.58],Tensor:['\\otimes',.9],
  FieldMatrix:['[a_{ij}]',.58],LinearMap:['\\varphi',.86],Hom:['\\mathrm{Hom}',.48],
  Subspace:['U\\le',.62],Basis:['\\mathcal B',.84],ChangeBasis:['P_{B\\to C}',.5],
  Substructure:['\\le',.9],Quotient:['\\mathit{A/B}',.54],ProductOf:['\\times',.9],Coproduct:['\\amalg',.9],
  DirectSum:['\\oplus',.9],QuotientSpace:['\\mathit{V/W}',.54],Injection:['\\iota_i',.8],
  Compose:['\\circ',.92],Kernel:['\\ker',.64],Image:['\\mathrm{im}',.68],
  SetElement:['x',.86],FiniteSet:['\\{x_i\\}',.57],BinaryOperation:['\\star',.9],
  TableGroup:['(G,\\star)',.46],PermutationGroup:['\\langle g_i\\rangle',.55],
  MatrixGroup:['\\langle A_i\\rangle',.55],GeneratedSubgroup:['H\\le',.62],
  PresentedGroup:['\\langle X|R\\rangle',.42],ConstrainedGroup:['G_{P}',.76],
  DirectProduct:['\\times',.9],FactorProjection:['\\pi_i',.8],Homomorphism:['\\varphi',.86],
  Elements:['\\{a_i\\}',.56],ElementAt:['a_i',.8],Contains:['\\in',.9],
  PolynomialRing:['K[t]',.53],ExtensionField:['\\mathit{L/K}',.57],
  FieldEmbedding:['\\hookrightarrow',.78],Subfield:['K\\le',.62],Subring:['S\\le',.62],
  Submodule:['N\\le',.62],QuotientModule:['\\mathit{M/N}',.52],
  Subalgebra:['B\\le',.62],MultilinearForm:['B_n',.72],
  TensorProduct:['\\otimes',.9]
};

const categories:Record<string,string>={
  group:'Grp',ring:'Ring',field:'Fld',module:'Mod',space:'Vect',algebra:'Alg'
};
const symbols:Record<string,string>={
  ringPolynomial:'f',groebnerBasis:'\\mathcal{G}',affineSet:'V_a',projectiveSet:'V_p',
  coordinateFrame:'\\mathcal{F}',polynomial:'F',
  metric:'g',geometricTensor:'T',connection:'\\Gamma',numericComponent:'t_i',numericMatrix:'[a_{ij}]',
  homomorphism:'\\varphi',homSpace:'\\mathrm{Hom}',assumption:'H',sample:'s',verification:'\\vdash',linearSolution:'X',
  representation:'\\rho',set:'S',operation:'\\star',fieldMatrix:'[a_{ij}]',basis:'\\mathcal{B}',image:'\\mathrm{im}',
  expression:'f',parameterMatrix:'[a_{ij}]',classification:'\\Sigma',solutions:'\\mathcal{S}',scalar:'a',symbol:'x',group:'G',ring:'R',field:'F',ideal:'I',element:'a',
  space:'V',module:'M',algebra:'A',form:'\\mathrm{Bil}',tensor:'\\otimes',map:'f',integer:'\\mathbb{Z}',
  nullspace:'\\ker',action:'\\curvearrowright',orbit:'\\mathrm{Orb}',stabilizer:'\\mathrm{Stab}',boolean:'\\equiv',kernel:'\\ker',matrix:'[a_{ij}]'
};
const notation:Record<string,string>={
  CyclicGroup:'C_n',SymmetricGroup:'S_n',AlternatingGroup:'A_n',AlternatingSubgroup:'A_n',
  // Pass the quotient labels as TeX so Formula preserves the inline slash.
  Subgroup:'H',QuotientGroup:'\\mathit{G/H}',QuotientRing:'\\mathit{R/I}',
  ResidueRing:'\\mathbb{Z}/n\\mathbb{Z}',Field:'\\mathbb{K}',PrimeField:'\\mathbb{F}_p',
  IdentityMap:'\\mathrm{id}',
  GroupElement:'g',RingElement:'r',FieldElement:'k',VectorSpaceElement:'v',ModuleElement:'m',AlgebraElement:'a',
  TetrahedralAction:'\\Delta',Action:'\\curvearrowright',Orbit:'\\mathrm{Orb}',Stabilizer:'\\mathrm{Stab}',Representation:'\\rho',
  Inclusion:'\\iota',Apply:'f(a)',Add:'+',Multiply:'\\times',Inverse:'a^{-1}',Scale:'\\lambda v',
  EvaluateForm:'B(u,v)',Order:'|G|',Dimension:'\\dim'
};

function category(kind:string){return '\\mathsf{'+categories[kind]+'}';}
export function algebraGlyph(kind:string,tool?:string,object=false){
  const general=object&&Object.hasOwn(categories,kind)||tool?.startsWith('Abstract');
  const mark=tool&&(!object||tool==='IdealElement'||tool==='SetElement')?constructionMarks[tool]:undefined;
  const token=general?category(kind):mark?.[0]||tool&&notation[tool]||symbols[kind]||'x';
  const compact=['\\mathrm{Hom}','[a_{ij}]','\\dim','\\ker','f(a)','\\mathrm{Bil}','\\mathrm{Orb}','\\mathrm{Stab}'];
  const factor=general?(categories[kind].length===4 ? .54 : .65):
    mark?mark[1]:tool==='ResidueRing' ? .46 : token==='B(u,v)' ? .41 : token.includes('/')||compact.includes(token) ? .58 : .86;
  return {token,factor};
}
