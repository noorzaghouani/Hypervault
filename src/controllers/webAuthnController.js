'use strict';
const jwt            = require('jsonwebtoken');
const { ALLOWED_ORIGINS } = require('../config/origins');
const WebAuthnModel  = require('../models/webAuthnModel');
const AuditService   = require('../services/auditService');
const SessionService = require('../services/sessionService');
const UserModel      = require('../models/userModel');

const {
    generateRegistrationOptions,
    verifyRegistrationResponse,
    generateAuthenticationOptions,
    verifyAuthenticationResponse,
} = require('@simplewebauthn/server');
const { COSEALG } = require('@simplewebauthn/server/helpers');

const RP_NAME = 'HyperVault Security Portal';

// Stable algorithms only: by default the library also offers ML-DSA, still experimental in Node.js
const ALGORITHMS = [COSEALG.EdDSA, COSEALG.ES256, COSEALG.RS256];

const getRpId = (req) => {
    return req?.hostname === 'localhost' ? 'localhost' : 'hypervault.com';
};

const CLEAR_COOKIE_OPTIONS = {
    httpOnly: true,
    secure  : true,
    sameSite: 'strict'
};

// Verifies the phone's response (registration or login). The library throws when it is invalid
// (challenge, origin, counter, missing fingerprint…): that is a refusal to log with its reason,
// not a server error.
const verifyResponse = async (verify, req, options) => {
    try {
        return await verify({
            response               : req.body,
            expectedOrigin         : ALLOWED_ORIGINS,
            expectedRPID           : [getRpId(req), 'hypervault.com', 'localhost'],
            requireUserVerification: true,   // Fingerprint, face or PIN required
            ...options,
        });
    } catch (err) {
        return { verified: false, reason: err.message.slice(0, 200) };
    }
};

// ── Middleware: checks the "pending" token issued once the password is accepted ───
const requirePendingAuth = (req, res, next) => {
    const token = req.cookies?.jwt_pending;
    if (!token) return res.status(401).json({ error: 'Please confirm your password first.' });
    try {
        const payload = jwt.verify(token, process.env.JWT_SECRET);
        if (!payload.pendingWebAuthn) return res.status(401).json({ error: 'Invalid session.' });
        req.pendingUser = payload;
        next();
    } catch {
        res.clearCookie('jwt_pending', CLEAR_COOKIE_OPTIONS);
        return res.status(401).json({ error: 'Session expired. Please log in again.' });
    }
};

// ── POST /api/auth/webauthn/register-options ──────────────────────────────────
// Builds the options to register a new passkey for the logged-in user
const registerOptions = async (req, res) => {
    try {
        const userId = req.user.id;
        const user   = await UserModel.findById(userId);
        if (!user) return res.status(404).json({ error: 'User not found.' });

        // Passkeys already registered, so the same phone cannot be enrolled twice
        const existingCreds = await WebAuthnModel.findByUserId(userId);
        const excludeCredentials = existingCreds.map(c => ({
            id        : c.credential_id,
            transports: c.transports ? c.transports.split(',') : [],
        }));

        const options = await generateRegistrationOptions({
            rpName     : RP_NAME,
            rpID       : getRpId(req),
            userID     : Buffer.from(userId.toString()),
            userName   : user.username,
            userDisplayName: user.username,
            attestationType: 'none',
            supportedAlgorithmIDs: ALGORITHMS,
            excludeCredentials,
            authenticatorSelection: {
                authenticatorAttachment: 'cross-platform', // Forces the smartphone prompt (QR code / Bluetooth)
                userVerification       : 'required',       // Fingerprint, face or PIN required
                residentKey            : 'preferred',      // Needed by Google Password Manager on Android
            },
        });

        // Store the challenge for the verification step
        await WebAuthnModel.saveChallenge(userId, options.challenge);

        await AuditService.log({
            action   : 'WEBAUTHN_REGISTER_INIT',
            userId,
            ip       : req.ip,
            userAgent: req.headers['user-agent'],
            details  : { username: user.username },
            success  : true
        });

        res.json(options);
    } catch (err) {
        console.error('WebAuthn registerOptions error:', err.message);
        res.status(500).json({ error: 'Unable to generate registration options.' });
    }
};

// ── POST /api/auth/webauthn/register-verify ───────────────────────────────────
// Verifies the phone's response and stores the public key
const registerVerify = async (req, res) => {
    try {
        const userId = req.user.id;
        const expectedChallenge = await WebAuthnModel.getChallenge(userId);
        if (!expectedChallenge) return res.status(400).json({ error: 'No active challenge. Please start again.' });

        const { verified, registrationInfo, reason } = await verifyResponse(verifyRegistrationResponse, req, {
            expectedChallenge,
            supportedAlgorithmIDs: ALGORITHMS,
        });

        await WebAuthnModel.clearChallenge(userId);

        if (!verified || !registrationInfo) {
            await AuditService.log({ action: 'WEBAUTHN_REGISTER_FAILED', userId, details: { reason }, ip: req.ip, userAgent: req.headers['user-agent'], success: false });
            return res.status(400).json({ error: 'Passkey not registered. Confirm with your fingerprint, face or screen lock PIN, then try again.' });
        }

        const { id: credentialId, publicKey, counter, transports } = registrationInfo.credential;

        await WebAuthnModel.saveCredential({
            userId,
            credentialId,
            publicKey : Buffer.from(publicKey).toString('base64'),
            counter,
            transports: Array.isArray(transports) ? transports.join(',') : ''
        });

        await AuditService.log({
            action   : 'WEBAUTHN_REGISTERED',
            userId,
            ip       : req.ip,
            userAgent: req.headers['user-agent'],
            details  : { credentialId: credentialId.slice(0, 12) + '...' },
            success  : true
        });

        res.json({ success: true, message: 'Passkey registered successfully.' });
    } catch (err) {
        console.error('WebAuthn registerVerify error:', err.message);
        res.status(500).json({ error: 'Passkey registration failed.' });
    }
};

