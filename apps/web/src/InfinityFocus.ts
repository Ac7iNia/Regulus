import {createContext} from 'react';

export const InfinityFocus=createContext<((id:string,index?:number)=>void)|undefined>(undefined);
