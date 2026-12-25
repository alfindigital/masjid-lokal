import { expect, test } from 'vitest';
import { formatCombinedFridayWaText } from '../../src/domain/schedule';

test('Friday message translates labels, dates and currency but preserves community data', () => {
  const text = formatCombinedFridayWaText({
    english: true, currency: 'USD', masjidName: 'Masjid Jumat',
    period: {from:'2026-12-12',to:'2026-12-18'},
    summary: {openingBalance:0,openingMovements:0,adjustments:0,income:1250,expense:0,transferIn:0,transferOut:0,closingBalance:1250},
    fridaySchedule:null, announcements:[],
    regularStudies:[{id:'a',dayOfWeek:5,startTime:'11:00',title:'Kajian Rutin',speaker:'Ahmad',location:'Masjid'}],
  });
  expect(text).toContain('Friday announcement: Masjid Jumat');
  expect(text).toContain('Study groups:');
  expect(text).toContain('Friday 11:00: Kajian Rutin');
  expect(text).toContain('18 Dec 2026');
  expect(text.replaceAll('\u00a0',' ')).toContain('USD 12.50');
});
