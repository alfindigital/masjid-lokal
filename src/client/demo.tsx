import {createRoot} from 'react-dom/client';
import {useState} from 'react';
import {english,t,languageLink} from './ui/i18n';
import {parseMoney,CURRENCIES,type Currency} from '../domain/money';
import {recap} from '../domain/ramadan';
import {RamadanCard} from './features/reports/RamadanPanel';

function Demo(){
 const [currency,choose]=useState<Currency>(english?'USD':'IDR');
 const [items,update]=useState<number[]>([]);
 const [amount,setAmount]=useState('');
 const [error,setError]=useState(false);
 const scale=currency==='IDR'?10000:100;
 const from='2027-02-10',to='2027-02-26';
 const rows=[{date:from,label:t('Infak Ramadan','Ramadan donations'),amount:320*scale},
 {date:'2027-02-15',label:t('Buka puasa','Iftar meals'),amount:-75*scale},
 ...items.map(value=>({date:to,label:value>0?t('Infak','Donation'):t('Belanja','Supplies'),amount:value}))];
 const income=rows.reduce((n,row)=>n+Math.max(0,row.amount),0);
 const expense=rows.reduce((n,row)=>n-Math.min(0,row.amount),0);
 const totals=recap(from,to,{income,expense},[{date:from,moneyAmount:80*scale,riceGrams:5000}],[]);
 function reset(){update([]);setAmount('');setError(false);}
 function add(sign:number){
   const value=parseMoney(amount,currency);
   if(!value||Math.max(income,expense)+value>1e12){setError(true);return;}
   update([...items,sign*value]);setAmount('');setError(false);
 }
 return <main className="demo-wrap">
 <nav><a href={english?'/?lang=en':'/'}>Masjid Lokal</a><a href={languageLink()}>{english?'Indonesia':'English'}</a></nav>
 <section><h1>{t('Coba buku kas Ramadan','Try a Ramadan ledger')}</h1>
 <p>{t('Data fiktif. Semua perubahan hilang saat halaman dimuat ulang atau mata uang diganti.','Fictional data. Reloading or changing currency clears your edits.')}</p>
 <div className="demo-entry">
 <label>{t('Mata uang','Currency')}<select value={currency} onChange={e=>{choose(e.target.value as Currency);reset();}}>{CURRENCIES.map(x=><option key={x}>{x}</option>)}</select></label>
 <label>{t('Nominal','Amount')}<input inputMode="decimal" value={amount} onChange={e=> { setAmount(e.target.value); }} placeholder={currency==='IDR'?'25000':'12.50'}/></label>
 {error&&<p role="alert">{t('Masukkan nominal positif tanpa pemisah ribuan.','Enter a positive amount without grouping separators.')}</p>}
 <button className="button-primary" onClick={()=> { add(1); }}>{t('+ Pemasukan','+ Income')}</button>
 <button onClick={()=> { add(-1); }}>{t('− Pengeluaran','− Expense')}</button>
 <button onClick={reset}>{t('Ulangi demo','Reset demo')}</button>
 </div></section>
 <section aria-live="polite"><RamadanCard demo data={{name:'Masjid Al Falah',from,to,totals,rows,currency,agenda:[t('12 Feb · Sedekah dan kepedulian','Feb 12 · Giving and community')]}}/></section>
 </main>;
}
document.documentElement.lang=english?'en':'id';
const root=document.getElementById('demo');
if(root) createRoot(root).render(<Demo/>);
