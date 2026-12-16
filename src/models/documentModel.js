'use strict';
const pool        = require('../config/db');
const { USER_QUOTA_MB } = require('../config/security');
const Refusal     = require('../services/refusal');
const transaction = require('./transaction');

const SELECT = `
    SELECT d.*, owner.username, signer.username AS signer_username, signer.public_key AS signer_public_key,
        (SELECT GROUP_CONCAT(r.user_id ORDER BY r.user_id) FROM document_recipients r WHERE r.document_id = d.id) AS recipients
    FROM documents d
    LEFT JOIN users owner  ON owner.id  = d.user_id
    LEFT JOIN users signer ON signer.id = d.signed_by`;

const toDocument = (row) => ({ ...row, recipients: row.recipients ? row.recipients.split(',').map(Number) : [] });

const SEALED_FIELDS = [
    'metadata_enc', 'file_type', 'file_size', 'storage_name',
    'classification', 'shared_with', 'signature', 'signed_by', 'hmac'
];

const saveRecipients = async (connection, { id, recipients }) => {
    await connection.execute('DELETE FROM document_recipients WHERE document_id = ?', [id]);
    if (recipients.length > 0) {
        await connection.query('INSERT INTO document_recipients (document_id, user_id) VALUES ?', [recipients.map(userId => [id, userId])]);
    }
};

const checkQuota = async (connection, { id, user_id, file_size }) => {
    await connection.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [user_id]);
    const used = await DocumentModel.spaceUsedBy(user_id, id, connection);
    if (used + file_size > USER_QUOTA_MB * 1024 * 1024) {
        throw new Refusal(413, `The storage space of the owner is full (${USER_QUOTA_MB} MB). Delete documents that are no longer needed.`);
    }
};

class DocumentModel {
    static async findCandidates(user) {
        const [rows] = user.role === 'super_admin'
            ? await pool.execute(
                `${SELECT} WHERE d.user_id = ? OR d.classification != 'PRIVATE' ORDER BY d.created_at DESC`,
                [user.id]
            )
            : await pool.execute(
                `${SELECT}
                 WHERE d.user_id = ?
                    OR d.classification = 'PUBLIC'
                    OR (d.classification = 'SHARED WITH' AND d.shared_with IN ('all', ?))
                 ORDER BY d.created_at DESC`,
                [user.id, user.role]
            );
        return rows.map(toDocument);
    }

    static async findById(id) {
        const [rows] = await pool.execute(`${SELECT} WHERE d.id = ?`, [id]);
        return rows[0] ? toDocument(rows[0]) : null;
    }

    static async findAll(connection = pool) {
        const [rows] = await connection.execute(`${SELECT} ORDER BY d.updated_at DESC`);
        return rows.map(toDocument);
    }

    static async spaceUsedBy(userId, except = '', connection = pool) {
        const [[{ used }]] = await connection.execute('SELECT COALESCE(SUM(file_size), 0) AS used FROM documents WHERE user_id = ? AND id != ?', [userId, except]);
        return Number(used);
    }

    static async create(doc) {
        const fields = ['id', 'user_id', ...SEALED_FIELDS];
        await transaction(async (connection) => {
            await checkQuota(connection, doc);
            await connection.execute(
                `INSERT INTO documents (${fields.join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`,
                fields.map(field => doc[field])
            );
            await saveRecipients(connection, doc);
        });
    }

    static async update(doc, previousHmac, { newFile }) {
        return transaction(async (connection) => {
            if (newFile) await checkQuota(connection, doc);
            const [result] = await connection.execute(
                `UPDATE documents SET ${SEALED_FIELDS.map(field => `${field} = ?`).join(', ')} WHERE id = ? AND hmac = ?`,
                [...SEALED_FIELDS.map(field => doc[field]), doc.id, previousHmac]
            );
            if (result.affectedRows !== 1) return false;
            await saveRecipients(connection, doc);
            return true;
        });
    }

    static async delete(id) {
        await pool.execute('DELETE FROM documents WHERE id = ?', [id]);
    }
}

module.exports = DocumentModel;
