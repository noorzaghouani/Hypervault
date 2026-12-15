'use strict';
const path = require('path');
const zlib = require('zlib');

// Accepted files. The type is decided by what the file contains, never by what the browser says.
const FILE_TYPES = {
    pdf : { label: 'PDF',   mime: 'application/pdf' },
    docx: { label: 'Word',  mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
    xlsx: { label: 'Excel', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
};

// Word and Excel files are ZIP archives whose [Content_Types].xml names their main part
const MAIN_PART = {
    docx: 'wordprocessingml.document.main+xml',
    xlsx: 'spreadsheetml.sheet.main+xml'
};
const MACROS = /macroEnabled|vbaProject|macrosheet/i;

class FileRejected extends Error {}

// ── ZIP reading (only what is needed to inspect an Office file) ───────────────

const END_RECORD = 0x06054b50, CENTRAL_ENTRY = 0x02014b50, LOCAL_ENTRY = 0x04034b50;

// Reads the entries from the central directory, the same list Word and Excel rely on
const readZipEntries = (zip) => {
    let end = zip.length - 22;
    const lowest = Math.max(0, end - 0xffff);   // a ZIP comment may follow the end record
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
            start : zip.readUInt32LE(offset + 42)
        });
        offset = nameEnd + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
    }
    return entries;
};

const readZipText = (zip, { method, size, start }) => {
    if (zip.readUInt32LE(start) !== LOCAL_ENTRY) throw new Error('Broken ZIP entry.');
    const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
    const data = zip.subarray(from, from + size);
    if (method === 0) return data.toString('utf8');
    return zlib.inflateRawSync(data, { maxOutputLength: 1024 * 1024 }).toString('utf8');   // limit: ZIP bombs
};

// ── Checks ────────────────────────────────────────────────────────────────────

const checkOffice = (file, type) => {
    const { label } = FILE_TYPES[type];
    let names, contentTypes;
    try {
        const entries = readZipEntries(file);
        names        = [...entries.keys()];
        contentTypes = readZipText(file, entries.get('[Content_Types].xml'));
    } catch {
        throw new FileRejected(`This is not a valid ${label} file. Password-protected files are not supported.`);
    }
    if (MACROS.test(contentTypes) || names.some(name => MACROS.test(name))) {
        throw new FileRejected('Files containing macros are not allowed.');
    }
    if (!contentTypes.includes(MAIN_PART[type])) {
        throw new FileRejected(`The content of this file does not match its .${type} extension.`);
    }
};

class FileInspector {

    // Returns the type of an accepted file, or throws FileRejected with a message for the user
    static inspect(file, fileName) {
        const type = path.extname(fileName).slice(1).toLowerCase();
        if (!Object.hasOwn(FILE_TYPES, type)) {
            throw new FileRejected('Only PDF, Word (.docx) and Excel (.xlsx) files are accepted.');
        }
        if (type === 'pdf') {
            if (file.toString('latin1', 0, 5) !== '%PDF-') throw new FileRejected('This is not a valid PDF file.');
        } else {
            checkOffice(file, type);
        }
        return type;
    }

    // Keeps the name only: no folder, no control, reserved or text-direction characters,
    // 150 characters at most
    static cleanName(fileName) {
        const name = fileName.split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f<>:"|?*‪-‮⁦-⁩]/g, '').trim();
        const ext  = path.extname(name);
        return name.slice(0, name.length - ext.length).slice(0, 150 - ext.length).trim() + ext;
    }
}

module.exports = { FileInspector, FileRejected, FILE_TYPES };
