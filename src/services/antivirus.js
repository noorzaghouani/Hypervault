'use strict';
const net = require('net');

const TIMEOUT_MS = 30 * 1000;
const PART_SIZE  = 64 * 1024;

const sizeOf = (length) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(length);
    return size;
};

class Antivirus {

    static isConfigured() {
        return Boolean(process.env.CLAMAV_HOST);
    }

    static async scan(file) {
        const socket = net.connect({ host: process.env.CLAMAV_HOST, port: process.env.CLAMAV_PORT || 3310 });
        socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new Error('ClamAV does not answer.')));

        socket.write('zINSTREAM\0');
        for (let start = 0; start < file.length; start += PART_SIZE) {
            const part = file.subarray(start, start + PART_SIZE);
            socket.write(sizeOf(part.length));
            socket.write(part);
        }
        socket.write(sizeOf(0));

        let answer = '';
        for await (const data of socket) answer += data;

        answer = answer.replace(/\0/g, '').trim();
        if (answer === 'stream: OK') return null;
        const found = answer.match(/^stream: (.+) FOUND$/);
        if (found) return found[1];
        throw new Error(`ClamAV could not check the file: ${answer.slice(0, 100) || 'no answer'}`);
    }
}

module.exports = Antivirus;
