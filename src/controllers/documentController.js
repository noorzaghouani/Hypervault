'use strict';
const crypto            = require('crypto');
const { USER_QUOTA_MB } = require('../config/security');
const DocumentModel     = require('../models/documentModel');
const UserModel         = require('../models/userModel');
const AccountService    = require('../services/accountService');
const Antivirus         = require('../services/antivirus');
const AuditService      = require('../services/auditService');
const CryptoService     = require('../services/cryptoService');
const DocumentService   = require('../services/documentService');
const { FileInspector, FileRejected, FILE_TYPES } = require('../services/fileInspector');
const InspectionThread  = require('../services/inspectionThread');
const { reportError }   = require('../services/logFiles');
const Refusal           = require('../services/refusal');
const ValidationService = require('../services/validationService');
const { invalidateIntegrityCache } = require('./dashboardController');

const UUID            = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const CLASSIFICATIONS = ['PRIVATE', 'SHARED WITH', 'PUBLIC'];
const SHARE_TARGETS   = ['all', 'super_admin', 'hr_manager', 'employee'];
const MAX_RECIPIENTS  = 50;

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

const canClear = (user, doc) => canDelete(user, doc) || isSuperAdmin(user);

const isBroken = async (doc, metadata, mayRead) => !metadata || !await DocumentService.isFileIntact(doc, metadata, mayRead);

const findDocument = async (req) => {
    const doc = UUID.test(req.params.id) ? await DocumentModel.findById(req.params.id) : null;
    if (!doc) throw new Refusal(404, 'Document not found.');
    return doc;
};

const refuse = async (req, reason) => {
    await AuditService.record(req, 'UNAUTHORIZED_ACCESS', { targetDocId: req.params.id, reason }, false);
    throw new Refusal(403, 'Access denied. You do not have permission to do this.');
};

const block = async (req, res, doc, part) => {
    await AuditService.record(req, 'INTEGRITY_VIOLATION', { docId: doc.id, part }, false);
    res.status(409).json({
        error    : 'This document was modified outside HyperVault and has been blocked.',
        tampered : true,
        canDelete: canClear(req.user, doc)
    });
};

const openDocument = async (req, res, lastAttempt = false) => {
    const doc      = await findDocument(req);
    const metadata = DocumentService.openMetadata(doc);
    if (!metadata) {
        await block(req, res, doc, 'record');
        return null;
    }
    if (!canRead(req.user, doc)) {
        if (!isSuperAdmin(req.user) || !await isBroken(doc, metadata)) await refuse(req, 'Restricted document');
        await block(req, res, doc, 'file');
        return null;
    }

    const file = await DocumentService.openFile(doc, metadata);
    if (!file && !lastAttempt) return openDocument(req, res, true);
    return { doc, metadata, file };
};

const encodeFileName = (name) =>
    encodeURIComponent(name).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());

const versionOf = (doc) => CryptoService.sha256(doc.hmac).slice(0, 16);

const refuseUnusual = async (req, message) => {
    await AuditService.recordOnce(req, 'INVALID_REQUEST', { reason: message });
    throw new Refusal(400, message);
};

const readForm = async (req, ownerId, current = {}) => {
    const { body }       = req;
    const title          = ValidationService.sanitize(body.title ?? current.title ?? '');
    const classification = body.classification ?? current.classification;

    if (!ValidationService.isValidDocumentTitle(title)) throw new Refusal(400, 'Title must be between 3 and 200 characters.');
    if (!CLASSIFICATIONS.includes(classification)) await refuseUnusual(req, 'Invalid classification.');
    if (classification === 'PRIVATE') return { title, classification, sharedWith: 'author', recipients: [] };
    if (classification === 'PUBLIC')  return { title, classification, sharedWith: 'all', recipients: [] };

    const sharedWith = body.shared_with ?? current.shared_with;
    if (!SHARE_TARGETS.includes(sharedWith)) await refuseUnusual(req, 'Choose who the document is shared with.');

    const unchanged  = body.recipients === undefined && current.classification === 'SHARED WITH' && sharedWith === current.shared_with;
    const recipients = unchanged ? current.recipients : await readRecipients(body.recipients ?? '', sharedWith, ownerId);
    return { title, classification, sharedWith, recipients };
};

