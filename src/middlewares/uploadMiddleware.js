'use strict';
const multer = require('multer');

const MAX_FILE_MB = 10;

// Kept in memory: the file is inspected and encrypted before anything is written to disk
const upload = multer({
    storage: multer.memoryStorage(),
    limits : { fileSize: MAX_FILE_MB * 1024 * 1024, files: 1, fields: 5, fieldSize: 2048 },
    defParamCharset: 'utf8'   // accents in file names
}).single('file');

// Reads one file (field "file") and the text fields of a multipart form
const receiveFile = (req, res, next) => {
    upload(req, res, (err) => {
        if (!err) return next();
        if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({ error: `The file is larger than ${MAX_FILE_MB} MB.` });
        }
        res.status(400).json({ error: 'Invalid upload.' });
    });
};

module.exports = { receiveFile };
