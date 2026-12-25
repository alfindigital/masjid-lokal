import {isLocalDate} from './primitives';
interface Gift { date:string; moneyAmount:number; riceGrams:number }
export function validRange(from:string,to:string) {
  return isLocalDate(from) && isLocalDate(to) && from<=to;
}
export function recap(from:string,to:string,cash:{income:number;expense:number;transferIn?:number},receipts:Gift[],distributions:(Gift & {status:string})[]){
  if(!validRange(from,to)) throw new RangeError('INVALID_PERIOD');
  const sum=(items:Gift[])=>items.filter(x=>x.date>=from && x.date<=to).reduce((a,x)=>({
    money:a.money+x.moneyAmount,rice:a.rice+x.riceGrams
  }),{money:0,rice:0});
  const {income,expense}=cash;
  const result={income,expense,net:income-expense,received:sum(receipts),paid:sum(distributions.filter(x=>x.status==='distributed'))};
  if(![income,expense,result.net,...Object.values(result.received),...Object.values(result.paid)].every(Number.isSafeInteger)) throw new RangeError('INVALID_TOTAL');
  return result;
}

// The reports API supplies counted postings, excluding both halves of a reversal.
export function cashRows(lines:readonly {kind:string;date:string;categoryName:string|null;fundName:string;amount:number}[],summary:{income:number;expense:number}){
  let income=0,expense=0;
  const result=[];
  for(const row of lines){
    if(row.kind==='income') income+=row.amount;
    else if(row.kind==='expense') expense-=row.amount;
    else continue;
    result.push({date:row.date,label:row.categoryName??row.fundName,amount:row.amount});
  }
  if(income!==summary.income||expense!==summary.expense) throw new RangeError('CASH_MISMATCH');
  return result;
}

export function studyDates(from:string,to:string,studies:readonly {isActive:boolean;dayOfWeek:number;title:string;startTime:string}[]){
  if(!validRange(from,to)) throw new RangeError('INVALID_PERIOD');
  const first=Date.parse(from),last=Date.parse(to),day=86400000;
  const weekday=new Date(first).getUTCDay();
  const result=[];
  for(const study of studies){
    if(!study.isActive) continue;
    for(let time=first+((study.dayOfWeek-weekday+7)%7)*day;time<=last;time+=7*day){
      if(result.length>=5000) throw new RangeError('TOO_MANY_EVENTS');
      result.push({date:new Date(time).toISOString().slice(0,10),title:study.title,time:study.startTime});
    }
  }
  return result;
}
