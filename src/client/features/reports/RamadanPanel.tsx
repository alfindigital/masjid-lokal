import {useState} from 'react';
import {cashRows,recap,studyDates,validRange} from '../../../domain/ramadan';
import {formatMoney,type Currency} from '../../../domain/money';
import {apiClient,type LedgerResponseDto} from '../../api/client';
import {locale,t} from '../../ui/i18n';
import {formatDate,todayIn} from '../../ui/format';
import {PRINT_BODY_CLASS,PRINT_ROOT_ID,triggerPrintWithCleanup,unmountPrintReport} from './print';
import './ramadan.css';

export interface RamadanData {
  name:string; currency:Currency; from:string; to:string;
  totals:ReturnType<typeof recap>;
  agenda:string[];
  rows:{date:string;label:string;amount:number}[];
}
export function RamadanCard({data,demo=false}:{data:RamadanData;demo?:boolean}){
 const {name,currency,from,to,totals,agenda,rows}=data;
 const money=(amount:number)=>formatMoney(amount,currency,locale);
 function print(){
   const card=document.getElementById('ramadan-safe');
   if(!card)return;
   unmountPrintReport();
   const copy=card.cloneNode(true) as HTMLElement;
   copy.id=PRINT_ROOT_ID;
   copy.classList.add('print-report');
   document.body.append(copy);
   document.body.classList.add(PRINT_BODY_CLASS);
   triggerPrintWithCleanup();
 }
 return <>
 <article id="ramadan-safe" className="ramadan-card">
 <header><small>{demo?t('CONTOH / ','SAMPLE / '):''}RAMADAN / {currency}</small>
 <h2>{name}</h2><p>{formatDate(from)} – {formatDate(to)}</p>
 <p>{t('Selisih kas','Net cash flow')}</p><strong data-testid="net">{money(totals.net)}</strong></header>
 <dl>
 <dt>{t('Pemasukan','Income')}</dt><dd>{money(totals.income)}</dd>
 <dt>{t('Pengeluaran','Expenses')}</dt><dd>{money(totals.expense)}</dd>
 </dl>
 <h3>{t('Zakat terpisah dari kas','Zakat outside cash flow')}</h3>
 <dl>
 <dt>{t('Diterima','Collected')}</dt><dd>{money(totals.received.money)} · {totals.received.rice} g</dd>
 <dt>{t('Disalurkan','Distributed')}</dt><dd>{money(totals.paid.money)} · {totals.paid.rice} g</dd>
 </dl>
 <h3>{t('Agenda Ramadan','Ramadan programme')}</h3>
 {agenda.length?agenda.map((x,i)=><p key={i}>{x}</p>):<p>{t('Belum ada jadwal.','No scheduled events.')}</p>}
 <h3>{t('Rincian kas','Cash entries')}</h3>
 {rows.length?rows.map((x,i)=><div className="ramadan-entry" key={i}><span>{formatDate(x.date)}<br/>{x.label}</span><b>{money(x.amount)}</b></div>):<p>{t('Belum ada transaksi.','No entries.')}</p>}
 </article>
 <button type="button" className="button-primary" onClick={print}>{t('Cetak Ramadan A4','Print Ramadan A4')}</button>
 </>;
}

export function RamadanPanel({ledger}:{ledger:LedgerResponseDto}){
 const {name,id,timeZone,currency}=ledger.masjid;
 const today=todayIn(timeZone);
 const [from,setFrom]=useState(today.slice(0,8)+'01');
 const [to,setTo]=useState(today);
 const [data,setData]=useState<RamadanData|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState(false);
 async function load(){
   setBusy(true);setData(null);setError(false);
   try {
     const [cash,events,studies,received,paid]=await Promise.all([
       apiClient.getReport(id,{mode:'category',from,to}),
       apiClient.listFridaySchedules(id,{from,to}),apiClient.listStudies(id),
       apiClient.listZakatReceipts(id),apiClient.listZakatDistributions(id)
     ]);
     if(!cash.ok||!events.ok||!studies.ok||!received.ok||!paid.ok){setError(true);return;}
     setData({name,currency:currency??'IDR',from,to,
       totals:recap(from,to,cash.data.summary,received.data.receipts,paid.data),
       agenda:[
         ...events.data.map(x=>({date:x.fridayDate,time:'',title:x.topic.trim()!==''?x.topic:t('Salat Jumat','Friday prayers')})),
         ...studyDates(from,to,studies.data)
       ].sort((a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time))
         .map(x=>[formatDate(x.date),x.time,x.title].filter(Boolean).join(' | ')),
       rows:cashRows(cash.data.lines,cash.data.summary)
     });
   } catch {setError(true);} finally {setBusy(false);}
 }
 return <details className="panel ramadan-panel">
 <summary>{t('Laporan Ramadan','Ramadan report')}</summary>
 <p>{t('Pilih tanggal Ramadan setempat.','Select local Ramadan dates.')}</p>
 <label>{t('Mulai','Start')}<input disabled={busy} type="date" value={from} onChange={e=>{setFrom(e.target.value);setData(null);}}/></label>
 <label>{t('Sampai','End')}<input disabled={busy} type="date" value={to} onChange={e=>{setTo(e.target.value);setData(null);}}/></label>
 {!validRange(from,to)&&<p role="alert">{t('Periksa urutan tanggal.','Check the date range.')}</p>}
 <button type="button" disabled={busy||!validRange(from,to)} onClick={()=>void load()}>{t('Tampilkan Ramadan','Show Ramadan report')}</button>
 {error&&<p role="alert">{t('Data kas, jadwal atau zakat tidak tersedia. Periksa akses dan koneksi.','Cash, schedule or zakat data unavailable. Check access and connection.')}</p>}
 {data&&<RamadanCard data={data}/>}
 </details>;
}
