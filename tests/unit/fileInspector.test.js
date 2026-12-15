'use strict';
const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { FileInspector, FileRejected } = require('../../src/services/fileInspector');
const { docm, docx, pdf, xlsx, zip } = require('../helpers/files');

const refused = (file, name, message) => assert.throws(
    () => FileInspector.inspect(file, name),
    (err) => err instanceof FileRejected && message.test(err.message),
    name
);

test('accepts PDF, Word and Excel files', () => {
    assert.equal(FileInspector.inspect(pdf(),  'report.pdf'), 'pdf');
    assert.equal(FileInspector.inspect(pdf(),  'REPORT.PDF'), 'pdf');
    assert.equal(FileInspector.inspect(docx(), 'letter.docx'), 'docx');
    assert.equal(FileInspector.inspect(xlsx(), 'budget.xlsx'), 'xlsx');
});

test('refuses every other extension', () => {
    for (const name of ['virus.exe', 'report.pdf.exe', 'macro.docm', 'old.doc', 'page.html', 'pdf', '.pdf', 'constructor']) {
        refused(pdf(), name, /Only PDF, Word/);
    }
});

test('refuses a file whose content does not match its extension', () => {
    refused(Buffer.from('MZ program'), 'report.pdf', /not a valid PDF/);
    refused(Buffer.from('<html>'), 'report.pdf', /not a valid PDF/);
    refused(Buffer.alloc(0), 'empty.pdf', /not a valid PDF/);
    refused(pdf(), 'letter.docx', /not a valid Word/);
    refused(docx(), 'budget.xlsx', /does not match its \.xlsx extension/);
    refused(xlsx(), 'letter.docx', /does not match its \.docx extension/);
});

test('refuses macros, even when the file was renamed', () => {
    refused(docm(), 'renamed.docx', /macros/);
    refused(docx([['word/vbaProject.bin', 'x']]), 'letter.docx', /macros/);
    refused(docx([['word/VBAPROJECT.BIN', 'x']]), 'letter.docx', /macros/);
    refused(xlsx([['xl/macrosheets/sheet1.xml', 'x']]), 'budget.xlsx', /macros/);
});

test('refuses broken or hostile archives without crashing', () => {
    refused(zip([['hello.txt', 'hi']]), 'letter.docx', /not a valid Word/);
    refused(docx().subarray(0, 100), 'cut.docx', /not a valid Word/);
    refused(zip([['[Content_Types].xml', Buffer.alloc(20 * 1024 * 1024)]]), 'bomb.docx', /not a valid Word/);
    refused(zip([['[Content_Types].xml', 'a'], ['[Content_Types].xml', 'b']]), 'twice.docx', /not a valid Word/);
    refused(Buffer.from('d0cf11e0a1b11ae1', 'hex'), 'protected.docx', /Password-protected/);
});

test('keeps only the name of the file', () => {
    assert.equal(FileInspector.cleanName('C:\\secret\\..\\report.pdf'), 'report.pdf');
    assert.equal(FileInspector.cleanName('../../etc/report.pdf'), 'report.pdf');
    assert.equal(FileInspector.cleanName("L'été à Noël (1).pdf"), "L'été à Noël (1).pdf");
    assert.equal(FileInspector.cleanName('in\r\nvoice\u202e.pdf'), 'invoice.pdf');
    assert.equal(FileInspector.cleanName(`${'a'.repeat(300)}.pdf`).length, 150);
});