const readRecipients = async (choice, sharedWith, ownerId) => {
    if (choice === 'everyone') return [];

    const ids = [...new Set(String(choice).split(',').filter(Boolean).map(Number))].sort((a, b) => a - b);
    if (ids.length === 0) throw new Refusal(400, 'Choose at least one person, or everyone with this role.');
    if (ids.length > MAX_RECIPIENTS) throw new Refusal(400, `Choose ${MAX_RECIPIENTS} people at most, or everyone with this role.`);

    for (const id of ids) {
        const person = Number.isInteger(id) && id !== ownerId ? await UserModel.findById(id) : null;
        if (!person?.is_active || !hasRole(person, sharedWith) || !AccountService.isIntact(person)) {
            throw new Refusal(400, 'One of these people can no longer receive this document. Reload the page and choose again.');
        }
    }
    return ids;
};

const recipientsOf = (doc, people) => people
    .filter(person => doc.recipients.includes(person.id) && hasRole(person, doc.shared_with))
    .map(({ id, username }) => ({ id, username }));

const namesOf = async (doc) => doc.recipients.length === 0 ? undefined
    : recipientsOf(doc, await UserModel.findPeople()).map(({ username }) => username);

const inspectUpload = async (req) => {
    const name = FileInspector.cleanName(req.file.originalname), file = req.file.buffer;
    try {
        const type = await InspectionThread.inspect(file, name, req.user.id);
        if (Antivirus.isConfigured()) {
            const virus = await Antivirus.scan(file).catch(async (err) => {
                await reportError('Antivirus', err);
                throw new Refusal(503, 'The antivirus does not answer, so the file was not saved. Try again later.');
            });
            if (virus) throw new FileRejected(`The antivirus found a threat in this file (${virus}).`);
        }
        return { type, name };
    } catch (err) {
        if (!(err instanceof FileRejected)) throw err;
        await AuditService.record(req, 'UPLOAD_REJECTED', { reason: err.message }, false);
        throw new Refusal(415, err.message);
    }
};

const conflict = () => new Refusal(409, 'Someone else has changed this document in the meantime. Reload the page and try again.');

const withStoredFile = async (id, file, save) => {
    const stored = await DocumentService.storeFile(id, file);
    try {
        return await save(stored);
    } catch (err) {
        await DocumentService.removeFile(stored.storage_name).catch(failure => reportError('File left behind', failure));
        throw err;
    }
};

const summaryOf = (user, doc, metadata, people) => ({
    id            : doc.id,
    title         : metadata.title,
    fileName      : metadata.fileName,
    fileType      : doc.file_type,
    fileSize      : doc.file_size,
    classification: doc.classification,
    shared_with   : doc.shared_with,
    named         : doc.recipients.length > 0,
    recipients    : canEdit(user, doc) ? recipientsOf(doc, people) : undefined,
    user_id       : doc.user_id,
    username      : doc.username,
    created_at    : doc.created_at,
    updated_at    : doc.updated_at
});

const listDocuments = async (req, res) => {
    const documents = [], people = await UserModel.findPeople(), mayRead = DocumentService.readLimit();
    for (const doc of await DocumentModel.findCandidates(req.user)) {
        const metadata = DocumentService.openMetadata(doc);
        if (metadata && canRead(req.user, doc)) {
            documents.push(summaryOf(req.user, doc, metadata, people));
        } else if (isSuperAdmin(req.user) ? await isBroken(doc, metadata, mayRead) : !metadata && isOwner(req.user, doc)) {
            documents.push({ id: doc.id, tampered: true, created_at: doc.created_at });
        }
    }
    res.json({ documents, space: { used: await DocumentModel.spaceUsedBy(req.user.id), total: USER_QUOTA_MB * 1024 * 1024 } });
};

const listPeople = async (req, res) => {
    res.json({ people: await UserModel.findPeople() });
};

const createDocument = async (req, res) => {
    const form = await readForm(req, req.user.id);
    if (!req.file) throw new Refusal(400, 'Choose a PDF, Word or Excel file.');
    const upload = await inspectUpload(req);

    const id  = crypto.randomUUID();
    const doc = await withStoredFile(id, req.file.buffer, async (stored) => {
        const sealed = DocumentService.seal({
            id,
            user_id       : req.user.id,
            file_type     : upload.type,
            file_size     : stored.file_size,
            storage_name  : stored.storage_name,
            classification: form.classification,
            shared_with   : form.sharedWith,
            recipients    : form.recipients
        }, { title: form.title, fileName: upload.name, sha256: stored.sha256 }, await UserModel.findById(req.user.id));
        await DocumentModel.create(sealed);
        return sealed;
    });

    invalidateIntegrityCache();
    await AuditService.record(req, 'DOCUMENT_CREATED', { docId: id, fileType: doc.file_type, fileSize: doc.file_size, classification: doc.classification, sharedWith: doc.shared_with, recipients: await namesOf(doc) });
    res.status(201).json({ success: true, docId: id, message: 'Document encrypted and signed.' });
};

