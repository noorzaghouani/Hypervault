'use strict';
const crypto            = require('crypto');
const DocumentModel     = require('../models/documentModel');
const UserModel         = require('../models/userModel');
const CryptoService     = require('../services/cryptoService');
const DocumentService   = require('../services/documentService');
const ValidationService = require('../services/validationService');
const AuditService      = require('../services/auditService');
const { FileInspector, FileRejected, FILE_TYPES } = require('../services/fileInspector');
const { invalidateCryptoAuditCache } = require('./dashboardController');

const UUID            = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const CLASSIFICATIONS = ['PRIVATE', 'SHARED WITH', 'PUBLIC'];
const SHARE_TARGETS   = ['all', 'super_admin', 'hr_manager', 'employee'];
const MAX_RECIPIENTS  = 50;   // beyond that, share with the role

// ── Access rules ──────────────────────────────────────────────────────────────
// PRIVATE: the owner alone. SHARED WITH people by name: the owner and them, as long as they keep the role
// it was shared with. A super_admin has no right on either, unless named. SHARED WITH a whole role: that
// role and the super_admins. PUBLIC: everyone.

const isOwner      = (user, doc) => doc.user_id === user.id;
const isSuperAdmin = (user) => user.role === 'super_admin';
const hasRole      = (user, target) => ['all', user.role].includes(target);

const isShared = (user, doc) => doc.recipients.length > 0
    ? doc.recipients.includes(user.id) && hasRole(user, doc.shared_with)
    : isSuperAdmin(user) || hasRole(user, doc.shared_with);

const canRead = (user, doc) =>
    isOwner(user, doc) ||
    doc.classification === 'PUBLIC' ||
    (doc.classification === 'SHARED WITH' && isShared(user, doc));

const canEdit = (user, doc) => isOwner(user, doc) || (isSuperAdmin(user) && canRead(user, doc));

const canDelete = (user, doc) => user.role !== 'hr_manager' && canEdit(user, doc);

// A tampered document can no longer be opened by anyone: a super_admin may clear it away
const canClear = (user, doc) => canDelete(user, doc) || isSuperAdmin(user);

// ── Helpers ───────────────────────────────────────────────────────────────────

const audit = (req, action, details, success = true) => AuditService.log({
    action, userId: req.user.id, details, ip: req.ip, userAgent: req.headers['user-agent'], success
});

const findDocument = async (req) => UUID.test(req.params.id) ? DocumentModel.findById(req.params.id) : null;

const refuse = async (req, res, reason) => {
    await audit(req, 'UNAUTHORIZED_ACCESS', { targetDocId: req.params.id, reason }, false);
    res.status(403).json({ error: 'Access denied. You do not have permission to do this.' });
};

// The record or the file no longer matches what HyperVault saved: nothing is shown to anyone
const block = async (req, res, doc, part) => {
    await audit(req, 'INTEGRITY_VIOLATION', { docId: doc.id, part }, false);
    res.status(409).json({
        error    : 'This document was modified outside HyperVault and has been blocked.',
        tampered : true,
        canDelete: canClear(req.user, doc)
    });
};

// Loads a document the user may read, with its decrypted file (null if missing or modified).
// Otherwise answers the request itself and returns null.
const openDocument = async (req, res, lastAttempt = false) => {
    const doc = await findDocument(req);
    if (!doc) {
        res.status(404).json({ error: 'Document not found.' });
        return null;
    }
    const metadata = DocumentService.openMetadata(doc);
    if (!metadata) {
        await block(req, res, doc, 'record');
        return null;
    }
    if (!canRead(req.user, doc)) {
        await refuse(req, res, 'Restricted document');
        return null;
    }
    const file = await DocumentService.openFile(doc, metadata);
    // The file may have just been replaced by a new version: read the record once more
    if (!file && !lastAttempt) return openDocument(req, res, true);
    return { doc, metadata, file };
};

// File names may contain accents, quotes or brackets (RFC 5987)
const encodeFileName = (name) =>
    encodeURIComponent(name).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());

// Changes with every save. An edit form sends back the version it started from.
const versionOf = (doc) => CryptoService.sha256(doc.hmac).slice(0, 16);

