'use strict';
const crypto         = require('crypto');
const AccountService = require('./accountService');
const CryptoService  = require('./cryptoService');
const FileStorage    = require('./fileStorage');

const metadataContext = (doc) => `document:${doc.id}:metadata`;
const fileContext     = (doc) => `document:${doc.id}:file:${doc.storage_name}`;

const recordOf = (doc, metadata) => JSON.stringify([
    doc.id, doc.user_id, doc.classification, doc.shared_with,
    doc.file_type, doc.file_size, doc.storage_name, doc.signed_by,
    metadata.title, metadata.fileName, metadata.sha256,
    ...(doc.recipients.length > 0 ? [doc.recipients] : [])
]);

const hmacInput = (record, signature) => `${record}.${signature}`;

const MAX_FILES_CHECKED = 50;
const checkedFiles = new Map();

class DocumentService {

    static recordOf = recordOf;

    static async storeFile(id, file) {
        const version = { id, storage_name: crypto.randomUUID() };
        await FileStorage.write(version.storage_name, CryptoService.encryptBuffer(file, fileContext(version)));
        return { storage_name: version.storage_name, file_size: file.length, sha256: CryptoService.sha256(file) };
    }

    static seal(doc, metadata, signer) {
        const row       = { ...doc, signed_by: signer.id };
        const record    = recordOf(row, metadata);
        const signature = CryptoService.signDocument(record, AccountService.privateKeyOf(signer));
        return {
            ...row,
            metadata_enc: CryptoService.encrypt(JSON.stringify(metadata), metadataContext(row)),
            signature,
            hmac        : CryptoService.generateHMAC(hmacInput(record, signature))
        };
    }

    static openMetadata(row) {
        try {
            const metadata = JSON.parse(CryptoService.decrypt(row.metadata_enc, metadataContext(row)));
            const input    = hmacInput(recordOf(row, metadata), row.signature);
            return CryptoService.verifyHMAC(input, row.hmac) ? metadata : null;
        } catch {
            return null;
        }
    }

    static async openFile(row, metadata) {
        try {
            const file = CryptoService.decryptBuffer(await FileStorage.read(row.storage_name), fileContext(row));
            return CryptoService.sha256(file) === metadata.sha256 ? file : null;
        } catch {
            return null;
        }
    }

    static isSignatureValid(row, metadata) {
        return CryptoService.verifySignature(recordOf(row, metadata), row.signature, row.signer_public_key);
    }

    static async verify(rows) {
        const failures = { documents: 0, aes: 0, hmac: 0, signature: 0 }, mayRead = DocumentService.readLimit();
        for (const row of rows) {
            const metadata = DocumentService.openMetadata(row);
            if (!metadata) {
                failures.documents++;
                failures.hmac++;
                continue;
            }
            const fileOk      = await DocumentService.isFileIntact(row, metadata, mayRead);
            const signatureOk = DocumentService.isSignatureValid(row, metadata);
            if (!fileOk) failures.aes++;
            if (!signatureOk) failures.signature++;
            if (!fileOk || !signatureOk) failures.documents++;
        }
        return failures;
    }

    static readLimit() {
        let left = MAX_FILES_CHECKED;
        return () => left-- > 0;
    }

    static async isFileIntact(row, metadata, mayRead = () => true) {
        const stamp = await FileStorage.stamp(row.storage_name).catch(() => null);
        if (!stamp) return false;
        if (checkedFiles.get(row.storage_name) === stamp || !mayRead()) return true;

        const intact = await DocumentService.openFile(row, metadata) !== null;
        if (intact) checkedFiles.set(row.storage_name, stamp);
        return intact;
    }

    static async removeFile(storageName) {
        checkedFiles.delete(storageName);
        await FileStorage.remove(storageName);
    }
}

module.exports = DocumentService;
