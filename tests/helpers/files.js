'use strict';
const zlib = require('node:zlib');

// ── ZIP archives, the container of Word and Excel files ───────────────────────

const zip = (files) => {
    const parts = [], directory = [];
    let offset = 0;
    for (const [name, content] of files) {
        const data = Buffer.from(content), packed = zlib.deflateRawSync(data), fileName = Buffer.from(name);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(8, 8);
        local.writeUInt32LE(zlib.crc32(data), 14);
        local.writeUInt32LE(packed.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(fileName.length, 26);
        parts.push(local, fileName, packed);

        const entry = Buffer.alloc(46);
        entry.writeUInt32LE(0x02014b50, 0);
        entry.writeUInt16LE(8, 10);
        entry.writeUInt32LE(zlib.crc32(data), 16);
        entry.writeUInt32LE(packed.length, 20);
        entry.writeUInt32LE(data.length, 24);
        entry.writeUInt16LE(fileName.length, 28);
        entry.writeUInt32LE(offset, 42);
        directory.push(entry, fileName);
        offset += local.length + fileName.length + packed.length;
    }
    const central = Buffer.concat(directory), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(central.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, central, end]);
};

const office = (mainPart, type, extra = []) => zip([
    ['[Content_Types].xml', `<Types><Override PartName="/${mainPart}" ContentType="application/vnd.${type}+xml"/></Types>`],
    [mainPart, '<document/>'],
    ...extra
]);

const WORD  = 'openxmlformats-officedocument.wordprocessingml.document.main';
const EXCEL = 'openxmlformats-officedocument.spreadsheetml.sheet.main';

const pdf  = (text = 'Hello') => Buffer.from(`%PDF-1.7\n${text}\n%%EOF\n`);
const docx = (extra) => office('word/document.xml', WORD, extra);
const xlsx = (extra) => office('xl/workbook.xml', EXCEL, extra);
const docm = () => office('word/document.xml', 'ms-word.document.macroEnabled.main');

// Form sent by the browser when a document is added or changed
const form = (fields, file, name) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.append(key, value);
    if (file) data.append('file', new Blob([file]), name);
    return data;
};

module.exports = { docm, docx, form, pdf, xlsx, zip };