// Reads title, classification and sharing from the form. Missing values are taken from `current`.
const readForm = async (body, ownerId, current = {}) => {
    const title          = ValidationService.sanitize(body.title ?? current.title ?? '');
    const classification = body.classification ?? current.classification;

    if (!ValidationService.isValidDocumentTitle(title)) return { error: 'Title must be between 3 and 200 characters.' };
    if (!CLASSIFICATIONS.includes(classification)) return { error: 'Invalid classification.' };
    if (classification === 'PRIVATE') return { title, classification, sharedWith: 'author', recipients: [] };
    if (classification === 'PUBLIC')  return { title, classification, sharedWith: 'all', recipients: [] };

    const sharedWith = body.shared_with ?? current.shared_with;
    if (!SHARE_TARGETS.includes(sharedWith)) return { error: 'Choose who the document is shared with.' };

    // Nothing about the people in the form: they stay the same, as long as the role does too
    const unchanged  = body.recipients === undefined && current.classification === 'SHARED WITH' && sharedWith === current.shared_with;
    const recipients = unchanged ? current.recipients : await readRecipients(body.recipients ?? '', sharedWith, ownerId);
    return recipients.error ? recipients : { title, classification, sharedWith, recipients };
};

// "everyone" who has the role, or the people named: "2,5". No default: opening to a whole role must be a choice.
const readRecipients = async (choice, sharedWith, ownerId) => {
    if (choice === 'everyone') return [];

    const ids = [...new Set(String(choice).split(',').filter(Boolean).map(Number))].sort((a, b) => a - b);
    if (ids.length === 0) return { error: 'Choose at least one person, or everyone with this role.' };
    if (ids.length > MAX_RECIPIENTS) return { error: `Choose ${MAX_RECIPIENTS} people at most, or everyone with this role.` };

    const people = (await UserModel.findPeople()).filter(person => hasRole(person, sharedWith) && person.id !== ownerId);
    return ids.every(id => people.some(person => person.id === id))
        ? ids
        : { error: 'One of these people can no longer receive this document. Reload the page and choose again.' };
};

// For those who manage the document: the people named who can really open it. Someone who was disabled
// or who changed role since then is left out.
const recipientsOf = (doc, people) => people
    .filter(person => doc.recipients.includes(person.id) && hasRole(person, doc.shared_with))
    .map(({ id, username }) => ({ id, username }));

// The same names, for the audit trail
const namesOf = async (doc) => doc.recipients.length === 0 ? undefined
    : recipientsOf(doc, await UserModel.findPeople()).map(({ username }) => username);

// Checks the uploaded file. Returns { type, name }, or answers the request and returns null.
const inspectUpload = async (req, res) => {
    const name = FileInspector.cleanName(req.file.originalname);
    try {
        return { type: FileInspector.inspect(req.file.buffer, name), name };
    } catch (err) {
        if (!(err instanceof FileRejected)) throw err;
        await audit(req, 'UPLOAD_REJECTED', { reason: err.message }, false);
        res.status(415).json({ error: err.message });
        return null;
    }
};

const conflict = (res) => res.status(409).json({
    error: 'Someone else has changed this document in the meantime. Reload the page and try again.'
});

// Only those who manage the document learn who else can read it
const summaryOf = (user, doc, metadata, people) => ({
    id            : doc.id,
    title         : metadata.title,
    fileName      : metadata.fileName,
    fileType      : doc.file_type,
    fileSize      : doc.file_size,
    classification: doc.classification,
    shared_with   : doc.shared_with,
    named         : doc.recipients.length > 0,   // shared with people by name, not with a whole role
    recipients    : canEdit(user, doc) ? recipientsOf(doc, people) : undefined,
    user_id       : doc.user_id,
    username      : doc.username,
    created_at    : doc.created_at,
    updated_at    : doc.updated_at
});

