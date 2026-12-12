import {memo,useEffect,useMemo,useState} from 'react';
import {Calendar,Clock} from 'lucide-react';
import {activePromotions,type PromoRule} from '../promotions/promotions.ts';
const EMPTY:PromoRule[]=[];
export const CashClock=memo(function CashClock(){
  const [now,setNow]=useState(()=>new Date());
  useEffect(()=>{const timer=setInterval(()=>setNow(new Date()),15000);return()=>clearInterval(timer);},[]);
  const dateLabel=now.toLocaleDateString('pt-BR',{weekday:'short',day:'numeric',month:'short',year:'numeric'}).replace(/^./,c=>c.toUpperCase()).replace(/\./g,'');
  const timeLabel=now.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
  return <><span><Calendar size={14}/>{dateLabel}</span><span><Clock size={14}/>{timeLabel}</span></>;
});
// Atualiza o caixa só quando uma promoção realmente entra/sai de vigência.
export function useActivePromotions(rules:PromoRule[],online:boolean):PromoRule[]{
  const initial=useMemo(()=>online&&rules.length?activePromotions(rules,Date.now()):EMPTY,[rules,online]);
  const [snapshot,setSnapshot]=useState(()=>({source:rules,active:initial,online}));
  useEffect(()=>{
    if(!online||!rules.length)return;
    const update=()=>{
      const active=activePromotions(rules,Date.now());
      setSnapshot(prev=>prev.source===rules&&prev.online===online&&prev.active.length===active.length&&prev.active.every((p,i)=>p===active[i])?prev:{source:rules,active,online});
    };
    update();
    const timer=setInterval(update,15000);
    return()=>clearInterval(timer);
  },[rules,online]);
  return snapshot.source===rules&&snapshot.online===online?snapshot.active:initial;
}
