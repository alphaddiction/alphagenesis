import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import ExcelJS from 'exceljs';
import { ActionToolBridge } from '../bridge/action-tool-bridge';
import { ActionState } from '../contracts/types';
import { OfficeExecutor, parseNumericCellString } from '../executors/office-executor';

async function runOfficeTests(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-office-test-'));

  try {
    // 1. Crear libro Excel con filas numéricas, fórmulas reales (incl. normalización =SUMA -> =SUM) y fila TOTAL
    const monthlyPath = path.join(tmpDir, 'cuentas_diciembre.xlsx');
    const createRes = await ActionToolBridge.executeTool(
      'office_create_excel',
      {
        outputPath: monthlyPath,
        sheets: [
          {
            name: 'Cuentas Mensuales',
            title: 'Resumen Diciembre 2026',
            headers: ['Concepto', 'Ingresos', 'Gastos', 'Beneficio'],
            rows: [
              ['Consultoría IA', '2500.50', '400', '=B3-C3'],
              ['Licencias Alpha', '1800', '250.25', '=SUMA(B4,-C4)']
            ],
            currencyColumns: [2, 3, 4],
            summaryRowLabel: 'TOTAL'
          }
        ]
      },
      tmpDir
    );
    assert.equal(createRes.success, true, createRes.error);
    assert.equal(fs.existsSync(monthlyPath), true);

    // Leer de vuelta el Excel generado y comprobar fórmulas + estructura
    const readExcelRes = await ActionToolBridge.executeTool(
      'office_read_document',
      { path: 'cuentas_diciembre.xlsx' },
      tmpDir
    );
    assert.equal(readExcelRes.success, true, readExcelRes.error);
    assert.equal(readExcelRes.data.format, 'xlsx');
    assert.equal(readExcelRes.data.sheets[0].name, 'Cuentas Mensuales');
    const sheetRows = readExcelRes.data.sheets[0].rows as Array<{ rowNumber: number; values: unknown[] }>;
    assert.equal(sheetRows[0].values[0], 'Resumen Diciembre 2026');
    assert.equal(sheetRows[2].values[1], 2500.5);
    assert.deepEqual(sheetRows[2].values[3], { formula: '=B3-C3', result: null });
    assert.deepEqual(sheetRows[3].values[3], { formula: '=SUM(B4,-C4)', result: null });
    assert.equal(sheetRows[4].values[0], 'TOTAL');
    assert.deepEqual(sheetRows[4].values[1], { formula: '=SUM(B3:B4)', result: null });

    // 2. Clonar plantilla Excel existente conservando estilos corporativos y sin mutar la plantilla
    const templateExcelPath = path.join(tmpDir, 'plantilla_empresa.xlsx');
    const tplWb = new ExcelJS.Workbook();
    const tplWs = tplWb.addWorksheet('Informe');
    tplWs.getCell('A1').value = 'PLANTILLA OFICIAL EMPRESA';
    tplWs.getCell('A1').font = { bold: true, color: { argb: 'FF00FF00' } };
    tplWs.getCell('A2').value = 'Mes';
    tplWs.getCell('B2').value = 'Importe';
    await tplWb.xlsx.writeFile(templateExcelPath);

    const clonedOutPath = path.join(tmpDir, 'informe_relleno.xlsx');
    const cloneRes = await ActionToolBridge.executeTool(
      'office_create_excel',
      {
        outputPath: clonedOutPath,
        templatePath: 'plantilla_empresa.xlsx',
        sheets: [
          {
            name: 'Informe',
            startRow: 3,
            rows: [['Diciembre', '3200']],
            cellUpdatesList: [{ cell: 'C3', value: '=B3*0.21' }]
          }
        ]
      },
      tmpDir
    );
    assert.equal(cloneRes.success, true, cloneRes.error);
    assert.equal(cloneRes.data.usedTemplate, true);

    const checkCloned = new ExcelJS.Workbook();
    await checkCloned.xlsx.readFile(clonedOutPath);
    const clonedWs = checkCloned.getWorksheet('Informe');
    assert.ok(clonedWs);
    assert.equal(clonedWs.getCell('A1').value, 'PLANTILLA OFICIAL EMPRESA');
    assert.equal(clonedWs.getCell('A1').font?.color?.argb, 'FF00FF00');
    assert.equal(clonedWs.getCell('B3').value, 3200);
    assert.deepEqual(clonedWs.getCell('C3').value, { formula: 'B3*0.21' });

    // 3. CSV con punto y coma español y BOM UTF-8
    const csvPath = path.join(tmpDir, 'ventas.csv');
    fs.writeFileSync(csvPath, '\uFEFFFecha;Concepto;Total\n2026-12-01;Suscripción;49.90\n', 'utf8');
    const readCsv = await ActionToolBridge.executeTool('office_read_document', { path: 'ventas.csv' }, tmpDir);
    assert.equal(readCsv.success, true);
    assert.equal(readCsv.data.rows[1][2], '49.90');

    // 4. Word estructurado (.docx) + lectura posterior
    const wordRes = await ActionToolBridge.executeTool(
      'office_create_word',
      {
        outputPath: 'propuesta.docx',
        title: 'Propuesta Alpha Enterprise',
        subtitle: 'Cliente: Acme Iberia S.L.',
        footerText: 'Documento confidencial',
        sections: [
          {
            heading: 'Resumen Económico',
            paragraphs: ['Desglose mensual de implantación de Alpha en oficina.'],
            bullets: ['Instalación automatizada', 'Soporte y telemetría'],
            table: {
              headers: ['Servicio', 'Precio'],
              rows: [['Licencia Pro', '290 €']]
            }
          }
        ]
      },
      tmpDir
    );
    assert.equal(wordRes.success, true, wordRes.error);
    const readWord = await ActionToolBridge.executeTool('office_read_document', { path: 'propuesta.docx' }, tmpDir);
    assert.equal(readWord.success, true, readWord.error);
    assert.match(readWord.data.text, /Propuesta Alpha Enterprise/);
    assert.match(readWord.data.text, /Licencia Pro/);

    // 5. Plantilla Word (.docx) con {{variables}} y detección previa de marcadores
    await ActionToolBridge.executeTool(
      'office_create_word',
      {
        outputPath: 'plantilla_contrato.docx',
        title: 'Contrato {{empresa}}',
        sections: [
          {
            heading: 'Condiciones',
            paragraphs: ['Representante: {{cliente}} por importe de {{importe}}.']
          }
        ]
      },
      tmpDir
    );
    const readTplWord = await ActionToolBridge.executeTool(
      'office_read_document',
      { path: 'plantilla_contrato.docx' },
      tmpDir
    );
    assert.equal(readTplWord.success, true, readTplWord.error);
    assert.ok(readTplWord.data.placeholders.includes('{{cliente}}'));

    const filledWord = await ActionToolBridge.executeTool(
      'office_create_word',
      {
        outputPath: 'contrato_final.docx',
        templatePath: 'plantilla_contrato.docx',
        templateVariables: [
          { key: 'empresa', value: 'Alpha Labs' },
          { key: 'cliente', value: 'Alberto García' },
          { key: 'importe', value: '1.500 €' }
        ]
      },
      tmpDir
    );
    assert.equal(filledWord.success, true, filledWord.error);
    const verifyFilledWord = await ActionToolBridge.executeTool(
      'office_read_document',
      { path: 'contrato_final.docx' },
      tmpDir
    );
    assert.match(verifyFilledWord.data.text, /Alberto García/);
    assert.match(verifyFilledWord.data.text, /1\.500 €/);

    // 6. PDF paginado + extracción con pdf-parse v2
    const pdfRes = await ActionToolBridge.executeTool(
      'office_create_pdf',
      {
        outputPath: 'balance_mensual.pdf',
        title: 'Balance Mensual Alpha',
        subtitle: 'Diciembre 2026',
        sections: [
          {
            heading: 'Detalle',
            paragraphs: ['Los ingresos crecieron un 35% este mes respecto al anterior.'],
            table: {
              headers: ['Partida', 'Importe'],
              rows: [
                ['Ingresos Totales', '4.300,50 €'],
                ['Gastos Totales', '650,25 €']
              ]
            }
          }
        ]
      },
      tmpDir
    );
    assert.equal(pdfRes.success, true, pdfRes.error);
    const readPdf = await ActionToolBridge.executeTool(
      'office_read_document',
      { path: 'balance_mensual.pdf' },
      tmpDir
    );
    assert.equal(readPdf.success, true, readPdf.error);
    assert.equal(readPdf.data.format, 'pdf');
    assert.ok(readPdf.data.totalPages >= 1);
    assert.match(readPdf.data.text, /Balance Mensual Alpha/);
    assert.match(readPdf.data.text, /4\.300,50/);

    // 7. Bloqueos de seguridad: ruta crítica sistema, escape '../', creación autónoma nueva vs confirmación al sobrescribir
    const exec = new OfficeExecutor();
    await assert.rejects(
      exec.execute({
        actionId: 'a1',
        executorId: 'office',
        name: 'test',
        description: 'test',
        workspaceId: tmpDir,
        status: ActionState.Pending,
        parameters: { operation: 'read_document', path: 'C:\\Windows\\System32\\drivers\\etc\\hosts' },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        metadata: {}
      }),
      /Acceso denegado/i
    );

    ActionToolBridge.resetSessionApprovals();
    ActionToolBridge.setApprovalHandler(async () => 'deny');
    // Crear archivo nuevo dentro de carpeta autorizada no debe requerir confirmación
    const newAllowedExcel = await ActionToolBridge.executeTool(
      'office_create_excel',
      {
        outputPath: 'nuevo_sin_confirmar.xlsx',
        sheets: [{ name: 'Test', rows: [['1']] }]
      },
      tmpDir
    );
    assert.equal(newAllowedExcel.success, true, newAllowedExcel.error);

    // Sobrescribir un archivo existente SÍ debe exigir confirmación (y respetar 'deny')
    const deniedOverwrite = await ActionToolBridge.executeTool(
      'office_create_excel',
      {
        outputPath: 'cuentas_diciembre.xlsx',
        sheets: [{ name: 'Test', rows: [['999']] }]
      },
      tmpDir
    );
    assert.equal(deniedOverwrite.success, false);
    assert.equal(deniedOverwrite.deniedByUser, true);
    ActionToolBridge.setApprovalHandler(null);

    // 8. Parseo español de importes, fórmulas con {ROW} + ';' español y cabecera corporativa + logo PNG en Excel/Word/PDF
    assert.deepEqual(parseNumericCellString('45,50 €'), {
      value: 45.5,
      detectedNumFmt: '#,##0.00 "€"'
    });
    assert.deepEqual(parseNumericCellString('1.250,75'), {
      value: 1250.75
    });
    assert.deepEqual(parseNumericCellString('21%'), {
      value: 0.21,
      detectedNumFmt: '0.0%'
    });
    assert.equal(parseNumericCellString('00123'), null);
    assert.equal(parseNumericCellString('600 123 456'), null);

    const brandedExcelPath = path.join(tmpDir, 'ventas_neumaticos_brand.xlsx');
    const brandedExcelRes = await ActionToolBridge.executeTool(
      'office_create_excel',
      {
        outputPath: brandedExcelPath,
        companyInfo: {
          name: 'Neumáticos Alpha S.L.',
          cif: 'B-99123456',
          address: 'Av. del Motor 42, Madrid',
          phone: '+34 910 000 111',
          email: 'ventas@neumaticosalpha.es',
          includeLogo: true
        },
        sheets: [
          {
            name: 'Ventas',
            title: 'Control de Ventas Mensual',
            headers: ['Producto', 'Unidades', 'Precio Unitario', 'Total'],
            rows: [
              ['Michelin Pilot Sport', '4', '145,50 €', '=SI(B{ROW}>0; B{ROW}*C{ROW}; 0)'],
              ['Bridgestone Turanza', '2', '110,00 €', '=B{ROW}*C{ROW}']
            ],
            currencyColumns: [3, 4],
            summaryRowLabel: 'TOTAL VENTAS'
          }
        ]
      },
      tmpDir
    );
    assert.equal(brandedExcelRes.success, true, brandedExcelRes.error);
    assert.equal(brandedExcelRes.data.sheets[0].logoEmbedded, true);
    assert.equal(brandedExcelRes.data.sheets[0].companyHeaderAdded, true);
    const dataRow1 = brandedExcelRes.data.sheets[0].dataStartRow as number;
    assert.ok(dataRow1 >= 5);

    const verifyBranded = new ExcelJS.Workbook();
    await verifyBranded.xlsx.readFile(brandedExcelPath);
    const wsBranded = verifyBranded.getWorksheet('Ventas');
    assert.ok(wsBranded);
    assert.equal(wsBranded.getImages().length, 1);
    assert.equal(wsBranded.getCell(`C${dataRow1}`).value, 145.5);
    assert.deepEqual(wsBranded.getCell(`D${dataRow1}`).value, {
      formula: `IF(B${dataRow1}>0, B${dataRow1}*C${dataRow1}, 0)`
    });

    const brandedPdfRes = await ActionToolBridge.executeTool(
      'office_create_pdf',
      {
        outputPath: 'presupuesto_logo.pdf',
        title: 'Presupuesto Oficial',
        subtitle: 'Neumáticos',
        companyInfo: {
          name: 'Neumáticos Alpha S.L.',
          cif: 'B-99123456',
          phone: '+34 910 000 111',
          includeLogo: true
        },
        sections: [{ heading: 'Resumen', paragraphs: ['Todo listo con logotipo.'] }]
      },
      tmpDir
    );
    assert.equal(brandedPdfRes.success, true, brandedPdfRes.error);

    // 9. Formato de fila por objeto { cells: [...] } (evita corrupción Gemini 2D array) y bloqueo de filas corruptas "],[" / ","
    const objRowsPath = path.join(tmpDir, 'facturas_obj.xlsx');
    const objRowsRes = await ActionToolBridge.executeTool(
      'office_create_excel',
      {
        outputPath: objRowsPath,
        sheets: [
          {
            name: 'Facturas',
            headers: ['Factura', 'Producto', 'Cantidad', 'Precio', 'Total'],
            rows: [
              { cells: ['FAC-001', 'Neumático A', '2', '90,50 €', '=C{ROW}*D{ROW}'] },
              { cells: ['FAC-002', 'Equilibrado', '4', '15,00 €', '=C{ROW}*D{ROW}'] }
            ]
          }
        ]
      },
      tmpDir
    );
    assert.equal(objRowsRes.success, true, objRowsRes.error);
    const verifyObjWb = new ExcelJS.Workbook();
    await verifyObjWb.xlsx.readFile(objRowsPath);
    const wsObj = verifyObjWb.getWorksheet('Facturas');
    assert.ok(wsObj);
    assert.equal(wsObj.getCell('D2').value, 90.5);
    assert.deepEqual(wsObj.getCell('E2').value, { formula: 'C2*D2' });

    const corruptedRes = await ActionToolBridge.executeTool(
      'office_create_excel',
      {
        outputPath: path.join(tmpDir, 'corrupto.xlsx'),
        sheets: [
          {
            name: 'Roto',
            rows: [
              { cells: ['FAC-001', 'Cliente', '],[', 'Neumático'] },
              { cells: [',', ',', ','] }
            ]
          }
        ]
      },
      tmpDir
    );
    assert.equal(corruptedRes.success, false);
    assert.match(corruptedRes.error || '', /inválido|comas|cells/i);

    console.log('ALL OFFICE SUITE (EXCEL, WORD, PDF & TEMPLATES) TESTS PASSED');
  } finally {
    ActionToolBridge.setApprovalHandler(null);
    ActionToolBridge.resetSessionApprovals();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runOfficeTests().catch((err) => {
  console.error('OFFICE SUITE TEST FAILED:', err);
  process.exit(1);
});
