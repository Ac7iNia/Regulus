import {createContext,useContext} from 'react';
export const Precision=createContext(8);
export const usePrecision=()=>useContext(Precision);
