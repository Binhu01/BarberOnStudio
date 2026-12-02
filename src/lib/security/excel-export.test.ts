// @vitest-environment node
import {it,expect} from 'vitest';
import ExcelJS from 'exceljs';
it('exports a workbook using the patched UUID dependency',async()=>{const workbook=new ExcelJS.Workbook();const sheet=workbook.addWorksheet('Relatório');sheet.addRow(['Cliente','Valor']);sheet.addRow(['Local',50]);const bytes=await workbook.xlsx.writeBuffer();const read=new ExcelJS.Workbook();await read.xlsx.load(bytes);expect(read.getWorksheet('Relatório')?.getCell('B2').value).toBe(50);});
