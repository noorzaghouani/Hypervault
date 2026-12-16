'use strict';
const { COOKIE_OPTIONS, PENDING_COOKIE } = require('../config/cookies');
const { ALLOWED_ORIGINS, APP_HOST }      = require('../config/origins');
const { refuseTampered } = require('../middlewares/authMiddleware');
const UserModel           = require('../models/userModel');
const WebAuthnModel       = require('../models/webAuthnModel');
const AccountService      = require('../services/accountService');
const AuditService        = require('../services/auditService');
const RecoveryCodeService = require('../services/recoveryCodeService');
const SessionService      = require('../services/sessionService');
const TokenService        = require('../services/tokenService');

const {
    generateRegistrationOptions,
    verifyRegistrationResponse,
    generateAuthenticationOptions,
    verifyAuthenticationResponse,
} = require('@simplewebauthn/server');
const { COSEALG } = require('@simplewebauthn/server/helpers');

const RP_NAME = 'HyperVault Security Portal';

const ALGORITHMS = [COSEALG.EdDSA, COSEALG.ES256];

const verifyResponse = async (verify, req, userId, options) => {
    try {
        return await verify({
            response               : req.body,
            expectedChallenge      : (challenge) => WebAuthnModel.consumeChallenge(userId, challenge),
            expectedOrigin         : ALLOWED_ORIGINS,
            expectedRPID           : APP_HOST,
            requireUserVerification: true,
            ...options,
        });
    } catch (err) {
        return { verified: false, reason: err.message.slice(0, 200) };
    }
};

const transportsOf = (passkey) => passkey.transports ? passkey.transports.split(',') : [];

const requirePendingAuth = async (req, res, next) => {
    const token = req.cookies[PENDING_COOKIE];
    if (!token) return res.status(401).json({ error: 'Please confirm your password first.' });

    const { id, problem } = TokenService.read('pending', token);
    if (problem === 'forged') await AuditService.recordOnce(req, 'SESSION_REFUSED', { endpoint: req.originalUrl });

    const user = problem ? null : await UserModel.findById(id);
    if (!user?.is_active) {
        res.clearCookie(PENDING_COOKIE, COOKIE_OPTIONS);
        if (user) await AuditService.record(req, 'LOGIN_FAILED', { reason: 'Account disabled' }, false, id);
        return res.status(401).json({ error: 'Session expired. Please log in again.' });
    }
    if (!AccountService.isIntact(user)) return refuseTampered(req, res, user);

    req.pendingUser = user;
    next();
};

const registerOptions = async (req, res) => {
    const { id, username } = req.user;

    const options = await generateRegistrationOptions({
        rpName     : RP_NAME,
        rpID       : APP_HOST,
        userID     : Buffer.from(String(id)),
        userName   : username,
        userDisplayName: username,
        attestationType: 'none',
        supportedAlgorithmIDs: ALGORITHMS,
        excludeCredentials: (await WebAuthnModel.findByUserId(id)).map(passkey => ({ id: passkey.credential_id, transports: transportsOf(passkey) })),
        authenticatorSelection: {
            authenticatorAttachment: 'cross-platform',
            userVerification       : 'required',
            residentKey            : 'preferred',
        },
    });

    WebAuthnModel.saveChallenge(id, options.challenge);
    await AuditService.record(req, 'WEBAUTHN_REGISTER_INIT', { username });
    res.json(options);
};

const registerVerify = async (req, res) => {
    const userId = req.user.id;
    const { verified, registrationInfo, reason } = await verifyResponse(verifyRegistrationResponse, req, userId, { supportedAlgorithmIDs: ALGORITHMS });

    if (!verified) {
        await AuditService.record(req, 'WEBAUTHN_REGISTER_FAILED', { reason }, false);
        return res.status(400).json({ error: 'Passkey not registered. Confirm with your fingerprint, face or screen lock PIN, then try again.' });
    }

    const { id: credentialId, publicKey, counter, transports } = registrationInfo.credential;
    await AccountService.addPasskey(userId, {
        credentialId, counter,
        publicKey : Buffer.from(publicKey).toString('base64'),
        transports: Array.isArray(transports) ? transports.join(',') : ''
    });
    await AuditService.record(req, 'WEBAUTHN_REGISTERED', { credentialId: `${credentialId.slice(0, 12)}...` });

    const recoveryCodes = await RecoveryCodeService.countLeft(userId) === 0
        ? await RecoveryCodeService.renew(userId)
        : undefined;

    res.json({ success: true, message: 'Passkey registered successfully.', recoveryCodes });
};

