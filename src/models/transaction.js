'use strict';
const pool = require('../config/db');

const transaction = async (work, attempts = 3) => {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const result = await work(connection);
        await connection.commit();
        return result;
    } catch (err) {
        await connection.rollback();
        if (err.code === 'ER_LOCK_DEADLOCK' && attempts > 1) return transaction(work, attempts - 1);
        throw err;
    } finally {
        connection.release();
    }
};

module.exports = (work) => transaction(work);