const viewDocument = async (req, res) => {
    const opened = await openDocument(req, res);
    if (!opened) return;

    const { doc, metadata, file } = opened;
    const signatureValid = DocumentService.isSignatureValid(doc, metadata);
    if (!file || !signatureValid) {
        await AuditService.record(req, 'INTEGRITY_VIOLATION', { docId: doc.id, part: file ? 'signature' : 'file' }, false);
    }

    res.json({
        document: {
            ...summaryOf(req.user, doc, metadata, await UserModel.findPeople()),
            sha256        : metadata.sha256,
            version       : versionOf(doc),
            signedBy      : doc.signer_username,
            aesValid      : file !== null,
            hmacValid     : true,
            signatureValid,
            canEdit       : canEdit(req.user, doc),
            canDelete     : canDelete(req.user, doc)
        }
    });
};

const sendFile = async (req, res) => {
    const opened = await openDocument(req, res);
    if (!opened) return;

    const { doc, metadata, file } = opened;
    if (!file) return await block(req, res, doc, 'file');

    const inline = doc.file_type === 'pdf' && req.query.download !== '1';
    await AuditService.record(req, inline ? 'DOCUMENT_VIEWED' : 'DOCUMENT_DOWNLOADED', { docId: doc.id });

    res.set({
        'Content-Type'       : FILE_TYPES[doc.file_type].mime,
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeFileName(metadata.fileName)}`
    });
    res.send(file);
};

const updateDocument = async (req, res) => {
    const doc      = await findDocument(req);
    const metadata = DocumentService.openMetadata(doc);
    if (!metadata) return await block(req, res, doc, 'record');
    if (!canEdit(req.user, doc)) await refuse(req, 'Unauthorized update');
    if (req.body.version && req.body.version !== versionOf(doc)) throw conflict();

    const form   = await readForm(req, doc.user_id, { title: metadata.title, classification: doc.classification, shared_with: doc.shared_with, recipients: doc.recipients });
    const upload = req.file ? await inspectUpload(req) : null;

    const save = async (stored) => {
        const sealed = DocumentService.seal({
            id            : doc.id,
            user_id       : doc.user_id,
            file_type     : upload?.type ?? doc.file_type,
            file_size     : stored?.file_size ?? doc.file_size,
            storage_name  : stored?.storage_name ?? doc.storage_name,
            classification: form.classification,
            shared_with   : form.sharedWith,
            recipients    : form.recipients
        }, {
            title   : form.title,
            fileName: upload?.name ?? metadata.fileName,
            sha256  : stored?.sha256 ?? metadata.sha256
        }, await UserModel.findById(req.user.id));
        if (!await DocumentModel.update(sealed, doc.hmac, { newFile: Boolean(stored) })) throw conflict();
        return sealed;
    };
    const sealed = upload ? await withStoredFile(doc.id, req.file.buffer, save) : await save();
    if (upload) await DocumentService.removeFile(doc.storage_name).catch(err => reportError('Old version not removed', err));

    invalidateIntegrityCache();
    await AuditService.record(req, 'DOCUMENT_UPDATED', { docId: doc.id, fileReplaced: Boolean(upload), classification: sealed.classification, sharedWith: sealed.shared_with, recipients: await namesOf(sealed) });
    res.json({ success: true, message: 'Document updated.' });
};

const deleteDocument = async (req, res) => {
    const doc      = await findDocument(req);
    const metadata = DocumentService.openMetadata(doc);
    if (!canDelete(req.user, doc) && !(isSuperAdmin(req.user) && await isBroken(doc, metadata))) await refuse(req, 'Unauthorized deletion');

    await DocumentModel.delete(doc.id);
    if (metadata) await DocumentService.removeFile(doc.storage_name);

    invalidateIntegrityCache();
    await AuditService.record(req, 'DOCUMENT_DELETED', { docId: doc.id });
    res.json({ success: true, message: 'Document deleted.' });
};

module.exports = { listDocuments, listPeople, createDocument, viewDocument, sendFile, updateDocument, deleteDocument };
