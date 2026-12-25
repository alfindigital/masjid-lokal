import {test,expect} from 'vitest';
import {recap} from '../../src/domain/ramadan';

const date='2027-02-12';
const receipt={date,moneyAmount:70,riceGrams:500,muzakiName:'secret'};
test('inclusive dates and separate zakat, only distributed amounts counted',()=>{
 const result=recap(date,date,{income:40,expense:15,transferIn:999},[receipt,{...receipt,date:'2027-02-13'}],[{...receipt,status:'planned'}]);
 expect(result).toEqual({income:40,expense:15,net:25,received:{money:70,rice:500},paid:{money:0,rice:0}});
});
test('reject reversed or malformed range',()=>{
 for(const start of ['2027-02-13','2027-02-30','']) expect(()=>recap(start,date,{income:0,expense:0},[],[])).toThrow();
});
import {cashRows,studyDates} from '../../src/domain/ramadan';
test('cash detail uses only counted flows and rejects inconsistent totals',()=>{
 const line={date,categoryName:'Cash',fundName:'General',amount:42,privateNote:'secret'};
 const lines=['opening','adjustment','transfer','reversal','income','expense'].map(kind=>({...line,kind,amount:kind==='expense'?-12:42}));
 expect(cashRows(lines,{income:42,expense:12})).toEqual([{date,label:'Cash',amount:42},{date,label:'Cash',amount:-12}]);
 expect(()=>cashRows(lines,{income:0,expense:12})).toThrow();
});
test('weekly active studies only, inclusive, no staff notes',()=>{
 const study={isActive:true,dayOfWeek:5,title:'Study',startTime:'16:30',notes:'secret'};
 expect(studyDates(date,'2027-02-19',[study,{...study,isActive:false}])).toEqual([
 {date,title:'Study',time:'16:30'},{date:'2027-02-19',title:'Study',time:'16:30'}]);
 expect(studyDates('2027-02-13','2027-02-18',[study])).toEqual([]);
});
