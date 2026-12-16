'use strict';
const DocumentModel   = require('../../src/models/documentModel');
const AccountService  = require('../../src/services/accountService');
const AuditService    = require('../../src/services/auditService');
const DocumentService = require('../../src/services/documentService');

const rewriteVault = async (db, { users, keysOf, open, also = async () => {} }) => {
    const newFiles = [], oldFiles = [];
    let blocked = 0;

    await db.beginTransaction();
    try {
        const documents = await DocumentModel.findAll(db);
        const keys      = new Map();
        for (const user of users) keys.set(user.id, await keysOf(user));

        for (const doc of documents) {
            const opened = keys.has(doc.signed_by) ? await open(doc) : null;
            if (!opened) {
                blocked++;
                continue;
            }
            const stored = await DocumentService.storeFile(doc.id, opened.file);
            newFiles.push(stored.storage_name);

            const sealed = DocumentService.seal(
                { ...doc, storage_name: stored.storage_name, file_size: stored.file_size },
                opened.metadata,
                { id: doc.signed_by, private_key_enc: AccountService.encryptKey(doc.signed_by, keys.get(doc.signed_by).privateKey) }
            );
            await db.execute(
                'UPDATE documents SET storage_name = ?, file_size = ?, metadata_enc = ?, signature = ?, hmac = ?, updated_at = updated_at WHERE id = ?',
                [sealed.storage_name, sealed.file_size, sealed.metadata_enc, sealed.signature, sealed.hmac, doc.id]
            );
            oldFiles.push(doc.storage_name);
        }
        for (const [id, { publicKey, privateKey }] of keys) await AccountService.setKeys(db, id, publicKey, privateKey);
        await also(db);
        for (const id of keys.keys()) await AccountService.seal(db, id);
        await db.commit();
    } catch (err) {
        await db.rollback();
        for (const name of newFiles) await DocumentService.removeFile(name).catch(() => {});
        throw err;
    }
    for (const name of oldFiles) await DocumentService.removeFile(name).catch(() => {});
    return { written: oldFiles.length, blocked };
};

const rechainTrail = async (db, change = (row) => row) => {
    let previous = '';
    const [rows] = await db.query('SELECT * FROM audit_logs ORDER BY id');
    for (const row of rows.map(change)) {
        const hmac = AuditService.sealOf(previous, row);
        await db.execute('UPDATE audit_logs SET logged_at = ?, details = ?, hmac = ? WHERE id = ?', [row.logged_at, row.details, hmac, row.id]);
        previous = hmac;
    }
    return rows.length;
};

module.exports = { rechainTrail, rewriteVault };
