import {useEffect,useState} from 'react';
import {inventoryAccess} from './service';
import type {InventoryUnit} from './types';

// Navigation is only a convenience. Every RPC and file read checks access again.
export function useInventoryAccess(actor?:string){
 const [units,setUnits]=useState<InventoryUnit[]>([]);
 useEffect(()=>{
  let current=true;setUnits([]);
  const refresh=()=>{if(actor)void inventoryAccess().then(data=>{if(current)setUnits(data.units);}).catch(()=>{if(current)setUnits([]);});};
  refresh();window.addEventListener('focus',refresh);
  return()=>{current=false;window.removeEventListener('focus',refresh);};
 },[actor]);
 return units;
}
