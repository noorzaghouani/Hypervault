-- HyperVault database (MariaDB 10.4+ or MySQL 8+)
-- Created by "npm run setup". An existing database is updated by "node scripts/migrate.js".

CREATE TABLE users (
    id                   INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
    username             VARCHAR(50)  NOT NULL,
    email                VARCHAR(100) NOT NULL,
    password_hash        VARCHAR(255) NOT NULL COMMENT 'Argon2id',
    must_change_password TINYINT(1)   NOT NULL DEFAULT 1 COMMENT 'until the user replaces the password they were given',
    role                 ENUM('super_admin', 'hr_manager', 'employee') NOT NULL,
    is_active            TINYINT(1)   NOT NULL DEFAULT 1,
    failed_attempts      INT          NOT NULL DEFAULT 0,
    locked_until         DATETIME     DEFAULT NULL COMMENT '15 minutes after 5 failed logins',
    public_key           TEXT         NOT NULL COMMENT 'RSA-2048',
    private_key_enc      TEXT         NOT NULL COMMENT 'RSA-2048, encrypted with AES-256-GCM',
    last_login           DATETIME     DEFAULT NULL,
    last_ip              VARCHAR(45)  DEFAULT NULL,
    created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    webauthn_challenge   VARCHAR(512) DEFAULT NULL,
    UNIQUE KEY username (username),
    UNIQUE KEY email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE sessions (
    id         INT         NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id    INT         NOT NULL,
    token_hash CHAR(64)    NOT NULL COMMENT 'SHA-256 of the JWT, never the JWT itself',
    expires_at DATETIME    NOT NULL,
    ip_address VARCHAR(45) DEFAULT NULL,
    is_valid   TINYINT(1)  NOT NULL DEFAULT 1,
    created_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY token_hash (token_hash),
    KEY user_id (user_id),
    CONSTRAINT sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE webauthn_credentials (
    id                    INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id               INT          NOT NULL,
    credential_id         VARCHAR(512) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'base64url: upper and lower case differ',
    credential_public_key TEXT         NOT NULL,
    counter               BIGINT       NOT NULL DEFAULT 0 COMMENT 'anti-cloning',
    transports            VARCHAR(255) DEFAULT NULL,
    created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY credential_id (credential_id),
    KEY user_id (user_id),
    CONSTRAINT webauthn_credentials_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- One-time codes that replace a lost phone
CREATE TABLE recovery_codes (
    id         INT      NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id    INT      NOT NULL,
    code_hash  CHAR(64) NOT NULL COMMENT 'HMAC-SHA256, the code itself is never stored',
    used_at    DATETIME DEFAULT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY user_code (user_id, code_hash),
    CONSTRAINT recovery_codes_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Every column except the dates is covered by the HMAC and the signature (src/services/documentService.js).
-- The encrypted files themselves are in storage/.
CREATE TABLE documents (
    id             CHAR(36)     NOT NULL PRIMARY KEY,
    user_id        INT          NOT NULL,
    metadata_enc   TEXT         NOT NULL COMMENT 'title, file name and SHA-256, AES-256-GCM',
    file_type      ENUM('pdf', 'docx', 'xlsx') NOT NULL,
    file_size      INT UNSIGNED NOT NULL,
    storage_name   CHAR(36)     NOT NULL COMMENT 'encrypted file in storage/',
    classification ENUM('PRIVATE', 'SHARED WITH', 'PUBLIC') NOT NULL,
    shared_with    ENUM('author', 'all', 'super_admin', 'hr_manager', 'employee') NOT NULL,
    signature      TEXT         NOT NULL COMMENT 'RSA, by signed_by',
    signed_by      INT          NOT NULL,
    hmac           CHAR(64)     NOT NULL,
    created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY storage_name (storage_name),
    KEY user_id (user_id),
    CONSTRAINT documents_owner  FOREIGN KEY (user_id)   REFERENCES users (id),
    CONSTRAINT documents_signer FOREIGN KEY (signed_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- People a document is shared with by name. Without any row, it is shared with the whole role (shared_with).
-- The HMAC and the signature of the document cover this list too: changing it here blocks the document.
CREATE TABLE document_recipients (
    document_id CHAR(36) NOT NULL,
    user_id     INT      NOT NULL,
    PRIMARY KEY (document_id, user_id),
    KEY user_id (user_id),
    CONSTRAINT document_recipients_document FOREIGN KEY (document_id) REFERENCES documents (id) ON DELETE CASCADE,
    CONSTRAINT document_recipients_user     FOREIGN KEY (user_id)     REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- The application may only add and read entries: see GRANTS in scripts/lib/database.js.
-- A user who appears here cannot be deleted, only disabled.
CREATE TABLE audit_logs (
    id         INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id    INT          DEFAULT NULL,
    action     VARCHAR(60)  NOT NULL,
    details    TEXT         DEFAULT NULL COMMENT 'JSON',
    ip_address VARCHAR(45)  DEFAULT NULL,
    user_agent VARCHAR(255) DEFAULT NULL,
    success    TINYINT(1)   NOT NULL,
    timestamp  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY user_id (user_id),
    KEY timestamp (timestamp),
    CONSTRAINT audit_logs_user FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
