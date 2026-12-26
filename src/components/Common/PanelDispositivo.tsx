import React,{useEffect,useState} from 'react';
import {alertaMismoUsuario,cargarMovimientosDispositivo,contextoActual,guardarNombreDispositivo,registrarMovimientoDispositivo,solicitarUbicacionPanel,type MovimientoDispositivo} from '../../domain/services/dispositivoService';
export const PanelDispositivo:React.FC<{usuario:string;compacto?:boolean}>=({usuario})=>{
 const[ctx,setCtx]=useState(contextoActual());const[nombre,setNombre]=useState(ctx.nombre);const[movs,setMovs]=useState<MovimientoDispositivo[]>([]);const[ver,setVer]=useState(false);
 useEffect(()=>{let vivo=true;solicitarUbicacionPanel().then(async c=>{if(!vivo)return;setCtx(c);await registrarMovimientoDispositivo('sesion',usuario,'Inicio de sesión en panel veterinario');if(vivo)setMovs(await cargarMovimientosDispositivo())});return()=>{vivo=false}},[usuario]);
 const alerta=alertaMismoUsuario(movs,usuario);
 return <div className="bg-surface-container-low dark:bg-slate-800 p-xs px-sm rounded-xl border border-outline-variant/40 flex flex-col gap-xs">
  <p className="text-[11px] font-semibold flex items-center gap-xs"><span className="material-symbols-outlined text-[16px] text-primary">devices</span>Equipo y ubicación de movimientos</p>
  <label className="text-[11px]">Nombre de este equipo<input value={nombre} onChange={e=>setNombre(e.target.value)} onBlur={()=>setCtx({...ctx,nombre:guardarNombreDispositivo(nombre)||ctx.nombre})} className="mt-1 w-full min-h-[44px] rounded-lg border px-2 bg-white dark:bg-slate-900" placeholder="Ej. Teléfono de recepción"/></label>
  <p className="text-[11px] text-on-surface-variant">{ctx.descripcion} · {ctx.ubicacionAproximada}. Solo se guarda zona aproximada para cobros, cortes y agenda.</p>
  {alerta&&<p role="alert" className="text-[11px] font-semibold text-red-700 bg-red-50 rounded-lg p-2">{alerta}</p>}
  <button type="button" onClick={async()=>{setVer(!ver);setMovs(await cargarMovimientosDispositivo())}} className="min-h-[44px] rounded-xl bg-primary text-on-primary text-xs font-semibold">{ver?'Ocultar movimientos':'Ver movimientos por equipo'}</button>
  {ver&&<ul className="max-h-64 overflow-auto flex flex-col gap-2">{movs.length===0?<li className="text-[11px]">Aún no hay movimientos registrados.</li>:movs.slice(0,30).map(m=><li key={m.id} className="text-[11px] border-b pb-2"><b>{m.tipo}</b> · {m.usuario}<br/>{new Date(m.creadoEn).toLocaleString('es-MX')} · {m.dispositivo}<br/>{m.ubicacion}<br/>{m.detalle}</li>)}</ul>}
 </div>};
