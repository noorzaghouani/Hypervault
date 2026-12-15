'use strict';
const pool = require('../config/db');

// Several queries that must all succeed, or none. `work` receives the connection to use.
module.exports = async (work) => {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const result = await work(connection);
        await connection.commit();
        return result;
    } catch (err) {
        await connection.rollback();
        throw err;
    } finally {
        connection.release();
    }
};
