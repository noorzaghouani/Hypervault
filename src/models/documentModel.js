'use strict';
const pool = require('../config/db');

// LEFT JOIN: a document whose owner or signer was altered must still show up in the checks
const SELECT = `
    SELECT d.*, owner.username, signer.username AS signer_username, signer.public_key AS signer_public_key
    FROM documents d
    LEFT JOIN users owner  ON owner.id  = d.user_id
    LEFT JOIN users signer ON signer.id = d.signed_by`;

const SEALED_FIELDS = [
    'metadata_enc', 'file_type', 'file_size', 'storage_name',
    'classification', 'shared_with', 'signature', 'signed_by', 'hmac'
];

class DocumentModel {

    // ── Find ──────────────────────────────────────────────────────────────────

    static async findAccessibleByUser(user) {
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
        return rows;
    }

    static async findById(id) {
        const [rows] = await pool.execute(`${SELECT} WHERE d.id = ?`, [id]);
        return rows[0] || null;
    }

    static async findAll() {
        const [rows] = await pool.execute(`${SELECT} ORDER BY d.updated_at DESC`);
        return rows;
    }

    // ── Create ────────────────────────────────────────────────────────────────

    static async create(doc) {
        const fields = ['id', 'user_id', ...SEALED_FIELDS];
        await pool.execute(
            `INSERT INTO documents (${fields.join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`,
            fields.map(field => doc[field])
        );
    }

    // ── Update ────────────────────────────────────────────────────────────────

    // Saves only if nobody changed the document since it was read (same HMAC).
    // Returns false otherwise.
    static async update(doc, previousHmac) {
        const [result] = await pool.execute(
            `UPDATE documents SET ${SEALED_FIELDS.map(field => `${field} = ?`).join(', ')} WHERE id = ? AND hmac = ?`,
            [...SEALED_FIELDS.map(field => doc[field]), doc.id, previousHmac]
        );
        return result.affectedRows === 1;
    }

    // ── Delete ────────────────────────────────────────────────────────────────

    static async delete(id) {
        await pool.execute('DELETE FROM documents WHERE id = ?', [id]);
    }
}

module.exports = DocumentModel;