const loginOptions = async (req, res) => {
    const passkeys = await WebAuthnModel.findByUserId(req.pendingUser.id);
    if (passkeys.length === 0) return res.status(400).json({ error: 'No passkey registered for this account.' });

    const options = await generateAuthenticationOptions({
        rpID            : APP_HOST,
        userVerification: 'required',
        allowCredentials: passkeys.map(passkey => {
            const transports = transportsOf(passkey).filter(transport => transport !== 'internal');
            return { id: passkey.credential_id, ...(transports.length > 0 && { transports }) };
        }),
    });

    WebAuthnModel.saveChallenge(req.pendingUser.id, options.challenge);
    res.json(options);
};

const loginVerify = async (req, res) => {
    const user    = req.pendingUser;
    const passkey = (await WebAuthnModel.findByUserId(user.id)).find(({ credential_id }) => credential_id === req.body.id);
    if (!passkey) return res.status(401).json({ error: 'Unrecognized credential.' });

    const { verified, authenticationInfo, reason } = await verifyResponse(verifyAuthenticationResponse, req, user.id, {
        credential: {
            id        : passkey.credential_id,
            publicKey : Buffer.from(passkey.credential_public_key, 'base64'),
            counter   : passkey.counter,
            transports: transportsOf(passkey),
        },
    });
    if (!verified) {
        await AuditService.record(req, 'WEBAUTHN_LOGIN_FAILED', { reason: reason || 'Invalid signature' }, false, user.id);
        return res.status(401).json({ error: 'Biometric verification failed.' });
    }

    await WebAuthnModel.updateCounter(passkey.credential_id, authenticationInfo.newCounter);
    await SessionService.logIn(req, res, user, 'WEBAUTHN_LOGIN_SUCCESS', { credentialId: `${passkey.credential_id.slice(0, 12)}...` });
};

const loginRecovery = async (req, res) => {
    const user = req.pendingUser;
    if (!await RecoveryCodeService.use(user.id, req.body.code ?? '')) {
        await AuditService.record(req, 'RECOVERY_CODE_FAILED', null, false, user.id);
        return res.status(401).json({ error: 'This recovery code is wrong or has already been used.' });
    }
    await SessionService.logIn(req, res, user, 'RECOVERY_CODE_USED', { left: await RecoveryCodeService.countLeft(user.id) });
};

const renewRecoveryCodes = async (req, res) => {
    if (req.user.passkeys.length === 0) return res.status(400).json({ error: 'Register a passkey first.' });

    const recoveryCodes = await RecoveryCodeService.renew(req.user.id);
    await AuditService.record(req, 'RECOVERY_CODES_RENEWED');
    res.json({ success: true, recoveryCodes });
};

const status = async (req, res) => {
    const passkeys = await WebAuthnModel.findByUserId(req.user.id);
    res.json({
        enrolled         : passkeys.length > 0,
        required         : UserModel.needsPasskey({ ...req.user, passkeys: [] }),
        count            : passkeys.length,
        createdAt        : passkeys[0]?.created_at ?? null,
        recoveryCodesLeft: await RecoveryCodeService.countLeft(req.user.id)
    });
};

const remove = async (req, res) => {
    const deleted = await AccountService.removePasskeys(req.user.id);
    await AuditService.record(req, 'WEBAUTHN_REMOVED', { deleted });
    res.json({ success: true, message: 'Passkey removed.' });
};

module.exports = {
    requirePendingAuth, registerOptions, registerVerify, loginOptions, loginVerify,
    loginRecovery, renewRecoveryCodes, status, remove
};