// ── POST /api/auth/webauthn/login-options ─────────────────────────────────────
// Called once the password is accepted: builds the challenge to be signed by the phone
const loginOptions = async (req, res) => {
    try {
        const userId = req.pendingUser.id;
        const userCreds = await WebAuthnModel.findByUserId(userId);

        if (userCreds.length === 0) {
            return res.status(400).json({ error: 'No passkey registered for this account.' });
        }

        const allowCredentials = userCreds.map(c => {
            const cred = { id: c.credential_id };
            if (c.transports) {
                // Keep hybrid/ble/usb/nfc for cross-platform smartphone auth; avoid forcing 'internal'
                const tList = c.transports.split(',').filter(t => t !== 'internal');
                if (tList.length > 0) cred.transports = tList;
            }
            return cred;
        });

        const options = await generateAuthenticationOptions({
            rpID            : getRpId(req),
            userVerification: 'required',   // Fingerprint, face or PIN required
            allowCredentials,
        });

        await WebAuthnModel.saveChallenge(userId, options.challenge);

        res.json(options);
    } catch (err) {
        console.error('WebAuthn loginOptions error:', err.message);
        res.status(500).json({ error: 'Unable to generate authentication challenge.' });
    }
};

// ── POST /api/auth/webauthn/login-verify ──────────────────────────────────────
// Verifies the passkey signature and opens the session
const loginVerify = async (req, res) => {
    try {
        const userId = req.pendingUser.id;
        const expectedChallenge = await WebAuthnModel.getChallenge(userId);
        if (!expectedChallenge) return res.status(400).json({ error: 'No active challenge found.' });

        // Find the stored credential by its ID
        const dbCred = await WebAuthnModel.findByCredentialId(req.body.id || '');
        if (!dbCred || dbCred.user_id !== userId) {
            return res.status(401).json({ error: 'Unrecognized credential.' });
        }

        const { verified, authenticationInfo, reason } = await verifyResponse(verifyAuthenticationResponse, req, {
            expectedChallenge,
            credential: {
                id        : dbCred.credential_id,
                publicKey : Buffer.from(dbCred.credential_public_key, 'base64'),
                counter   : dbCred.counter,
                transports: dbCred.transports ? dbCred.transports.split(',') : [],
            },
        });

        await WebAuthnModel.clearChallenge(userId);

        if (!verified) {
            await AuditService.log({ action: 'WEBAUTHN_LOGIN_FAILED', userId, details: { reason: reason || 'Invalid signature' }, ip: req.ip, userAgent: req.headers['user-agent'], success: false });
            return res.status(401).json({ error: 'Biometric verification failed.' });
        }

        // Update the anti-cloning counter
        await WebAuthnModel.updateCounter(dbCred.credential_id, authenticationInfo.newCounter);

        // Load the full user record
        const user = await UserModel.findById(userId);

        // The account may have been disabled between the password and the fingerprint
        if (!user || !user.is_active) {
            res.clearCookie('jwt_pending', CLEAR_COOKIE_OPTIONS);
            await AuditService.log({ action: 'WEBAUTHN_LOGIN_FAILED', userId, details: { reason: 'Account disabled' }, ip: req.ip, userAgent: req.headers['user-agent'], success: false });
            return res.status(401).json({ error: 'Invalid credentials.' });
        }

        await UserModel.updateLastLogin(user.id, req.ip);

        await AuditService.log({
            action   : 'WEBAUTHN_LOGIN_SUCCESS',
            userId,
            ip       : req.ip,
            userAgent: req.headers['user-agent'],
            details  : { credentialId: dbCred.credential_id.slice(0, 12) + '...' },
            success  : true
        });

        // Clear the pending cookie and open the session (same steps as authController.login)
        res.clearCookie('jwt_pending', CLEAR_COOKIE_OPTIONS);
        await SessionService.open(res, user.id, req.ip);
        res.json({
            success: true,
            user   : { id: user.id, username: user.username, role: user.role, email: user.email }
        });
    } catch (err) {
        console.error('WebAuthn loginVerify error:', err.message);
        res.status(500).json({ error: 'Biometric verification error.' });
    }
};

// ── GET /api/auth/webauthn/status ─────────────────────────────────────────────
// Tells whether the user has a registered passkey
const status = async (req, res) => {
    try {
        const creds = await WebAuthnModel.findByUserId(req.user.id);
        res.json({
            enrolled: creds.length > 0,
            count   : creds.length,
            createdAt: creds[0]?.created_at || null
        });
    } catch {
        res.status(500).json({ error: 'Failed to retrieve passkey status.' });
    }
};

// ── DELETE /api/auth/webauthn/remove ──────────────────────────────────────────
// Removes every passkey of the user
const remove = async (req, res) => {
    try {
        const deleted = await WebAuthnModel.deleteByUserId(req.user.id);
        await AuditService.log({
            action   : 'WEBAUTHN_REMOVED',
            userId   : req.user.id,
            ip       : req.ip,
            userAgent: req.headers['user-agent'],
            details  : { deleted },
            success  : true
        });
        res.json({ success: true, message: `${deleted} passkey(s) removed.` });
    } catch {
        res.status(500).json({ error: 'Failed to remove passkey.' });
    }
};

module.exports = { registerOptions, registerVerify, loginOptions, loginVerify, status, remove, requirePendingAuth };
