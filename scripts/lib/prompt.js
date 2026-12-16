'use strict';

const askPassword = (question) => new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) return reject(new Error('A password is needed, but there is no terminal to type it in. Set DB_ADMIN_PASSWORD for this command.'));

    let typed = '';
    const finish = () => {
        stdin.off('data', read);
        stdin.setRawMode(false);
        stdin.pause();
        stdout.write('\n');
        resolve(typed);
    };
    const read = (keys) => {
        for (const key of keys) {
            if (key === '\r' || key === '\n') return finish();
            if (key === '\u0003') process.exit(130);
            if (key === '\b' || key === '\x7f') typed = [...typed].slice(0, -1).join('');
            else if (key >= ' ') typed += key;
        }
    };
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();
    stdin.on('data', read);
});

module.exports = { askPassword };
