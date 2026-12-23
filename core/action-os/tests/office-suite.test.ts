import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import { ActionToolBridge } from '../bridge/action-tool-bridge';
import { ActionState } from '../contracts/types';
import { OfficeExecutor, parseNumericCellString } from '../executors/office-executor';
import { OfficeHtmlPdfRenderer, sanitizeHtmlForPdfRender } from '../executors/pdf-html-renderer';
import { turnTaintRegistry } from '../../security-os';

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

    // 10. Inspección visual de PDF existente + extracción de logo real y coordenadas (clonado fiel)
    const inspectRes = await ActionToolBridge.executeTool(
      'office_inspect_pdf_design',
      { path: path.join(tmpDir, 'presupuesto_logo.pdf'), page: 1, saveAssets: true },
      tmpDir,
      'req_pdf_inspect_1'
    );
    assert.equal(inspectRes.success, true, inspectRes.error);
    assert.equal(inspectRes.attachment?.mimeType, 'image/png');
    assert.ok(String(inspectRes.attachment?.data || '').length > 100);
    assert.equal(inspectRes.data.pageSizePt?.formatGuess, 'A4');
    assert.ok(Array.isArray(inspectRes.data.extractedAssets) && inspectRes.data.extractedAssets.length >= 1);
    const extractedAsset = inspectRes.data.extractedAssets[0];
    assert.equal(fs.existsSync(extractedAsset.canonicalPath), true);
    assert.ok(Array.isArray(inspectRes.data.positionedLines) && inspectRes.data.positionedLines.length >= 1);
    assert.equal(turnTaintRegistry.isTainted('req_pdf_inspect_1'), true);
    turnTaintRegistry.clear('req_pdf_inspect_1');

    // 11. Clonado HTML->PDF con sanitización anti-XSS/SSRF, logo incrustado y guardado de plantilla reutilizable
    let lastRenderedHtml = '';
    OfficeHtmlPdfRenderer.setPdfRenderer(async (sanitizedHtml) => {
      lastRenderedHtml = sanitizedHtml;
      return Buffer.from('%PDF-1.4\n% Alpha Mock PrintToPDF\n%%EOF\n', 'utf8');
    });

    const dirtyCloneHtml = `
      <div class="header" onload="evilFn()">
        <script>alert("xss")</script>
        <img src="${extractedAsset.relativePath}" alt="Logo" />
        <img src="https://attacker.example/pixel.png" />
        <img src="file:///C:/Windows/win.ini" />
        <h1>{{cliente}}</h1>
        <table><tbody>{{#items}}<tr><td>{{desc}}</td><td>{{total}}</td></tr>{{/items}}</tbody></table>
      </div>
    `;
    const clonePdfRes = await ActionToolBridge.executeTool(
      'office_create_pdf',
      {
        outputPath: 'clon_presupuesto.pdf',
        html: dirtyCloneHtml,
        assetPaths: [extractedAsset.relativePath],
        saveTemplateName: 'presupuesto_taller',
        templateDescription: 'Plantilla presupuesto clonada',
        templateVariables: [{ key: 'cliente', value: 'Taller Alpha' }],
        lineItems: [{ fields: [{ key: 'desc', value: 'Montaje' }, { key: 'total', value: '95,00 €' }] }]
      },
      tmpDir
    );
    assert.equal(clonePdfRes.success, true, clonePdfRes.error);
    assert.equal(clonePdfRes.data.mode, 'html-clone');
    assert.equal(clonePdfRes.data.savedTemplateName, 'presupuesto_taller');
    assert.equal(fs.existsSync(path.join(tmpDir, 'clon_presupuesto.pdf')), true);
    assert.equal(lastRenderedHtml.includes('<script'), false);
    assert.equal(lastRenderedHtml.includes('onload='), false);
    assert.equal(lastRenderedHtml.includes('https://attacker.example'), false);
    assert.equal(lastRenderedHtml.includes('file:///C:/Windows'), false);
    assert.ok(lastRenderedHtml.includes('data:image/png;base64,'));
    assert.ok(lastRenderedHtml.includes('Taller Alpha'));
    assert.ok(lastRenderedHtml.includes('95,00 €'));

    // 12. Listado y reutilización de plantilla guardada escapando HTML en variables
    const listTplRes = await ActionToolBridge.executeTool('office_list_pdf_templates', {}, tmpDir);
    assert.equal(listTplRes.success, true, listTplRes.error);
    assert.equal(listTplRes.data.templates.some((t: any) => t.name === 'presupuesto_taller'), true);

    const reuseTplRes = await ActionToolBridge.executeTool(
      'office_create_pdf',
      {
        outputPath: 'clon_presupuesto_2.pdf',
        templateName: 'presupuesto_taller',
        templateVariables: [{ key: 'cliente', value: '<script>Norte S.L.</script>' }],
        lineItems: [
          { fields: [{ key: 'desc', value: 'Alineación' }, { key: 'total', value: '45,00 €' }] },
          { fields: [{ key: 'desc', value: 'Equilibrado' }, { key: 'total', value: '30,00 €' }] }
        ]
      },
      tmpDir
    );
    assert.equal(reuseTplRes.success, true, reuseTplRes.error);
    assert.equal(reuseTplRes.data.mode, 'html-template');
    assert.equal(reuseTplRes.data.usedTemplate, true);
    assert.equal(lastRenderedHtml.includes('<script>Norte S.L.'), false);
    assert.ok(lastRenderedHtml.includes('&lt;script&gt;Norte S.L.&lt;/script&gt;'));
    assert.ok(lastRenderedHtml.includes('Alineación'));
    assert.ok(lastRenderedHtml.includes('Equilibrado'));

    // 13. Inspección vectorial al 99.9%: formas, líneas, fuentes, colores de texto, columnas y logo vectorial transparente + Fondo Maestro
    const vectorPdfPath = path.join(tmpDir, 'presupuesto_vectorial.pdf');
    await new Promise<void>((resolve, reject) => {
      const vdoc = new PDFDocument({ size: 'A4', margin: 40 });
      const chunks: Buffer[] = [];
      vdoc.on('data', (c) => chunks.push(c));
      vdoc.on('error', reject);
      vdoc.on('end', () => {
        fs.writeFileSync(vectorPdfPath, Buffer.concat(chunks));
        resolve();
      });
      vdoc.rect(0, 0, 595.28, 92).fill('#1E293B');
      vdoc.fillColor('#38BDF8').circle(64, 46, 22).fill();
      vdoc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(17).text('TALLER VECTOR ALPHA S.L.', 102, 34);
      vdoc.fillColor('#0F172A').font('Helvetica').fontSize(10.5).text('Cliente: Motor Sur', 40, 118);
      vdoc.text('PRESUPUESTO Nº 2026-099', 340, 118, { width: 215, align: 'right' });
      vdoc.strokeColor('#CBD5E1').lineWidth(1).moveTo(40, 145).lineTo(555, 145).stroke();
      vdoc.font('Helvetica-Bold').fontSize(10).text('Concepto', 42, 165).text('Cant.', 330, 165).text('Total', 490, 165);
      vdoc.font('Helvetica').text('Neumático Pilot Sport', 42, 188).text('4', 330, 188).text('580,00 €', 485, 188);
      vdoc.text('Alineación láser', 42, 208).text('1', 330, 208).text('45,00 €', 485, 208);
      vdoc.addPage();
      vdoc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(12).text('Condiciones Generales Página 2', 40, 60);
      vdoc.end();
    });

    const vecInspect = await ActionToolBridge.executeTool(
      'office_inspect_pdf_design',
      { path: vectorPdfPath, pages: [1, 2], saveAssets: true },
      tmpDir,
      'req_vec_inspect_1'
    );
    assert.equal(vecInspect.success, true, vecInspect.error);
    assert.equal(vecInspect.data.totalPages, 2);
    assert.deepEqual(vecInspect.data.pagesAnalyzed, [1, 2]);
    assert.equal(Array.isArray(vecInspect.data.pages), true);
    assert.equal(vecInspect.data.pages.length, 2);
    assert.ok(vecInspect.data.detectedShapes.some((s: any) => s.fillHex === '#1E293B'));
    assert.ok(vecInspect.data.detectedShapes.some((s: any) => s.fillHex === '#38BDF8'));
    assert.ok(vecInspect.data.detectedLines.some((l: any) => l.strokeHex === '#CBD5E1'));
    assert.ok(vecInspect.data.detectedFonts.some((f: any) => f.isBold === true));
    assert.ok(vecInspect.data.detectedTableLayouts.length >= 1);
    const clientRow = vecInspect.data.positionedRows.find((r: any) => r.combinedText.includes('Motor Sur'));
    assert.ok(clientRow && clientRow.runs.length >= 2, 'Debe mantener separadas columna izquierda y derecha');
    assert.equal(clientRow.runs[clientRow.runs.length - 1].alignGuess, 'right');
    const vecLogo = vecInspect.data.extractedAssets.find((a: any) => a.kind === 'vector-logo-crop');
    assert.ok(vecLogo, 'Debe extraer logo vectorial limpio con transparencia');
    assert.equal(vecLogo.hasTransparency, true);
    assert.ok(vecLogo.placementPt && vecLogo.placementPt.widthPt > 15);
    assert.ok(vecInspect.data.cleanBackgroundAsset?.relativePath, 'Debe generar capa Fondo Maestro sin texto');
    assert.equal(fs.existsSync(vecInspect.data.cleanBackgroundAsset.canonicalPath), true);
    turnTaintRegistry.clear('req_vec_inspect_1');

    // 14. Sanitización HTML Custom size + inline SVG seguro + bloqueo <foreignObject>/URL externa
    const sanitizedSvgHtml = await sanitizeHtmlForPdfRender(
      '<svg width="40" height="40"><circle cx="20" cy="20" r="16" fill="#38BDF8"/><foreignObject><div>evil</div></foreignObject><image href="https://evil.test/x.png"/></svg>',
      { workspaceRoot: tmpDir, pageSize: 'Custom', pageWidthPt: 420, pageHeightPt: 595 }
    );
    assert.ok(sanitizedSvgHtml.includes('@page { size: 420pt 595pt; margin: 0; }'));
    assert.ok(sanitizedSvgHtml.includes('<circle cx="20" cy="20" r="16" fill="#38BDF8"/>'));
    assert.equal(sanitizedSvgHtml.includes('<foreignObject'), false);
    assert.equal(sanitizedSvgHtml.includes('https://evil.test'), false);

    // 15. office_preview_pdf_draft: comparación visual Lado-a-Lado y detección de desbordamiento de página
    let mockRenderMode: 'match' | 'overflow' = 'match';
    OfficeHtmlPdfRenderer.setPdfRenderer(async () => {
      return await new Promise<Buffer>((resolve, reject) => {
        const d = new PDFDocument({ size: 'A4', margin: 40 });
        const bufs: Buffer[] = [];
        d.on('data', (c) => bufs.push(c));
        d.on('error', reject);
        d.on('end', () => resolve(Buffer.concat(bufs)));
        d.rect(0, 0, 595.28, 92).fill('#1E293B');
        d.fillColor('#38BDF8').circle(64, 46, 22).fill();
        d.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(17).text('TALLER VECTOR ALPHA S.L.', 102, 34);
        d.addPage();
        d.fillColor('#0F172A').fontSize(12).text('Condiciones Generales Página 2', 40, 60);
        if (mockRenderMode === 'overflow') {
          d.addPage().text('Página 3 no deseada');
        }
        d.end();
      });
    });

    const previewOkRes = await ActionToolBridge.executeTool(
      'office_preview_pdf_draft',
      {
        sourcePdfPath: vectorPdfPath,
        html: '<div><h1>Preview Test</h1></div>',
        page: 1,
        pageSize: 'Custom',
        pageWidthPt: 595.28,
        pageHeightPt: 841.89
      },
      tmpDir,
      'req_prev_1'
    );
    assert.equal(previewOkRes.success, true, previewOkRes.error);
    assert.equal(previewOkRes.data.pageCountMatch, true);
    assert.ok(previewOkRes.data.visualSimilarityPct >= 80);
    assert.ok(previewOkRes.data.bandSimilaritiesPct?.cabecera >= 80);
    assert.equal(previewOkRes.attachment?.mimeType, 'image/png');
    const prevMeta = await sharp(Buffer.from(previewOkRes.attachment!.data, 'base64')).metadata();
    assert.ok((prevMeta.width || 0) >= 1200, 'La comparativa Lado-a-Lado debe incluir 3 paneles');

    mockRenderMode = 'overflow';
    const previewOverflowRes = await ActionToolBridge.executeTool(
      'office_preview_pdf_draft',
      {
        sourcePdfPath: vectorPdfPath,
        html: '<div><h1>Overflow Test</h1></div>',
        page: 1
      },
      tmpDir,
      'req_prev_2'
    );
    assert.equal(previewOverflowRes.success, true, previewOverflowRes.error);
    assert.equal(previewOverflowRes.data.pageCountMatch, false);
    assert.equal(previewOverflowRes.data.generatedPageCount, 3);
    assert.ok(
      previewOverflowRes.data.warnings.some((w: string) => /PAGINACIÓN/i.test(w)),
      'Debe avisar cuando el borrador cambia el número de páginas'
    );
    turnTaintRegistry.clear('req_prev_1');
    turnTaintRegistry.clear('req_prev_2');

    // 16. Caso factura real con logo mixto en cabecera clara, texto vertical -90deg, código de barras y rechazo de clon incompleto
    const invoicePdfPath = path.join(tmpDir, 'factura_marca_real.pdf');
    await new Promise<void>((resolve, reject) => {
      const idoc = new PDFDocument({ size: 'A4', margin: 36 });
      const bufs: Buffer[] = [];
      idoc.on('data', (c) => bufs.push(c));
      idoc.on('error', reject);
      idoc.on('end', () => {
        fs.writeFileSync(invoicePdfPath, Buffer.concat(bufs));
        resolve();
      });
      // Logo mixto en cabecera superior izquierda sobre fondo blanco (emblema azul/rojo + texto marca)
      idoc.fillColor('#1D4ED8').font('Helvetica-Bold').fontSize(18).text('JiménezMaña', 36, 30);
      idoc.strokeColor('#DC2626').lineWidth(1.5).moveTo(156, 28).lineTo(156, 62).stroke();
      idoc.rect(164, 30, 34, 24).fill('#1E3A8A');
      idoc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(13).text('ad', 173, 35);
      // Bloque derecho cliente/facturación
      idoc.fillColor('#111827').font('Helvetica').fontSize(9).text('Datos Facturación :', 330, 28);
      idoc.text('JUNTA DE ANDALUCIA', 330, 44);
      idoc.text('11300   LINEA DE LA CONCEPCION, LA', 330, 148);
      // Código de barras estilo *52616456*
      idoc.fillColor('#000000').font('Helvetica').fontSize(11).text('*52616456*', 455, 195);
      // Simular texto blanco interno ERP oculto debajo de TEXAZ04260 (NO debe aparecer negro en el clon)
      idoc.fillColor('#FFFFFF').font('Helvetica').fontSize(8).text('52.616.456', 36, 275);
      // Etiquetas fijas y pie LOPD
      idoc.fillColor('#111827').font('Helvetica-Bold').fontSize(9).text('Referencia', 36, 250).text('Descripción', 150, 250).text('Total', 515, 250);
      idoc.font('Helvetica').fontSize(9).text('TEXAZ04260', 36, 275).text('UNIPROBE BLUETOOTH X PC2 PINZAS AMPERIM', 150, 275).text('1,00', 390, 275).text('1.930,00', 510, 275);
      idoc.font('Helvetica').fontSize(9).text('Importe Neto', 40, 560).text('TOTAL DOCUMENTO', 460, 560);
      idoc.fontSize(8).text('Condiciones: Suelo Hormigón Si / No · Firma Cliente', 36, 700);
      // Texto legal lateral rotado 90 grados
      idoc.save();
      idoc.translate(16, 480);
      idoc.rotate(-90);
      idoc.font('Helvetica').fontSize(6.5).text('Registro Mercantil de Sevilla Tomo 2206 CIF B41679713', 0, 0);
      idoc.restore();
      idoc.end();
    });

    const invInspect = await ActionToolBridge.executeTool(
      'office_inspect_pdf_design',
      { path: invoicePdfPath, saveAssets: true },
      tmpDir,
      'req_inv_1'
    );
    assert.equal(invInspect.success, true, invInspect.error);
    const brandLogo = invInspect.data.extractedAssets.find((a: any) => a.kind === 'brand-header-logo');
    assert.ok(brandLogo, 'Debe extraer el logotipo completo de cabecera mixto texto+gráfico');
    assert.equal(brandLogo.hasTransparency, true);
    const barcodeAsset = invInspect.data.extractedAssets.find((a: any) => a.kind === 'barcode-crop');
    assert.ok(barcodeAsset, 'Debe extraer el código de barras *52616456* como activo propio');
    assert.ok(typeof invInspect.data.htmlBlueprint === 'string' && invInspect.data.htmlBlueprint.includes(brandLogo.relativePath));
    assert.ok(invInspect.data.htmlBlueprint.includes('Registro Mercantil de Sevilla'));
    assert.ok(invInspect.data.htmlBlueprint.includes('rotate(-90deg)'));
    assert.ok(invInspect.data.htmlBlueprint.includes('TOTAL DOCUMENTO'));
    assert.equal(invInspect.data.htmlBlueprint.includes('52.616.456'), false, 'No debe incluir texto blanco oculto ERP sobre la referencia');
    assert.ok(invInspect.data.htmlBlueprint.includes('TEXAZ04260'));
    assert.ok(invInspect.data.htmlBlueprint.includes('max-width:'), 'Debe acotar columnas adyacentes para evitar solapes');
    assert.ok(invInspect.data.htmlBlueprint.includes('text-align:right;'), 'Columnas derechas deben anclarse por derecha');

    // Simular un clon incompleto (como solo números de tabla sin cabecera ni pie) y comprobar que NO devuelve 91% falso
    OfficeHtmlPdfRenderer.setPdfRenderer(async () => {
      return await new Promise<Buffer>((resolve, reject) => {
        const incomplete = new PDFDocument({ size: 'A4', margin: 36 });
        const bufs: Buffer[] = [];
        incomplete.on('data', (c) => bufs.push(c));
        incomplete.on('error', reject);
        incomplete.on('end', () => resolve(Buffer.concat(bufs)));
        incomplete.fillColor('#111827').font('Helvetica').fontSize(9).text('3.524,13 €', 500, 580);
        incomplete.end();
      });
    });

    const incompleteDiff = await ActionToolBridge.executeTool(
      'office_preview_pdf_draft',
      { sourcePdfPath: invoicePdfPath, html: '<div>Solo totales</div>', page: 1 },
      tmpDir,
      'req_inv_diff_1'
    );
    assert.equal(incompleteDiff.success, true, incompleteDiff.error);
    assert.equal(incompleteDiff.data.readyToFinalize, false);
    assert.ok(incompleteDiff.data.inkRecallPct < 45, `inkRecallPct no debe inflarse por blanco (obtuvo ${incompleteDiff.data.inkRecallPct}%)`);
    assert.ok(incompleteDiff.data.visualSimilarityPct < 65, 'Similitud real de tinta debe detectar el borrador casi vacío');
    assert.ok((incompleteDiff.data.missingTextLabelsCount || 0) >= 4, 'Debe listar textos fijos faltantes');
    assert.ok(
      incompleteDiff.data.warnings.some((w: string) => /TEXTOS FALTANTES|ELEMENTOS FALTANTES/i.test(w)),
      'Debe emitir alerta crítica cuando faltan cabeceras, logo o pie'
    );
    turnTaintRegistry.clear('req_inv_1');
    turnTaintRegistry.clear('req_inv_diff_1');

    // 17. Salvaguarda anti-pérdida: si >45% de textos llegan marcados #FFFFFF por un estado raro del PDF, NO se deben descartar
    const whiteFailsafePdfPath = path.join(tmpDir, 'white_state_failsafe.pdf');
    await new Promise<void>((resolve, reject) => {
      const wdoc = new PDFDocument({ size: 'A4', margin: 36 });
      const bufs: Buffer[] = [];
      wdoc.on('data', (c) => bufs.push(c));
      wdoc.on('error', reject);
      wdoc.on('end', () => {
        fs.writeFileSync(whiteFailsafePdfPath, Buffer.concat(bufs));
        resolve();
      });
      wdoc.fillColor('#FFFFFF').font('Helvetica').fontSize(9);
      wdoc.text('Datos Facturación', 330, 30);
      wdoc.text('JUNTA DE ANDALUCIA', 330, 48);
      wdoc.text('Referencia', 36, 120);
      wdoc.text('Descripción', 150, 120);
      wdoc.text('Importe Neto', 40, 300);
      wdoc.text('TOTAL DOCUMENTO', 460, 300);
      wdoc.text('Condiciones Generales', 36, 400);
      wdoc.end();
    });
    const failsafeRes = await ActionToolBridge.executeTool(
      'office_inspect_pdf_design',
      { path: whiteFailsafePdfPath, saveAssets: false },
      tmpDir,
      'req_white_failsafe'
    );
    assert.equal(failsafeRes.success, true, failsafeRes.error);
    assert.ok(failsafeRes.data.positionedRows.length >= 4, 'La salvaguarda debe impedir vaciar una página entera');
    assert.ok(failsafeRes.data.htmlBlueprint.includes('TOTAL DOCUMENTO'));
    assert.ok(failsafeRes.data.htmlBlueprint.includes('#111827'));
    turnTaintRegistry.clear('req_white_failsafe');

    console.log('ALL OFFICE SUITE (EXCEL, WORD, PDF & TEMPLATES) TESTS PASSED');
  } finally {
    OfficeHtmlPdfRenderer.setPdfRenderer(null);
    ActionToolBridge.setApprovalHandler(null);
    ActionToolBridge.resetSessionApprovals();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runOfficeTests().catch((err) => {
  console.error('OFFICE SUITE TEST FAILED:', err);
  process.exit(1);
});