// ── GET /api/documents ────────────────────────────────────────────────────────
const listDocuments = async (req, res) => {
    try {
        const documents = [], people = await UserModel.findPeople();
        for (const doc of await DocumentModel.findCandidates(req.user)) {
            const metadata = DocumentService.openMetadata(doc);
            if (metadata) {
                if (canRead(req.user, doc)) documents.push(summaryOf(req.user, doc, metadata, people));
            } else if (isOwner(req.user, doc) || isSuperAdmin(req.user)) {
                // Tampered: only its owner and the super_admins know, and nothing of it is revealed
                documents.push({ id: doc.id, tampered: true, created_at: doc.created_at });
            }
        }
        res.json({ documents });
    } catch (err) {
        console.error('listDocuments error:', err.message);
        res.status(500).json({ error: 'Failed to retrieve documents.' });
    }
};

// ── GET /api/documents/people ─────────────────────────────────────────────────
// Who a document can be shared with
const listPeople = async (req, res) => {
    try {
        res.json({ people: await UserModel.findPeople() });
    } catch (err) {
        console.error('listPeople error:', err.message);
        res.status(500).json({ error: 'Failed to retrieve the names.' });
    }
};

// ── POST /api/documents (multipart form: file, title, classification, shared_with, recipients) ──
const createDocument = async (req, res) => {
    let stored;
    try {
        const form = await readForm(req.body, req.user.id);
        if (form.error) return res.status(400).json({ error: form.error });
        if (!req.file)  return res.status(400).json({ error: 'Choose a PDF, Word or Excel file.' });

        const upload = await inspectUpload(req, res);
        if (!upload) return;

        const id = crypto.randomUUID();
        stored   = await DocumentService.storeFile(id, req.file.buffer);

        const doc = DocumentService.seal({
            id,
            user_id       : req.user.id,
            file_type     : upload.type,
            file_size     : stored.file_size,
            storage_name  : stored.storage_name,
            classification: form.classification,
            shared_with   : form.sharedWith,
            recipients    : form.recipients
        }, { title: form.title, fileName: upload.name, sha256: stored.sha256 }, await UserModel.findById(req.user.id));

        await DocumentModel.create(doc);
        stored = null;   // now referenced by the database
        invalidateCryptoAuditCache();
        await audit(req, 'DOCUMENT_CREATED', { docId: id, fileType: doc.file_type, fileSize: doc.file_size, classification: doc.classification, sharedWith: doc.shared_with, recipients: await namesOf(doc) });

        res.status(201).json({ success: true, docId: id, message: 'Document encrypted and signed.' });
    } catch (err) {
        if (stored) await DocumentService.removeFile(stored.storage_name).catch(() => {});
        console.error('createDocument error:', err.message);
        res.status(500).json({ error: 'The document could not be saved.' });
    }
};

// ── GET /api/documents/:id ────────────────────────────────────────────────────
// Details and integrity checks. The content itself is served by sendFile.
const viewDocument = async (req, res) => {
    try {
        const opened = await openDocument(req, res);
        if (!opened) return;

        const { doc, metadata, file } = opened;
        const signatureValid = DocumentService.isSignatureValid(doc, metadata);
        if (!file || !signatureValid) {
            await audit(req, 'INTEGRITY_VIOLATION', { docId: doc.id, part: file ? 'signature' : 'file' }, false);
        }

        res.json({
            document: {
                ...summaryOf(req.user, doc, metadata, await UserModel.findPeople()),
                sha256        : metadata.sha256,
                version       : versionOf(doc),
                signedBy      : doc.signer_username,
                aesValid      : file !== null,
                hmacValid     : true,   // otherwise the document is blocked above
                signatureValid,
                canEdit       : canEdit(req.user, doc),
                canDelete     : canDelete(req.user, doc)
            }
        });
    } catch (err) {
        console.error('viewDocument error:', err.message);
        res.status(500).json({ error: 'Failed to access document.' });
    }
};

// ── GET /api/documents/:id/file ───────────────────────────────────────────────
// Decrypted file. A PDF opens in the browser unless ?download=1; Word and Excel are always downloaded.
const sendFile = async (req, res) => {
    try {
        const opened = await openDocument(req, res);
        if (!opened) return;

        const { doc, metadata, file } = opened;
        if (!file) return await block(req, res, doc, 'file');

        const inline = doc.file_type === 'pdf' && req.query.download !== '1';
        await audit(req, inline ? 'DOCUMENT_VIEWED' : 'DOCUMENT_DOWNLOADED', { docId: doc.id });

        res.set({
            'Content-Type'       : FILE_TYPES[doc.file_type].mime,
            'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeFileName(metadata.fileName)}`
        });
        res.send(file);
    } catch (err) {
        console.error('sendFile error:', err.message);
        res.status(500).json({ error: 'Failed to access document.' });
    }
};

