'use strict';
const AuditService = require('../services/auditService');

const listLogs = async (req, res) => {
    const { logs, ...pagination } = await AuditService.getPaginated(Math.max(1, parseInt(req.query.page, 10) || 1), 10);
    res.json({
        logs : logs.map(({ details, ...log }) => ({ ...log, detailsFormatted: AuditService.formatLogDetails({ ...log, details }) })),
        pagination,
        stats: await AuditService.getStats()
    });
};

const COLUMNS = ['Log_ID', 'Timestamp_UTC', 'Action', 'Username', 'Role', 'Status', 'IP_Address', 'User_Agent', 'Details'];

const cell = (value) => {
    const text = String(value ?? '');
    return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
};

const exportLogs = async (req, res) => {
    const logs = await AuditService.getAllForExport();
    const rows = logs.map(log => [
        log.id, log.timestamp, log.action, log.username || 'Anonymous', log.role,
        log.success ? 'SUCCESS' : 'FAILURE/BLOCKED', log.ip_address, log.user_agent, log.details
    ]);
    await AuditService.record(req, 'AUDIT_EXPORTED', { format: 'CSV', recordCount: logs.length });

    res.set({
        'Content-Type'       : 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="hypervault_audit_${new Date().toISOString().slice(0, 10)}.csv"`
    });
    res.send([COLUMNS.join(','), ...rows.map(row => row.map(cell).join(','))].join('\n') + '\n');
};

module.exports = { listLogs, exportLogs };
