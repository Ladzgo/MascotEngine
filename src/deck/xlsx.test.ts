import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {sheetRows, xlsxTables} from './xlsx.js';

test('sheetRows: shared strings, numbers, gaps by cell ref, inline strings', () => {
  const xml = '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>North &amp; East</t></is></c><c r="C2"><v>1200</v></c></row></sheetData>';
  assert.deepEqual(sheetRows(xml, ['region', 'revenue']), [['region', '', 'revenue'], ['North & East', '', '1200']]);
});

test('xlsxTables: a minimal workbook -> one table named after the file', async () => {
  const z = new JSZip();
  z.file('xl/workbook.xml', '<workbook><sheets><sheet name="Sales" sheetId="1"/></sheets></workbook>');
  z.file('xl/sharedStrings.xml', '<sst><si><t>month</t></si><si><t>rev</t></si><si><t>Jan</t></si></sst>');
  z.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>5</v></c></row></sheetData></worksheet>');
  const t = await xlsxTables(await z.generateAsync({type: 'nodebuffer'}), 'q1.xlsx');
  assert.deepEqual(t, [{name: 'q1', columns: ['month', 'rev'], rows: [['Jan', '5']]}]);
});

test('finishSlide: a computed chart on a bullet-less slide gets the chart layout', async () => {
  const {finishSlide, ingest} = await import('./deck.js');
  const src = ingest([{name: 's.csv', text: 'm,v\nJan,1\nFeb,2\n'}]);
  assert.equal(finishSlide({layout: 'bullets', title: 't', chart: {table: 's', x: 'm', y: 'v'}}, src, 'x').layout, 'chart');
  assert.equal(finishSlide({layout: 'bullets', title: 't', stat: {value: '2', label: 'Feb'}}, src, 'y').layout, 'stat');
});
