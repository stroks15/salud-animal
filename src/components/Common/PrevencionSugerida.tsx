import React,{useMemo,useState} from 'react';
import {notaRazaTamano,sugerenciasPrevencion} from '../../domain/services/prevencionCatalogoService';
export const PrevencionSugerida:React.FC<{compacto?:boolean}>=()=>{
 const[especie,setEspecie]=useState('Perro');const[edad,setEdad]=useState(8);const[raza,setRaza]=useState('');
 const items=useMemo(()=>sugerenciasPrevencion(especie,edad,raza),[especie,edad,raza]);
 return <section className="rounded-3xl bg-white p-5 shadow space-y-4" aria-label="Prevención sugerida">
  <h2 className="text-xl font-bold text-teal-900">Mi mascota: prevención sugerida</h2>
  <p className="text-sm text-slate-600">Vacunas y desparasitación precargadas por especie y edad. Son sugerencias: el veterinario valida producto, raza, peso y riesgo antes de aplicar.</p>
  <div className="grid grid-cols-3 gap-2">
   <label className="text-xs font-semibold">Especie<select value={especie} onChange={e=>setEspecie(e.target.value)} className="mt-1 w-full min-h-[44px] rounded-xl border px-2"><option>Perro</option><option>Gato</option></select></label>
   <label className="text-xs font-semibold">Edad (semanas)<input type="number" min={0} value={edad} onChange={e=>setEdad(Number(e.target.value))} className="mt-1 w-full min-h-[44px] rounded-xl border px-2"/></label>
   <label className="text-xs font-semibold">Raza<input value={raza} onChange={e=>setRaza(e.target.value)} placeholder="Ej. Pug" className="mt-1 w-full min-h-[44px] rounded-xl border px-2"/></label>
  </div>
  <p className="text-sm bg-teal-50 text-teal-900 rounded-xl p-3">{notaRazaTamano(raza)}</p>
  <ul className="space-y-2">{items.map(i=><li key={i.nombre} className="rounded-2xl border p-3"><div className="flex justify-between gap-2"><b className="text-sm">{i.nombre}</b><span className="text-[11px] bg-teal-100 text-teal-800 rounded-full px-2 py-1">{i.tipo}</span></div><p className="text-xs text-slate-600 mt-1">Desde {i.edadInicioSemanas} semanas · {i.refuerzo} · {i.frecuencia}</p><p className="text-xs mt-1">{i.nota}</p><p className="text-[11px] text-slate-500">Fuente: {i.fuente}</p></li>)}</ul>
 </section>};
