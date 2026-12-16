'use strict';
const path = require('path');
const zlib = require('zlib');
const { MAX_ARCHIVE_ENTRIES, MAX_UNPACKED_MB } = require('../config/security');

const FILE_TYPES = {
    pdf : { label: 'PDF',   mime: 'application/pdf' },
    docx: { label: 'Word',  mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
    xlsx: { label: 'Excel', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
};

const MAIN_PART = {
    docx: 'wordprocessingml.document.main+xml',
    xlsx: 'spreadsheetml.sheet.main+xml'
};
const MACROS  = /macroEnabled|vbaProject|macrosheet/i;
const OBJECTS = /oleObject|activeX/i;

const REMOTE  = /^(?!file:[\\/]*[a-z]:[\\/])([a-z][a-z0-9+.-]+:|[\\/]{2})/i;
const COMMAND = /<([^\s<>"'=/]+:)?(ddeLink|oleLink)\b/i;

const pdfName = (name) => '/' + [...name].map(letter => {
    const code = letter.charCodeAt(0).toString(16);
    return `(?:${letter}|#${code.replace(/[a-f]/, digit => `[${digit}${digit.toUpperCase()}]`)})`;
}).join('') + '\\b';

const PDF_ACTIONS    = new RegExp(`(?:${pdfName('JavaScript')}|${pdfName('Launch')})(?<!\\(https?://[^\\s<>()]{0,200})`);
const OBJECT_STREAMS = new RegExp(pdfName('ObjStm'), 'g');

const MAX_XML_MB = 20, MAX_LINK_LENGTH = 10000, MAX_PDF_OBJECTS_MB = 50;

const MB = 1024 * 1024;

class FileRejected extends Error {}
const TOO_LARGE = 'This file is too large once unpacked.';

const END_RECORD = 0x06054b50, CENTRAL_ENTRY = 0x02014b50, LOCAL_ENTRY = 0x04034b50;

const readZipEntries = (zip) => {
    let end = zip.length - 22;
    const lowest = Math.max(0, end - 0xffff);
    while (end >= lowest && zip.readUInt32LE(end) !== END_RECORD) end--;
    if (end < lowest) throw new Error('No ZIP directory.');

    const entries = new Map();
    let offset = zip.readUInt32LE(end + 16);
    for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
        if (zip.readUInt32LE(offset) !== CENTRAL_ENTRY) throw new Error('Broken ZIP directory.');
        const nameEnd = offset + 46 + zip.readUInt16LE(offset + 28);
        const name    = zip.toString('utf8', offset + 46, nameEnd);
        if (entries.has(name)) throw new Error('Duplicate ZIP entry.');
        entries.set(name, {
            method: zip.readUInt16LE(offset + 10),
            size  : zip.readUInt32LE(offset + 20),
            unpackedSize: zip.readUInt32LE(offset + 24),
            start : zip.readUInt32LE(offset + 42)
        });
        offset = nameEnd + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
    }
    if (offset !== end) throw new Error('The ZIP directory hides something.');
    return entries;
};

const readZipEntry = (zip, { method, size, start }, maxLength) => {
    if (zip.readUInt32LE(start) !== LOCAL_ENTRY || zip.readUInt16LE(start + 8) !== method) throw new Error('Broken ZIP entry.');
    const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
    const data = zip.subarray(from, from + size);
    return method === 0 ? data : zlib.inflateRawSync(data, { maxOutputLength: Math.max(1, maxLength) });
};

const readXml = (data) => {
    const text = data.toString('utf8');
    if (text.includes('\0') || /^[^>]*\bencoding\s*=\s*["'](?!utf-8["'])/i.test(text) || /<!(DOCTYPE|ENTITY)/i.test(text)) throw new Error('Unusual XML.');
    return text;
};

const decoded = (text) => text.replace(/&#(?:x([0-9a-f]+)|(\d+));/gi, (_, hex, decimal) => String.fromCodePoint(hex ? parseInt(hex, 16) : Number(decimal)));

function* readRelations(xml) {
    for (const [tag] of xml.matchAll(/<[^<]*\bTarget\b[^<]*/g)) {
        if (tag.length > MAX_LINK_LENGTH) throw new Error('Unusual XML.');
        const attributes = tag.matchAll(/(?<![\w:.-])([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g);
        yield Object.fromEntries([...attributes].map(([, name, double, single]) => [name, decoded(double ?? single)]));
    }
}

const refuseObjects = () => { throw new FileRejected('Files containing embedded objects or commands are not allowed.'); };

const checkProgram = (text) => {
    if (MACROS.test(text)) throw new FileRejected('Files containing macros are not allowed.');
    if (OBJECTS.test(text)) refuseObjects();
};

const checkRelation = ({ Type = '', Target = '' }) => {
    checkProgram(Type);
    if (!Type.endsWith('/hyperlink') && REMOTE.test(Target.trim())) {
        throw new FileRejected('Files that load content from another computer (template, image, workbook) are not allowed.');
    }
};

const checkOffice = (file, type) => {
    const { label } = FILE_TYPES[type];
    try {
        const entries  = readZipEntries(file), names = [...entries.keys()];
        const unpacked = [...entries.values()].reduce((total, entry) => total + entry.unpackedSize, 0);
        if (entries.size > MAX_ARCHIVE_ENTRIES || unpacked > MAX_UNPACKED_MB * MB) throw new FileRejected(TOO_LARGE);

        let left = MAX_XML_MB * MB;
        const read = (name) => {
            const data = readZipEntry(file, entries.get(name), left);
            left -= data.length;
            return readXml(data);
        };
        const contentTypes = read('[Content_Types].xml');
        if (contentTypes.includes('&#')) throw new Error('Unusual XML.');
        [contentTypes, ...names].forEach(checkProgram);
        for (const name of names) {
            if (/\.rels$/i.test(name)) for (const relation of readRelations(read(name))) checkRelation(relation);
            if (/externalLinks\/[^/]+\.xml$/i.test(name) && COMMAND.test(read(name))) refuseObjects();
        }
        if (!contentTypes.includes(MAIN_PART[type])) {
            throw new FileRejected(`The content of this file does not match its .${type} extension.`);
        }
    } catch (err) {
        if (err instanceof FileRejected) throw err;
        throw new FileRejected(err.code === 'ERR_BUFFER_TOO_LARGE' ? TOO_LARGE
            : `This is not a valid ${label} file. Password-protected files are not supported.`);
    }
};

function* readObjectStreams(file, text) {
    let left = MAX_PDF_OBJECTS_MB * MB, start = 0, end = 0;
    for (const { index } of text.matchAll(OBJECT_STREAMS)) {
        if (index < start) continue;
        start = text.indexOf('stream', index);
        if (start < 0) return;
        if (end <= start) end = text.indexOf('endstream', start);
        if (end < 0) end = text.length;

        const data = file.subarray(start + (text[start + 6] === '\r' ? 10 : 9), end);
        let objects;
        try {
            objects = zlib.inflateRawSync(data, { maxOutputLength: Math.max(1, left), finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('latin1');
        } catch (err) {
            if (err.code === 'ERR_BUFFER_TOO_LARGE') throw new FileRejected(TOO_LARGE);
            continue;
        }
        left -= objects.length;
        yield objects;
    }
}

const checkPdf = (file) => {
    const text = file.toString('latin1');
    if (!text.startsWith('%PDF-')) throw new FileRejected('This is not a valid PDF file.');

    const check = (content) => {
        if (PDF_ACTIONS.test(content)) throw new FileRejected('PDF files containing scripts or commands are not allowed.');
    };
    check(text);
    for (const objects of readObjectStreams(file, text)) check(objects);
};

class FileInspector {
    static inspect(file, fileName) {
        const type = path.extname(fileName).slice(1).toLowerCase();
        if (!Object.hasOwn(FILE_TYPES, type)) {
            throw new FileRejected('Only PDF, Word (.docx) and Excel (.xlsx) files are accepted.');
        }
        if (type === 'pdf') checkPdf(file);
        else checkOffice(file, type);
        return type;
    }

    static cleanName(fileName) {
        const name = fileName.split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f<>:"|?*‪-‮⁦-⁩]/g, '').trim();
        const ext  = path.extname(name);
        return name.slice(0, name.length - ext.length).slice(0, 150 - ext.length).trim() + ext;
    }
}

module.exports = { FileInspector, FileRejected, FILE_TYPES };
