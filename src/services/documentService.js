'use strict';
const crypto        = require('crypto');
const CryptoService = require('./cryptoService');
const FileStorage   = require('./fileStorage');

/**
 * Protection of a document.
 *
 *   Title, file name, SHA-256 of the file : encrypted in the database (metadata_enc)
 *   File                                  : encrypted on disk, under a random name
 *   RSA signature, by the last editor     : covers every field of the record, see recordOf()
 *   HMAC                                  : covers the record and its signature
 *
 * Changing the owner, the classification or the people it is shared with directly in the database, or moving data
 * from one document to another, is therefore always detected.
 */

const metadataContext = (doc) => `document:${doc.id}:metadata`;
const fileContext     = (doc) => `document:${doc.id}:file:${doc.storage_name}`;

// Every protected field, in a fixed order. The people named are only there when there are some:
// the documents sealed before this kind of sharing stay valid.
const recordOf = (doc, metadata) => JSON.stringify([
    doc.id, doc.user_id, doc.classification, doc.shared_with,
    doc.file_type, doc.file_size, doc.storage_name, doc.signed_by,
    metadata.title, metadata.fileName, metadata.sha256,
    ...(doc.recipients.length > 0 ? [doc.recipients] : [])
]);

const hmacInput = (record, signature) => `${record}.${signature}`;

// verify() checks every record, but decrypts only the files of the latest documents
const MAX_FILES_CHECKED = 50;
// Files already checked by verify(), so that the dashboard does not decrypt them again and again
const checkedFiles = new Map();

class DocumentService {

    // ── Seal ──────────────────────────────────────────────────────────────────

    // Encrypts a new version of the file and returns the fields that describe it
    static async storeFile(id, file) {
        const version = { id, storage_name: crypto.randomUUID() };
        await FileStorage.write(version.storage_name, CryptoService.encryptBuffer(file, fileContext(version)));
        return { storage_name: version.storage_name, file_size: file.length, sha256: CryptoService.sha256(file) };
    }

    // Returns the row to save: metadata encrypted, record signed by `signer`, HMAC computed
    static seal(doc, metadata, signer) {
        const row       = { ...doc, signed_by: signer.id };
        const record    = recordOf(row, metadata);
        const signature = CryptoService.signDocument(record, CryptoService.decrypt(signer.private_key_enc));
        return {
            ...row,
            metadata_enc: CryptoService.encrypt(JSON.stringify(metadata), metadataContext(row)),
            signature,
            hmac        : CryptoService.generateHMAC(hmacInput(record, signature))
        };
    }

    // ── Open ──────────────────────────────────────────────────────────────────

    // Returns { title, fileName, sha256 }, or null if the record was changed outside HyperVault.
    // Nothing in the row can be trusted (not even its owner) before this check.
    static openMetadata(row) {
        try {
            const metadata = JSON.parse(CryptoService.decrypt(row.metadata_enc, metadataContext(row)));
            const input    = hmacInput(recordOf(row, metadata), row.signature);
            return CryptoService.verifyHMAC(input, row.hmac) ? metadata : null;
        } catch {
            return null;
        }
    }

    // Returns the decrypted file, or null if it is missing, modified or not the right one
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

    // ── Verify (dashboard) ────────────────────────────────────────────────────

    // Counts what is wrong in a list of documents, latest first. A file already checked is decrypted
    // again only when it changed on disk; opening a document always checks it in full.
    static async verify(rows) {
        const failures = { documents: 0, aes: 0, hmac: 0, rsa: 0 };
        for (const [index, row] of rows.entries()) {
            const metadata = DocumentService.openMetadata(row);
            if (!metadata) {
                failures.documents++;
                failures.hmac++;
                continue;
            }
            const fileOk      = index >= MAX_FILES_CHECKED || await DocumentService.#isFileIntact(row, metadata);
            const signatureOk = DocumentService.isSignatureValid(row, metadata);
            if (!fileOk) failures.aes++;
            if (!signatureOk) failures.rsa++;
            if (!fileOk || !signatureOk) failures.documents++;
        }
        return failures;
    }

    static async #isFileIntact(row, metadata) {
        const stamp = await FileStorage.stamp(row.storage_name).catch(() => null);
        if (!stamp) return false;
        if (checkedFiles.get(row.storage_name) === stamp) return true;

        const intact = await DocumentService.openFile(row, metadata) !== null;
        if (intact) checkedFiles.set(row.storage_name, stamp);
        return intact;
    }

    // ── Remove ────────────────────────────────────────────────────────────────

    static async removeFile(storageName) {
        checkedFiles.delete(storageName);
        await FileStorage.remove(storageName);
    }
}

module.exports = DocumentService;
