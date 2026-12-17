import { describe, expect, it } from 'vitest';
import { describeFileTypes, fileTypesSchema, fileTypeOfUrl, readFileTypes, saveWorkFile, sniffWorkFile } from '../src/modules/companyApp/fileTypes.js';
import { isAssetRef, isWorkFileRef, removeAsset } from '../src/modules/tenants/assets.js';

/** Just enough of a ZIP for the checks: the signature and the entry names. */
const zipWith = (...names: string[]) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(Array(26).fill(0)), Buffer.from(names.join('\0'), 'latin1')]);
const XLSX = zipWith('[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml');
const DOCX = zipWith('[Content_Types].xml', 'word/document.xml');
const PPTX = zipWith('[Content_Types].xml', 'ppt/presentation.xml');
const XLSM = zipWith('[Content_Types].xml', 'xl/workbook.xml', 'xl/vbaProject.bin');
const PLAIN_ZIP = zipWith('src/index.js', 'README.md');
const CSV = Buffer.from('item,units,margin\nTea,120,0.32\nCoffee,95,0.41\n');
const PDF = Buffer.from('%PDF-1.7\n%demo\n');
const OLD_XLS = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64)]);

describe('which files a hand-in takes', () => {
  it('tells each kind apart by its bytes', () => {
    expect(sniffWorkFile(XLSX)?.sniffed.ext).toBe('xlsx');
    expect(sniffWorkFile(DOCX)?.sniffed.ext).toBe('docx');
    expect(sniffWorkFile(PPTX)?.sniffed.ext).toBe('pptx');
    expect(sniffWorkFile(PLAIN_ZIP)?.sniffed.ext).toBe('zip');
    expect(sniffWorkFile(CSV)).toMatchObject({ type: 'excel', sniffed: { ext: 'csv' } });
    expect(sniffWorkFile(PDF)?.type).toBe('pdf');
    expect(sniffWorkFile(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull();
  });

  it('defaults to PDF and pictures, and keeps a fixed order', () => {
    expect(fileTypesSchema.parse(undefined)).toEqual(['pdf', 'image']);
    expect(fileTypesSchema.parse([])).toEqual(['pdf', 'image']);
    expect(fileTypesSchema.parse(['zip', 'excel', 'pdf'])).toEqual(['pdf', 'excel', 'zip']);
    expect(() => fileTypesSchema.parse(['exe'])).toThrow();
    expect(readFileTypes('nonsense')).toEqual(['pdf', 'image']);
    expect(describeFileTypes(['pdf', 'excel'])).toBe('a PDF or an Excel sheet (.xlsx or .csv)');
  });

  it('keeps what the task allows, served only as a download, and refuses the rest', async () => {
    const url = await saveWorkFile(XLSX, ['excel']);
    expect(isWorkFileRef(url)).toBe(true);
    // Never usable as a logo, a cover or a post picture.
    expect(isAssetRef(url)).toBe(false);
    expect(fileTypeOfUrl(url)).toBe('excel');
    await removeAsset(url);

    await expect(saveWorkFile(DOCX, ['excel'])).rejects.toThrow(/takes an Excel sheet/);
    await expect(saveWorkFile(XLSM, ['excel'])).rejects.toThrow(/macros/);
    await expect(saveWorkFile(OLD_XLS, ['excel'])).rejects.toThrow(/old Office format/);
    await expect(saveWorkFile(PLAIN_ZIP, ['pdf', 'image'])).rejects.toThrow(/takes a PDF/);
  });
});

describe('a work file is downloaded, under the name it was sent with', () => {
  it('sets an attachment with a cleaned name and our extension', async () => {
    const { createApp } = await import('../src/app.js');
    const server = createApp().listen(0);
    try {
      const { port } = server.address() as { port: number };
      const url = await saveWorkFile(XLSX, ['excel']);
      const res = await fetch(`http://127.0.0.1:${port}${url}?name=${encodeURIComponent('Sales "plan" <v2>.xls')}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('spreadsheetml');
      expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="Sales plan v2\.xlsx"/);
      await removeAsset(url);
    } finally {
      server.close();
    }
  });
});