// ── PUT /api/documents/:id (multipart form, every field optional) ─────────────
// The document is signed again by whoever changes it. `version` avoids overwriting someone else's change.
const updateDocument = async (req, res) => {
    let stored;
    try {
        const doc = await findDocument(req);
        if (!doc) return res.status(404).json({ error: 'Document not found.' });

        const metadata = DocumentService.openMetadata(doc);
        if (!metadata) return await block(req, res, doc, 'record');
        if (!canEdit(req.user, doc)) return await refuse(req, res, 'Unauthorized update');

        if (req.body.version && req.body.version !== versionOf(doc)) return conflict(res);

        const form = await readForm(req.body, doc.user_id, { title: metadata.title, classification: doc.classification, shared_with: doc.shared_with, recipients: doc.recipients });
        if (form.error) return res.status(400).json({ error: form.error });

        const next         = { id: doc.id, user_id: doc.user_id, file_type: doc.file_type, file_size: doc.file_size, storage_name: doc.storage_name };
        const nextMetadata = { title: form.title, fileName: metadata.fileName, sha256: metadata.sha256 };

        if (req.file) {
            const upload = await inspectUpload(req, res);
            if (!upload) return;
            stored = await DocumentService.storeFile(doc.id, req.file.buffer);
            Object.assign(next, { file_type: upload.type, file_size: stored.file_size, storage_name: stored.storage_name });
            Object.assign(nextMetadata, { fileName: upload.name, sha256: stored.sha256 });
        }

        const sealed = DocumentService.seal(
            { ...next, classification: form.classification, shared_with: form.sharedWith, recipients: form.recipients },
            nextMetadata,
            await UserModel.findById(req.user.id)
        );
        // Still the version that was read above? Two requests may arrive at the same moment
        if (!await DocumentModel.update(sealed, doc.hmac)) {
            if (stored) await DocumentService.removeFile(stored.storage_name);
            return conflict(res);
        }
        const replaced = stored !== undefined;
        stored = undefined;   // now referenced by the database
        if (replaced) await DocumentService.removeFile(doc.storage_name).catch(err => console.error('Old version not removed:', err.message));

        invalidateCryptoAuditCache();
        await audit(req, 'DOCUMENT_UPDATED', { docId: doc.id, fileReplaced: replaced, classification: sealed.classification, sharedWith: sealed.shared_with, recipients: await namesOf(sealed) });

        res.json({ success: true, message: 'Document updated.' });
    } catch (err) {
        if (stored) await DocumentService.removeFile(stored.storage_name).catch(() => {});
        console.error('updateDocument error:', err.message);
        res.status(500).json({ error: 'Failed to update document.' });
    }
};

// ── DELETE /api/documents/:id ─────────────────────────────────────────────────
const deleteDocument = async (req, res) => {
    try {
        const doc = await findDocument(req);
        if (!doc) return res.status(404).json({ error: 'Document not found.' });

        const intact = DocumentService.openMetadata(doc) !== null;
        if (!(intact ? canDelete : canClear)(req.user, doc)) return await refuse(req, res, 'Unauthorized deletion');

        await DocumentModel.delete(doc.id);
        // The file name of a tampered record may point to someone else's file: leave it alone
        if (intact) await DocumentService.removeFile(doc.storage_name);

        invalidateCryptoAuditCache();
        await audit(req, 'DOCUMENT_DELETED', { docId: doc.id });

        res.json({ success: true, message: 'Document deleted.' });
    } catch (err) {
        console.error('deleteDocument error:', err.message);
        res.status(500).json({ error: 'Failed to delete document.' });
    }
};

module.exports = { listDocuments, listPeople, createDocument, viewDocument, sendFile, updateDocument, deleteDocument };
