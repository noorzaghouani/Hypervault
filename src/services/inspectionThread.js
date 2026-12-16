'use strict';
const { isMainThread, parentPort, Worker, workerData } = require('worker_threads');
const { INSPECTION_MS } = require('../config/security');
const { FileInspector, FileRejected } = require('./fileInspector');

if (!isMainThread) {
    const { file, fileName } = workerData;
    try {
        parentPort.postMessage({ type: FileInspector.inspect(Buffer.from(file.buffer, file.byteOffset, file.length), fileName) });
    } catch (err) {
        if (!(err instanceof FileRejected)) throw err;
        parentPort.postMessage({ refusal: err.message });
    }
}

const run = (file, fileName) => new Promise((resolve, reject) => {
    const thread = new Worker(__filename, { workerData: { file, fileName }, execArgv: [] });
    const timer  = setTimeout(() => {
        thread.terminate();
        reject(new FileRejected('This file takes too long to check. Save it again with Word, Excel or a PDF printer, then try again.'));
    }, INSPECTION_MS);

    thread.on('message', ({ type, refusal }) => refusal ? reject(new FileRejected(refusal)) : resolve(type));
    thread.on('error', reject);
    thread.on('exit', () => {
        clearTimeout(timer);
        reject(new Error('The inspection stopped without an answer.'));
    });
});

const turns = new Map();

const inspect = (file, fileName, userId) => {
    const turn = (turns.get(userId) ?? Promise.resolve()).catch(() => {}).then(() => run(file, fileName));
    const done = () => { if (turns.get(userId) === turn) turns.delete(userId); };
    turns.set(userId, turn);
    turn.then(done, done);
    return turn;
};

module.exports = { inspect };
