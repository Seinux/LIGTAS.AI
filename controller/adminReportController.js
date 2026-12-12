const CommunityReport = require('../model/CommunityReport');
const ADMIN_REPORT_RADIUS_KM = 5;

const getPendingReports = async (req, res) => {
    const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
    const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);

    if (!Number.isInteger(limit) || limit < 1 || limit > 50
        || !Number.isInteger(offset) || offset < 0) {
        return res.status(400).json({
            error: 'Limit must be 1–50 and offset must be a non-negative integer.'
        });
    }

    try {
        const result = await CommunityReport.findPending(
            limit,
            offset,
            req.session.userId,
            ADMIN_REPORT_RADIUS_KM
        );
        return res.status(200).json(result);
    } catch (error) {
        console.error('Get pending reports error:', error);

        return res.status(500).json({
            error: 'Unable to retrieve pending reports.'
        });
    }
};

const reviewReport = async (req, res) => {
    const reportId = req.params.id;
    const { decision, reason } = req.body || {};

    if (!/^[1-9]\d*$/.test(reportId)
        || reportId.length > 19
        || (reportId.length === 19 && reportId > '9223372036854775807')) {
        return res.status(400).json({ error: 'Invalid report ID.' });
    }

    if (!['verified', 'rejected'].includes(decision)) {
        return res.status(400).json({
            error: 'Decision must be verified or rejected.'
        });
    }

    if (decision === 'rejected'
        && (typeof reason !== 'string'
            || reason.trim().length < 5
            || reason.trim().length > 500)) {
        return res.status(400).json({
            error: 'Provide a rejection reason between 5 and 500 characters.'
        });
    }

    const reviewReason = typeof reason === 'string'
        ? reason.trim().slice(0, 500) || null
        : null;

    try {
        const report = await CommunityReport.reviewPending(
            reportId,
            req.session.userId,
            decision,
            reviewReason,
            ADMIN_REPORT_RADIUS_KM
        );

        if (!report) {
            return res.status(409).json({
                error: 'This report is no longer pending review.'
            });
        }

        return res.status(200).json({
            message: `Report ${decision}.`,
            report
        });
    } catch (error) {
        console.error('Review report error:', error);

        return res.status(500).json({
            error: 'Unable to save the report review.'
        });
    }
};

module.exports = {
    getPendingReports,
    reviewReport
};
